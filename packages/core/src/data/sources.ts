import { CONNECTION_STATES, createSource, readOnly, systemClock, validateSourceOptions, type ConnectionState, type DataSource, type SourceControls, type SourceOptions, type SourceSnapshot } from './source';

/** A fixed value, `live` at once: fixtures, server snapshots and scenario switches. */
export function staticSource<T>(value: T, options: Omit<SourceOptions<T>, 'initial'> = {}): DataSource<T> {
  if (value === undefined) throw new Error('staticSource needs a value; undefined means "no value yet".');
  return readOnly(createSource<T>({ ...options, initial: value }, undefined, 'staticSource'));
}

/** Options of `pollingSource`. */
export interface PollingOptions<T> extends SourceOptions<T> {
  /** Milliseconds between the end of one load and the start of the next. */
  interval: number;
  /** Consecutive failed loads after which the source is `offline`. Default 3. */
  offlineAfter?: number;
  /** Reads the time of the data at its source from a loaded value, for `SourceSnapshot.sourceTime`. */
  sourceTime?: (value: T) => number | null | undefined;
}

/**
 * Calls `load(signal)` while the source has listeners: at once when it starts, then `interval` milliseconds after each load
 * ends, so loads never overlap. A failed load keeps the last value and makes the source `stale` (`connecting` while it has
 * no value yet), and `offlineAfter` consecutive failures make it `offline`. Stopping aborts a pending load through its
 * signal; its result is ignored.
 */
export function pollingSource<T>(load: (signal: AbortSignal) => Promise<T>, options: PollingOptions<T>): DataSource<T> {
  if (typeof load !== 'function') throw new Error('pollingSource needs a load(signal) function that returns a promise of the value.');
  if (!options || typeof options !== 'object') throw new Error('pollingSource needs options with an interval in milliseconds, for example { interval: 5000 }.');
  const { interval, offlineAfter = 3, sourceTime } = options;
  if (typeof interval !== 'number' || !Number.isFinite(interval) || interval <= 0) throw new Error(`pollingSource: interval must be a positive number of milliseconds; got ${String(interval)}.`);
  if (!Number.isInteger(offlineAfter) || offlineAfter < 1) throw new Error(`pollingSource: offlineAfter must be a positive integer; got ${String(offlineAfter)}.`);
  if (sourceTime !== undefined && typeof sourceTime !== 'function') throw new Error('pollingSource: sourceTime must be a function of the loaded value.');
  const work = ({ publish, setConnection, snapshot, clock }: SourceControls<T>) => {
    let controller: AbortController | null = null, timer: unknown = undefined, failures = 0, stopped = false;
    const run = () => {
      timer = undefined;
      const current = new AbortController(); controller = current;
      let pending: Promise<T>;
      try { pending = Promise.resolve(load(current.signal)); } catch (error) { pending = Promise.reject(error); }
      pending.then(value => {
        if (stopped || current.signal.aborted) return;
        failures = 0;
        if (value === undefined) throw new Error('pollingSource: load resolved to undefined; resolve the loaded value.');
        publish(value, { sourceTime: sourceTime?.(value) ?? null });
      }).catch(reason => {
        if (stopped || current.signal.aborted) return;
        failures++;
        const error = reason instanceof Error ? reason : new Error(String(reason));
        setConnection(failures >= offlineAfter ? 'offline' : snapshot().value === undefined ? 'connecting' : 'stale', error);
      }).finally(() => {
        if (controller === current) controller = null;
        if (!stopped) timer = clock.setTimeout(run, interval);
      });
    };
    run();
    return () => { stopped = true; if (timer !== undefined) clock.clearTimeout(timer); controller?.abort(); controller = null; };
  };
  return readOnly(createSource<T>(options, work, 'pollingSource'));
}

/** A source whose value the host publishes: simulations, WebSocket or SSE handlers, any host code. */
export interface PushSource<T> extends DataSource<T> {
  /** Sets a new value: the source becomes `live` and its error clears. `sourceTime` is the time of the data at its source. */
  publish(value: T, details?: { sourceTime?: number | null }): void;
  /** Reports the connection (and optionally an error) without changing the value. */
  setConnection(state: ConnectionState, error?: Error | null): void;
}
/** Options of `pushSource`. */
export interface PushOptions<T> extends SourceOptions<T> {
  /**
   * Work to run while the source has listeners, such as opening a WebSocket that publishes each message; return a function
   * that stops it. Without `start`, the host publishes whenever it likes.
   */
  start?: (controls: Pick<PushSource<T>, 'publish' | 'setConnection'>) => (() => void) | void;
}
/** Creates a source the host publishes into. Values published while nobody listens are kept. */
export function pushSource<T>(options: PushOptions<T> = {}): PushSource<T> {
  if (options === null || typeof options !== 'object') throw new Error('pushSource options must be an object, for example { initial: value }.');
  if (options.start !== undefined && typeof options.start !== 'function') throw new Error('pushSource: start must be a function that receives { publish, setConnection } and may return a stop function.');
  const { start } = options;
  const source = createSource<T>(options, start && (controls => start({ publish: controls.publish, setConnection: controls.setConnection })), 'pushSource');
  return { ...readOnly(source), publish: source.publish, setConnection: source.setConnection };
}

/** The values of a record of sources. */
export type CombinedValue<S extends Record<string, DataSource<unknown>>> = { [K in keyof S]: S[K] extends DataSource<infer T> ? T : never };
const rank = (state: ConnectionState) => CONNECTION_STATES.indexOf(state);

/**
 * Combines sources into one whose value is an object of their values, defined once every member has a value. Its
 * connection is the worst of the members' (`offline`, `stale`, `connecting`, `live`), `updatedAt` and `sourceTime` are the
 * oldest of theirs, and `error` is the first member error. It listens to its members while it has listeners itself;
 * disposing it does not dispose them.
 */
export function combineSources<S extends Record<string, DataSource<unknown>>>(sources: S, options: Pick<SourceOptions<unknown>, 'clock'> = {}): DataSource<CombinedValue<S>> {
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) throw new Error('combineSources takes an object of sources, for example { orders, docks }.');
  const entries = Object.entries(sources);
  if (!entries.length) throw new Error('combineSources needs at least one source.');
  for (const [key, source] of entries) if (!source || typeof source.getSnapshot !== 'function' || typeof source.subscribe !== 'function') throw new Error(`combineSources: ${key} is not a source.`);
  validateSourceOptions(options, 'combineSources');
  let seen: readonly SourceSnapshot<unknown>[] = [], value: CombinedValue<S> | undefined;
  const combine = (controls: Pick<SourceControls<CombinedValue<S>>, 'publish' | 'setConnection' | 'snapshot'>) => {
    const members = entries.map(([, source]) => source.getSnapshot());
    if (members.length === seen.length && members.every((member, index) => member === seen[index])) return;
    seen = members;
    const connection = members.map(member => member.connection).reduce((worst, state) => rank(state) > rank(worst) ? state : worst, 'live' as ConnectionState);
    const error = members.find(member => member.error)?.error ?? null;
    const oldest = (key: 'updatedAt' | 'sourceTime') => { const times = members.map(member => member[key]).filter((time): time is number => time !== null); return times.length ? Math.min(...times) : null; };
    if (members.every(member => member.value !== undefined)) {
      const changed = !value || entries.some(([key], index) => (value as Record<string, unknown>)[key] !== members[index].value);
      if (changed) value = Object.freeze(Object.fromEntries(entries.map(([key], index) => [key, members[index].value]))) as CombinedValue<S>;
      const current = controls.snapshot(), updatedAt = oldest('updatedAt') ?? undefined, sourceTime = oldest('sourceTime');
      if (changed || current.updatedAt !== (updatedAt ?? current.updatedAt) || current.sourceTime !== sourceTime) controls.publish(value!, { sourceTime, updatedAt });
    }
    const current = controls.snapshot();
    if (current.connection !== connection || current.error !== error) controls.setConnection(connection, error);
  };
  const source = createSource<CombinedValue<S>>({ clock: options.clock ?? systemClock }, controls => {
    seen = [];
    const unsubscribe = entries.map(([, member]) => member.subscribe(() => combine(controls)));
    combine(controls);
    return () => unsubscribe.forEach(fn => fn());
  }, 'combineSources');
  return readOnly(source);
}
