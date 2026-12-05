import { keyedCollection, type CollectionHandlers, type EntityPatch, type EntitySnapshot, type KeyedCollection } from './collection';
import { pushSource } from './sources';
import { CONNECTION_STATES, systemClock, validateSourceOptions, type ConnectionState, type DataClock, type DataSource, type SourceOptions } from './source';

/** One timed entry of a recording. */
export interface RecordingEntry {
  /**
   * Milliseconds from the start of the recording.
   * @minimum 0
   */
  at: number;
  /** A new value (`values` recordings). */
  value?: unknown;
  /** A change of one entity (`patches` recordings). */
  patch?: EntityPatch<unknown>;
  /** A full resynchronization (`patches` recordings). */
  snapshot?: EntitySnapshot<unknown>;
  /** A change of the connection. */
  connection?: ConnectionState;
  /** The message of an error recorded with a connection change. */
  error?: string;
  /** Time (milliseconds) of the data at its source. */
  sourceTime?: number | null;
}
/**
 * A recorded stream of a source, as JSON: plain values (`values`) or entity patches after an initial snapshot
 * (`patches`). `replaySource` plays it, `recordSource` makes one, `validateRecording` checks one.
 */
export interface Recording {
  format: 'opsorama-recording';
  /** Format version; currently 1. */
  version: 1;
  kind: 'values' | 'patches';
  /** The collection at the start (`patches` recordings). */
  initial?: EntitySnapshot<unknown>;
  /** Entries in order of `at`. */
  entries: RecordingEntry[];
}
/** One problem of a recording: a JSON Pointer path and a message that names the fix. */
export interface RecordingProblem { path: string; message: string }

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const snapshotProblems = (value: unknown, path: string): RecordingProblem[] =>
  !isObject(value) || !Array.isArray(value.entities) || typeof value.revision !== 'string' ? [{ path, message: 'A snapshot must be { entities: [...], revision: string }.' }] : [];

/** Checks a recording, for example parsed JSON, and returns every problem; an empty array means `replaySource` accepts it. */
export function validateRecording(input: unknown): RecordingProblem[] {
  if (!isObject(input)) return [{ path: '', message: 'A recording must be an object { format: "opsorama-recording", version: 1, kind, entries }.' }];
  const problems: RecordingProblem[] = [];
  if (input.format !== 'opsorama-recording') problems.push({ path: '/format', message: 'Set format to "opsorama-recording".' });
  if (input.version !== 1) problems.push({ path: '/version', message: `Unsupported version ${String(input.version)}; this release reads version 1.` });
  if (input.kind !== 'values' && input.kind !== 'patches') problems.push({ path: '/kind', message: 'Set kind to "values" (plain values) or "patches" (entity patches after an initial snapshot).' });
  if (input.kind === 'patches') problems.push(...snapshotProblems(input.initial, '/initial'));
  if (!Array.isArray(input.entries)) return [...problems, { path: '/entries', message: 'entries must be an array of { at, value | patch | snapshot | connection }.' }];
  let previous = 0;
  input.entries.forEach((entry, index) => {
    const path = `/entries/${index}`;
    if (!isObject(entry)) { problems.push({ path, message: 'An entry must be an object with at and one of value, patch, snapshot or connection.' }); return; }
    if (typeof entry.at !== 'number' || !Number.isFinite(entry.at) || entry.at < 0) problems.push({ path: `${path}/at`, message: 'at must be a number of milliseconds of at least 0.' });
    else if (entry.at < previous) problems.push({ path: `${path}/at`, message: `Entries must be in order of at; ${entry.at} follows ${previous}.` });
    else previous = entry.at;
    const content = ['value', 'patch', 'snapshot'].filter(name => entry[name] !== undefined);
    if (content.length > 1) problems.push({ path, message: `An entry carries one of value, patch or snapshot; this one has ${content.join(' and ')}.` });
    if (!content.length && entry.connection === undefined) problems.push({ path, message: 'An entry needs a value, patch, snapshot or connection.' });
    if (input.kind === 'values' && (entry.patch !== undefined || entry.snapshot !== undefined)) problems.push({ path, message: 'A values recording has no patches or snapshots; use kind "patches".' });
    if (input.kind === 'patches' && entry.value !== undefined) problems.push({ path: `${path}/value`, message: 'A patches recording has no plain values; use kind "values".' });
    if (entry.patch !== undefined) {
      const patch = entry.patch;
      if (!isObject(patch) || typeof patch.eventId !== 'string' || typeof patch.entityId !== 'string' || typeof patch.revision !== 'string' || !['upsert', 'remove', 'event'].includes(patch.operation as string)) problems.push({ path: `${path}/patch`, message: "A patch needs eventId, entityId, revision and an operation 'upsert', 'remove' or 'event'." });
    }
    if (entry.snapshot !== undefined) problems.push(...snapshotProblems(entry.snapshot, `${path}/snapshot`));
    if (entry.connection !== undefined && !CONNECTION_STATES.includes(entry.connection as ConnectionState)) problems.push({ path: `${path}/connection`, message: `Unknown connection state ${String(entry.connection)}; use ${CONNECTION_STATES.join(', ')}.` });
    if (entry.error !== undefined && typeof entry.error !== 'string') problems.push({ path: `${path}/error`, message: 'error must be the message text.' });
    if (entry.sourceTime !== undefined && entry.sourceTime !== null && (typeof entry.sourceTime !== 'number' || !Number.isFinite(entry.sourceTime))) problems.push({ path: `${path}/sourceTime`, message: 'sourceTime must be a number of milliseconds or null.' });
  });
  return problems;
}
const checkRecording = (recording: unknown, name: string): Recording => {
  const problems = validateRecording(recording);
  if (problems.length) throw new Error(`${name}: invalid recording at ${problems[0].path || '/'}: ${problems[0].message}${problems.length > 1 ? ` (and ${problems.length - 1} more; see validateRecording)` : ''}`);
  return recording as Recording;
};

/** Options of `replaySource`. */
export interface ReplayOptions<T> extends SourceOptions<T> {
  /** Playback speed: 2 plays twice as fast. Default 1. */
  speed?: number;
  /** Starts again after the last entry (a `patches` recording resynchronizes to its initial snapshot). Default false. */
  loop?: boolean;
  /** `patches` recordings: the ID of an entity, as in `keyedCollection`. */
  key?(entity: unknown): string;
  /** `patches` recordings: folds domain events, as in `keyedCollection`. */
  reduce?(current: unknown, event: unknown, patch: EntityPatch<unknown>): unknown;
  /** `patches` recordings: orders revisions per entity, as in `keyedCollection`. */
  compareRevision?(a: string, b: string): number;
}

/** Runs the timed entries of a recording on a clock, from the start, until stopped. */
function play(recording: Recording, clock: DataClock, speed: number, loop: boolean, onEntry: (entry: RecordingEntry) => void, onRestart: () => void): () => void {
  let index = 0, timer: unknown, started = clock.now(), stopped = false;
  const step = () => {
    timer = undefined;
    if (stopped) return;
    while (index < recording.entries.length && (recording.entries[index].at / speed) <= clock.now() - started) onEntry(recording.entries[index++]);
    if (index < recording.entries.length) { timer = clock.setTimeout(step, Math.max(0, recording.entries[index].at / speed - (clock.now() - started))); return; }
    if (!loop || !recording.entries.length) return;
    // Start over after the last entry, as far from it as the first entry is from the start (at least 1 ms).
    timer = clock.setTimeout(() => { if (stopped) return; index = 0; started = clock.now(); onRestart(); step(); }, Math.max(1, recording.entries[0].at / speed));
  };
  step();
  return () => { stopped = true; if (timer !== undefined) clock.clearTimeout(timer); };
}

/**
 * Plays a recording with its timing through the same path as a live source, so a demo behaves like the real stream:
 * values replace the value, patches go through the rules of `keyedCollection`, and recorded connection changes reproduce
 * outages. Playback starts when the source starts (its first listener) and starts over when it starts again.
 */
export function replaySource<T = unknown>(recording: Recording, options: ReplayOptions<T> = {}): DataSource<T> {
  const checked = checkRecording(recording, 'replaySource');
  if (!options || typeof options !== 'object') throw new Error('replaySource options must be an object, for example { speed: 2, loop: true }.');
  const { speed = 1, loop = false, key, reduce, compareRevision } = options;
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed <= 0) throw new Error(`replaySource: speed must be a positive number; got ${String(speed)}.`);
  validateSourceOptions(options, 'replaySource');
  const clock = options.clock ?? systemClock;
  if (checked.kind === 'values') {
    return pushSource<T>({ ...options as SourceOptions<T>, start: ({ publish, setConnection }) => play(checked, clock, speed, loop, entry => {
      if (entry.value !== undefined) publish(entry.value as T, { sourceTime: entry.sourceTime ?? null });
      if (entry.connection !== undefined) setConnection(entry.connection, entry.error === undefined ? undefined : new Error(entry.error));
    }, () => {}) });
  }
  if (typeof key !== 'function') throw new Error('replaySource: a patches recording needs a key option, as in keyedCollection, for example { key: entity => entity.id }.');
  const initial = checked.initial!;
  return keyedCollection<unknown, unknown>({
    key, ...(reduce ? { reduce } : {}), ...(compareRevision ? { compareRevision } : {}), clock, ...(options.staleAfter !== undefined ? { staleAfter: options.staleAfter } : {}),
    load: async () => initial,
    subscribe: (handlers: CollectionHandlers<unknown>) => play(checked, clock, speed, loop, entry => {
      if (entry.patch !== undefined) handlers.onPatch({ ...entry.patch, sourceTime: entry.patch.sourceTime ?? entry.sourceTime ?? null });
      if (entry.snapshot !== undefined) handlers.onSnapshot(entry.snapshot);
      if (entry.connection !== undefined) { if (entry.error !== undefined) handlers.onError(new Error(entry.error)); handlers.onConnection(entry.connection); }
    }, () => handlers.onSnapshot(initial)),
  }) as unknown as DataSource<T>;
}

/** Options of `recordSource`. */
export interface RecordOptions {
  /** Stops collecting after this many entries. Default 10000. */
  maxEntries?: number;
  /** Stops collecting after this many milliseconds. Default: none. */
  maxDuration?: number;
  /** Default `systemClock`. */
  clock?: DataClock;
}
/** A running recording. */
export interface Recorder {
  /** A copy of what was recorded so far. */
  recording(): Recording;
  /** Stops recording and returns the recording. */
  stop(): Recording;
}

/**
 * Records a source into a recording: a keyed collection as its snapshot and patches (`patches`), any other source as its
 * values (`values`), with connection changes and their timing. It listens to the source, so the source runs while it
 * records. Values must be JSON-serializable. Remove personal or confidential fields before sharing a recording.
 */
export function recordSource(source: DataSource<unknown> | KeyedCollection<unknown>, options: RecordOptions = {}): Recorder {
  if (!source || typeof source.getSnapshot !== 'function' || typeof source.subscribe !== 'function') throw new Error('recordSource: the first argument must be a source.');
  if (!options || typeof options !== 'object') throw new Error('recordSource options must be an object, for example { maxEntries: 500 }.');
  const { maxEntries = 10000, maxDuration } = options;
  if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new Error(`recordSource: maxEntries must be a positive integer; got ${String(maxEntries)}.`);
  if (maxDuration !== undefined && (typeof maxDuration !== 'number' || !Number.isFinite(maxDuration) || maxDuration <= 0)) throw new Error(`recordSource: maxDuration must be a positive number of milliseconds; got ${String(maxDuration)}.`);
  validateSourceOptions({ clock: options.clock }, 'recordSource');
  const clock = options.clock ?? systemClock, start = clock.now(), keyed = 'observe' in source && typeof source.observe === 'function';
  const entries: RecordingEntry[] = [];
  let initial: EntitySnapshot<unknown> | undefined, stopped = false, connection: ConnectionState | undefined, value: unknown;
  const add = (entry: Omit<RecordingEntry, 'at'>) => {
    const at = clock.now() - start;
    if (stopped || entries.length >= maxEntries || (maxDuration !== undefined && at > maxDuration)) return;
    entries.push(JSON.parse(JSON.stringify({ at, ...entry })) as RecordingEntry);
  };
  const unobserve = keyed ? (source as KeyedCollection<unknown>).observe(change => {
    if ('snapshot' in change) { if (!initial) initial = JSON.parse(JSON.stringify(change.snapshot)); else add({ snapshot: change.snapshot }); }
    else add({ patch: change.patch, ...(change.patch.sourceTime !== undefined ? { sourceTime: change.patch.sourceTime } : {}) });
  }) : undefined;
  const capture = () => {
    const snapshot = source.getSnapshot();
    if (!keyed && snapshot.value !== undefined && snapshot.value !== value) { value = snapshot.value; add({ value: snapshot.value, sourceTime: snapshot.sourceTime }); }
    if (snapshot.connection !== connection) {
      if (connection !== undefined || snapshot.connection !== 'live') add({ connection: snapshot.connection, ...(snapshot.error ? { error: snapshot.error.message } : {}) });
      connection = snapshot.connection;
    }
  };
  const unsubscribe = source.subscribe(capture);
  capture();
  const recording = (): Recording => ({ format: 'opsorama-recording', version: 1, kind: keyed ? 'patches' : 'values', ...(keyed ? { initial: initial ?? { entities: [], revision: '0' } } : {}), entries: entries.map(entry => ({ ...entry })) });
  return {
    recording,
    stop() { if (!stopped) { stopped = true; unsubscribe(); unobserve?.(); } return recording(); },
  };
}

/** Anything with the renderer's frame hook: `SceneRenderer` from `@opsorama/three`, or a test double. */
export interface FrameSource { onFrame(listener: (frame: { delta: number }) => void): () => void }
/** A clock on scene time, with `dispose` to stop following the frames. */
export interface SceneDataClock extends DataClock { dispose(): void }

/**
 * A clock that follows the scene's frames: it advances by each frame's scene seconds, so it stops while the scene is paused
 * or the page is hidden and runs faster with the scene's speed. Pass it to `replaySource` to play a recording in step with
 * the scene. Timers run on the frame in which they become due.
 */
export function sceneClock(frames: FrameSource): SceneDataClock {
  if (!frames || typeof frames.onFrame !== 'function') throw new Error('sceneClock needs a renderer (anything with onFrame).');
  let now = 0, next = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const run = () => {
    for (;;) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= now).sort(([a, x], [b, y]) => x.at - y.at || a - b)[0];
      if (!due) return;
      timers.delete(due[0]); due[1].callback();
    }
  };
  const stop = frames.onFrame(frame => { if (frame.delta > 0) now += frame.delta * 1000; run(); });
  return {
    now: () => now,
    setTimeout(callback, ms) { const id = next++; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), callback }); return id; },
    clearTimeout(handle) { timers.delete(handle as number); },
    dispose() { stop(); timers.clear(); },
  };
}
