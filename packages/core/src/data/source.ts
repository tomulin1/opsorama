/**
 * The source contract of `@opsorama/core/data` and the lifecycle every source shares: a latest value with a connection
 * status, lazy start with a grace period, coalesced notifications, `staleAfter` and an injectable clock.
 */

/** Connection of a source: waiting for its first value, receiving values, behind, or unreachable. */
export type ConnectionState = 'connecting' | 'live' | 'stale' | 'offline';
/** Every `ConnectionState`, from best to worst. */
export const CONNECTION_STATES: readonly ConnectionState[] = Object.freeze(['live', 'connecting', 'stale', 'offline'] as const);

/** One immutable snapshot of a source. A new object replaces it on every change. */
export interface SourceSnapshot<T> {
  /** The latest value; undefined until the first one. After an error the last value stays. */
  value: T | undefined;
  connection: ConnectionState;
  /** Clock time (milliseconds) when the last value arrived, or null before the first. */
  updatedAt: number | null;
  /** Time (milliseconds) of the data at its source, when the source reports it; otherwise null. */
  sourceTime: number | null;
  /** The last error; cleared by the next value. */
  error: Error | null;
  /** Local counter that increases with every snapshot. */
  revision: number;
}

/**
 * A live value with a connection status. `getSnapshot` and `subscribe` have the same shape as `SceneStore`, so React's
 * `useSyncExternalStore` and a Vue `shallowRef` consume both the same way. A source starts its work (timer, request,
 * socket) when the first listener subscribes and stops `SOURCE_GRACE_MS` after the last one leaves.
 */
export interface DataSource<T> {
  getSnapshot(): SourceSnapshot<T>;
  /** Listeners are called after changes; several changes in the same task produce one call. */
  subscribe(listener: () => void): () => void;
  /** Ends the source for good: stops its work and drops its listeners. `getSnapshot` keeps returning the last snapshot. */
  dispose(): void;
}

/** Time and timers a source uses; replace it in tests with `createFakeClock` from `@opsorama/core/data/testing`. */
export interface DataClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
/** The real clock: `Date.now` and the global timers. */
export const systemClock: DataClock = Object.freeze({
  now: () => Date.now(),
  setTimeout: (callback: () => void, ms: number) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
});

/** Milliseconds a source keeps running after its last listener leaves, so a remount (React StrictMode) does not restart it. */
export const SOURCE_GRACE_MS = 1000;

/** Options every source accepts. */
export interface SourceOptions<T> {
  /** A value to start with, for example data rendered on the server. The source starts `live` with it. */
  initial?: T;
  /** Milliseconds without a value after which a live source becomes `stale`. */
  staleAfter?: number;
  /** Default `systemClock`. */
  clock?: DataClock;
}

/** What a source's work receives while it runs. */
export interface SourceControls<T> {
  /**
   * Sets a new value: the source becomes `live` and its error clears. `updatedAt` defaults to the clock's time; combinations
   * pass their oldest member's.
   */
  publish(value: T, details?: { sourceTime?: number | null; updatedAt?: number }): void;
  /** Sets the connection (and optionally the error) without changing the value. */
  setConnection(state: ConnectionState, error?: Error | null): void;
  /** The current snapshot. */
  snapshot(): SourceSnapshot<T>;
  clock: DataClock;
}
/** The work of a source: started on the first listener, stopped by the returned function. */
export type SourceWork<T> = (controls: SourceControls<T>) => (() => void) | void;

/** A source plus the controls of its value, for sources whose value the creator sets (push sources, combinations). */
export interface ControlledSource<T> extends DataSource<T>, Omit<SourceControls<T>, 'clock'> {}

export function validateSourceOptions(options: SourceOptions<unknown>, name: string): void {
  if (options === null || typeof options !== 'object') throw new Error(`${name} options must be an object, for example { staleAfter: 15000 }.`);
  const { staleAfter, clock } = options;
  if (staleAfter !== undefined && (typeof staleAfter !== 'number' || !Number.isFinite(staleAfter) || staleAfter <= 0)) throw new Error(`${name}: staleAfter must be a positive number of milliseconds; got ${String(staleAfter)}.`);
  if (clock !== undefined && (!clock || typeof clock.now !== 'function' || typeof clock.setTimeout !== 'function' || typeof clock.clearTimeout !== 'function')) throw new Error(`${name}: clock must have now, setTimeout and clearTimeout, such as systemClock or createFakeClock().`);
}
const validateConnection = (state: unknown): ConnectionState => {
  if (!CONNECTION_STATES.includes(state as ConnectionState)) throw new Error(`Unknown connection state: ${String(state)}. Use ${CONNECTION_STATES.join(', ')}.`);
  return state as ConnectionState;
};

/** Creates a source with the shared lifecycle around `work`. Internal to `@opsorama/core/data`. */
export function createSource<T>(options: SourceOptions<T>, work: SourceWork<T> | undefined, name: string): ControlledSource<T> {
  validateSourceOptions(options, name);
  const clock = options.clock ?? systemClock, { staleAfter } = options;
  const listeners = new Set<() => void>();
  const hasInitial = Object.prototype.hasOwnProperty.call(options, 'initial') && options.initial !== undefined;
  let snapshot: SourceSnapshot<T> = Object.freeze({ value: options.initial, connection: hasInitial ? 'live' : 'connecting', updatedAt: hasInitial ? clock.now() : null, sourceTime: null, error: null, revision: 0 });
  let running = false, disposed = false, stopWork: (() => void) | void = undefined, graceTimer: unknown = undefined, staleTimer: unknown = undefined, notifyQueued = false;

  const notify = () => {
    if (notifyQueued) return; notifyQueued = true;
    queueMicrotask(() => { notifyQueued = false; if (!disposed) [...listeners].forEach(listener => listener()); });
  };
  const set = (patch: Partial<Omit<SourceSnapshot<T>, 'revision'>>) => {
    if (disposed) return;
    snapshot = Object.freeze({ ...snapshot, ...patch, revision: snapshot.revision + 1 });
    notify();
  };
  const armStale = () => {
    if (staleTimer !== undefined) { clock.clearTimeout(staleTimer); staleTimer = undefined; }
    if (staleAfter === undefined || !running || snapshot.connection !== 'live' || snapshot.updatedAt === null) return;
    const remaining = Math.max(0, staleAfter - (clock.now() - snapshot.updatedAt));
    staleTimer = clock.setTimeout(() => { staleTimer = undefined; if (snapshot.connection === 'live') set({ connection: 'stale' }); }, remaining);
  };
  const controls: SourceControls<T> = {
    publish(value, details = {}) {
      if (value === undefined) throw new Error(`${name}: publish a value; undefined means "no value yet". Use setConnection to report a state without a value.`);
      const sourceTime = details.sourceTime ?? null;
      if (sourceTime !== null && (typeof sourceTime !== 'number' || !Number.isFinite(sourceTime))) throw new Error(`${name}: sourceTime must be a finite number of milliseconds or null; got ${String(sourceTime)}.`);
      set({ value, connection: 'live', updatedAt: details.updatedAt ?? clock.now(), sourceTime, error: null });
      armStale();
    },
    setConnection(state, error) {
      const connection = validateConnection(state);
      if (error !== undefined && error !== null && !(error instanceof Error)) throw new Error(`${name}: setConnection takes an Error or null as its error.`);
      set({ connection, ...(error !== undefined ? { error } : {}) });
      armStale();
    },
    snapshot: () => snapshot,
    clock,
  };
  const start = () => {
    if (running || disposed) return;
    running = true;
    stopWork = work?.(controls);
    armStale();
  };
  const stop = () => {
    if (!running) return;
    running = false;
    if (staleTimer !== undefined) { clock.clearTimeout(staleTimer); staleTimer = undefined; }
    const done = stopWork; stopWork = undefined; done?.();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (disposed) throw new Error(`${name} has been disposed; create a new source.`);
      if (typeof listener !== 'function') throw new Error(`${name}: subscribe takes a function.`);
      listeners.add(listener);
      if (graceTimer !== undefined) { clock.clearTimeout(graceTimer); graceTimer = undefined; }
      start();
      let active = true;
      return () => {
        if (!active) return; active = false;
        listeners.delete(listener);
        if (listeners.size || disposed) return;
        graceTimer = clock.setTimeout(() => { graceTimer = undefined; if (!listeners.size) stop(); }, SOURCE_GRACE_MS);
      };
    },
    dispose() {
      if (disposed) return;
      if (graceTimer !== undefined) { clock.clearTimeout(graceTimer); graceTimer = undefined; }
      stop(); disposed = true; listeners.clear();
    },
    publish: controls.publish,
    setConnection: controls.setConnection,
    snapshot: controls.snapshot,
  };
}

/** The read side of a source, without its controls. Internal to `@opsorama/core/data`. */
export const readOnly = <T>({ getSnapshot, subscribe, dispose }: DataSource<T>): DataSource<T> => ({ getSnapshot, subscribe, dispose });
