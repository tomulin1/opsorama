import { createSource, readOnly, type ConnectionState, type DataSource, type SourceOptions } from './source';

/** A full set of entities at one revision of the upstream system. */
export interface EntitySnapshot<T> {
  entities: readonly T[];
  /** Opaque position of the upstream system (an offset, a sequence, a cursor) that later patches follow. */
  revision: string;
  /** Time (milliseconds) of the data at its source. */
  sourceTime?: number | null;
}
/**
 * One change of one entity: a whole new entity (`upsert`), a removal (`remove`) or a domain event that `reduce` folds into
 * the entity (`event`).
 */
export interface EntityPatch<T, E = unknown> {
  /** Unique per event; a repeated ID (at-least-once delivery) is dropped. */
  eventId: string;
  entityId: string;
  /** Opaque revision of this change; ordered per entity by `compareRevision` when given. */
  revision: string;
  operation: 'upsert' | 'remove' | 'event';
  /** The entity, for `upsert`. */
  value?: T;
  /** The domain event, for `event`. */
  event?: E;
  /** Time (milliseconds) of the change at its source. */
  sourceTime?: number | null;
}
/** What a collection's subscription reports. */
export interface CollectionHandlers<T, E = unknown> {
  onPatch(patch: EntityPatch<T, E>): void;
  /** A full resynchronization, for example after a reconnect without replay or on every poll. */
  onSnapshot(snapshot: EntitySnapshot<T>): void;
  onConnection(state: ConnectionState): void;
  onError(error: Error): void;
}
/** Options of `keyedCollection`. */
export interface CollectionOptions<T, E = unknown> extends SourceOptions<ReadonlyMap<string, T>> {
  /** The ID of an entity. */
  key(entity: T): string;
  /** Loads the initial snapshot. */
  load(signal: AbortSignal): Promise<EntitySnapshot<T>>;
  /**
   * Opens the change stream after `afterRevision` and returns its close function. Without it the snapshot is loaded once.
   * With `replay: false`, `afterRevision` is null and the stream opens before the snapshot load.
   */
  subscribe?(handlers: CollectionHandlers<T, E>, afterRevision: string | null): () => void;
  /**
   * Whether the stream can continue after a revision (a Kafka offset, a JetStream sequence). Default true: the snapshot
   * loads first and the stream opens after its revision. False: the stream opens first, its patches are buffered while
   * the snapshot loads and applied after it; `compareRevision` then drops those the snapshot already contains.
   */
  replay?: boolean;
  /** Folds a domain event into an entity: returns the next entity, or undefined to remove it. Required for `event` patches. */
  reduce?(current: T | undefined, event: E, patch: EntityPatch<T, E>): T | undefined;
  /**
   * Orders two revisions of one entity: negative when `a` is older than `b`. A patch not newer than the entity's last
   * revision is dropped, so a late event from another partition cannot overwrite newer state. Without it patches apply
   * in arrival order.
   */
  compareRevision?(a: string, b: string): number;
  /** How many recent event IDs are remembered for deduplication. Default 1000. */
  dedupeWindow?: number;
  /** Milliseconds before a failed snapshot load is retried. Default 5000. */
  retry?: number;
}
/** What `observe` reports: each applied snapshot and patch, in order (used by `recordSource`). */
export type CollectionChange<T, E = unknown> = { snapshot: EntitySnapshot<T> } | { patch: EntityPatch<T, E> };
/** A keyed collection: a source of a read-only map from entity ID to entity. */
export interface KeyedCollection<T, E = unknown> extends DataSource<ReadonlyMap<string, T>> {
  /** Calls `listener` with every snapshot and patch the collection applies, while the collection runs. */
  observe(listener: (change: CollectionChange<T, E>) => void): () => void;
}

/** Whether two JSON-like values hold the same data (arrays and plain objects by value). */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => sameData(item, b[index]));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(b) || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  const left = Object.keys(a), right = Object.keys(b);
  return left.length === right.length && left.every(key => Object.prototype.hasOwnProperty.call(b, key) && sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
const OPERATIONS = ['upsert', 'remove', 'event'];

/**
 * A source of entities by ID from an API with a snapshot and a change stream (WebSocket, SSE, a message broker through a
 * gateway). It loads the snapshot, opens the stream after its revision, drops repeated event IDs, orders revisions per
 * entity with `compareRevision`, folds domain events with `reduce`, and replaces everything on a resynchronizing snapshot.
 * Entities whose data did not change keep their objects. Patches in one task produce one new map. The stream closes when
 * the collection stops; it loads the snapshot again when it starts again.
 */
export function keyedCollection<T, E = unknown>(options: CollectionOptions<T, E>): KeyedCollection<T, E> {
  if (!options || typeof options !== 'object') throw new Error('keyedCollection needs options { key, load, subscribe? }.');
  const { key, load, subscribe, replay = true, reduce, compareRevision, dedupeWindow = 1000, retry = 5000 } = options;
  if (typeof key !== 'function') throw new Error('keyedCollection: key must be a function that returns the ID of an entity.');
  if (typeof load !== 'function') throw new Error('keyedCollection: load must be a function that returns a promise of { entities, revision }.');
  for (const [name, fn] of [['subscribe', subscribe], ['reduce', reduce], ['compareRevision', compareRevision]] as const) if (fn !== undefined && typeof fn !== 'function') throw new Error(`keyedCollection: ${name} must be a function.`);
  if (!Number.isInteger(dedupeWindow) || dedupeWindow < 1) throw new Error(`keyedCollection: dedupeWindow must be a positive integer; got ${String(dedupeWindow)}.`);
  if (typeof retry !== 'number' || !Number.isFinite(retry) || retry <= 0) throw new Error(`keyedCollection: retry must be a positive number of milliseconds; got ${String(retry)}.`);
  const observers = new Set<(change: CollectionChange<T, E>) => void>();

  const source = createSource<ReadonlyMap<string, T>>(options, controls => {
    const { publish, setConnection, snapshot, clock } = controls;
    const seen = new Set<string>(), seenOrder: string[] = [];
    let entities = new Map<string, T>(snapshot().value ?? []), revisions = new Map<string, string>();
    let loaded = false, buffer: EntityPatch<T, E>[] = [], stopped = false, close: (() => void) | undefined, timer: unknown, controller: AbortController | null = null;
    let dirty = false, sourceTime: number | null = null;
    const flush = () => { dirty = false; if (!stopped) publish(new Map(entities), { sourceTime }); };
    const changed = (time: number | null | undefined) => { if (time !== undefined && time !== null) sourceTime = time; if (!dirty) { dirty = true; queueMicrotask(flush); } };
    const fail = (reason: unknown) => { const error = reason instanceof Error ? reason : new Error(String(reason)); setConnection(snapshot().value === undefined ? 'connecting' : 'stale', error); };
    const notify = (change: CollectionChange<T, E>) => observers.forEach(observer => observer(change));

    const applySnapshot = (next: EntitySnapshot<T>) => {
      if (!next || !Array.isArray(next.entities) || typeof next.revision !== 'string') throw new Error('keyedCollection: a snapshot must be { entities: [...], revision: string }.');
      const map = new Map<string, T>();
      for (const entity of next.entities) {
        const id = key(entity);
        if (typeof id !== 'string') throw new Error('keyedCollection: key must return a string ID.');
        const previous = entities.get(id);
        map.set(id, previous !== undefined && sameData(previous, entity) ? previous : entity);
      }
      entities = map; revisions = new Map([...map.keys()].map(id => [id, next.revision]));
      notify({ snapshot: next });
      changed(next.sourceTime);
    };
    const applyPatch = (patch: EntityPatch<T, E>) => {
      if (!patch || typeof patch.eventId !== 'string' || typeof patch.entityId !== 'string' || typeof patch.revision !== 'string' || !OPERATIONS.includes(patch.operation)) throw new Error("keyedCollection: a patch needs eventId, entityId, revision and an operation 'upsert', 'remove' or 'event'.");
      if (seen.has(patch.eventId)) return;
      seen.add(patch.eventId); seenOrder.push(patch.eventId);
      if (seenOrder.length > dedupeWindow) seen.delete(seenOrder.shift()!);
      const last = revisions.get(patch.entityId);
      if (compareRevision && last !== undefined && compareRevision(patch.revision, last) <= 0) return;
      const current = entities.get(patch.entityId);
      let next: T | undefined;
      if (patch.operation === 'upsert') { if (patch.value === undefined) throw new Error(`keyedCollection: upsert ${patch.eventId} has no value.`); next = patch.value; }
      else if (patch.operation === 'remove') next = undefined;
      else { if (!reduce) throw new Error(`keyedCollection: event ${patch.eventId} needs a reduce option to fold it into ${patch.entityId}.`); next = reduce(current, patch.event as E, patch); }
      revisions.set(patch.entityId, patch.revision);
      notify({ patch });
      if (next === undefined) { if (!entities.delete(patch.entityId)) return; }
      else if (current !== undefined && sameData(current, next)) return;
      else entities.set(patch.entityId, next);
      changed(patch.sourceTime);
    };
    const handlers: CollectionHandlers<T, E> = {
      onPatch(patch) { if (stopped) return; try { if (loaded) applyPatch(patch); else buffer.push(patch); } catch (error) { fail(error); } },
      onSnapshot(next) { if (stopped) return; try { loaded = true; buffer = []; applySnapshot(next); } catch (error) { fail(error); } },
      onConnection(state) { if (!stopped) setConnection(state); },
      onError(error) { if (!stopped) fail(error); },
    };
    const open = (afterRevision: string | null) => { if (subscribe && !stopped && !close) close = subscribe(handlers, afterRevision); };
    const start = () => {
      timer = undefined;
      const current = new AbortController(); controller = current;
      if (!replay) open(null);
      Promise.resolve().then(() => load(current.signal)).then(next => {
        if (stopped || current.signal.aborted) return;
        loaded = true; applySnapshot(next);
        const pending = buffer; buffer = [];
        pending.forEach(applyPatch);
        if (replay) open(next.revision);
      }).catch(reason => {
        if (stopped || current.signal.aborted) return;
        fail(reason);
        timer = clock.setTimeout(start, retry);
      });
    };
    start();
    return () => {
      stopped = true; controller?.abort();
      if (timer !== undefined) clock.clearTimeout(timer);
      close?.(); close = undefined;
    };
  }, 'keyedCollection');
  return {
    ...readOnly(source),
    observe(listener) {
      if (typeof listener !== 'function') throw new Error('keyedCollection: observe takes a function.');
      observers.add(listener);
      return () => { observers.delete(listener); };
    },
  };
}
