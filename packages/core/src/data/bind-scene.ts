import type { SceneNode, SceneStore } from '../index';
import { systemClock, validateSourceOptions, type DataClock, type DataSource } from './source';

/** Options of `bindScene`. */
export interface BindSceneOptions {
  /** Milliseconds between scene writes, leading and trailing, so the latest value always arrives. Default 100; 0 writes every change. */
  throttle?: number;
  /** Receives errors of the mapper or the store. Default: rethrown, so they surface as uncaught errors. */
  onError?: (error: Error) => void;
  /** Default `systemClock`. */
  clock?: DataClock;
}

/** Node IDs each binding writes, per store, to detect two bindings writing one ID. */
const owners = new WeakMap<SceneStore, Map<string, symbol>>();

/**
 * Keeps the nodes made from a source in a scene store: calls the host's pure `toNodes(value)` when the value changes and
 * writes the result with `SceneStore.apply`. Unchanged nodes keep their objects, so only changed nodes reach the
 * renderer. The binding removes only node IDs it wrote: static nodes the host adds stay, and a node with the same ID as a
 * static one takes it over. An ID that another binding of the same store writes is an error. Returns the unbind function,
 * which stops listening and leaves the nodes in place.
 */
export function bindScene<T>(source: DataSource<T>, store: SceneStore, toNodes: (value: T) => readonly SceneNode[], options: BindSceneOptions = {}): () => void {
  if (!source || typeof source.getSnapshot !== 'function' || typeof source.subscribe !== 'function') throw new Error('bindScene: the first argument must be a source, such as pushSource() or pollingSource(…).');
  if (!store || typeof store.apply !== 'function') throw new Error('bindScene: the second argument must be a scene store from createSceneStore.');
  if (typeof toNodes !== 'function') throw new Error('bindScene: toNodes must be a function from the value to scene nodes.');
  if (!options || typeof options !== 'object') throw new Error('bindScene options must be an object, for example { throttle: 100 }.');
  const { throttle = 100, onError } = options;
  if (typeof throttle !== 'number' || !Number.isFinite(throttle) || throttle < 0) throw new Error(`bindScene: throttle must be a number of milliseconds of at least 0; got ${String(throttle)}.`);
  if (onError !== undefined && typeof onError !== 'function') throw new Error('bindScene: onError must be a function.');
  validateSourceOptions({ clock: options.clock }, 'bindScene');
  const clock = options.clock ?? systemClock, me = Symbol('bindScene');
  const registry = owners.get(store) ?? new Map<string, symbol>(); owners.set(store, registry);
  let owned = new Set<string>(), written: unknown = undefined, lastWrite = -Infinity, timer: unknown = undefined, active = true;

  const fail = (reason: unknown) => { const error = reason instanceof Error ? reason : new Error(String(reason)); if (onError) onError(error); else throw error; };
  const write = () => {
    timer = undefined;
    const { value } = source.getSnapshot();
    if (!active || value === undefined || value === written) return;
    written = value; lastWrite = clock.now();
    try {
      const nodes = toNodes(value);
      if (!Array.isArray(nodes)) throw new Error('bindScene: toNodes must return an array of scene nodes.');
      const ids = new Set(nodes.map(node => node?.id));
      const taken = [...ids].find(id => { const owner = registry.get(id); return owner !== undefined && owner !== me; });
      if (taken !== undefined) throw new Error(`bindScene: node ${taken} is written by another binding of this store. Give each binding its own node IDs, for example with a prefix.`);
      store.apply({ upsert: nodes, remove: [...owned].filter(id => !ids.has(id)) });
      for (const id of owned) if (!ids.has(id)) registry.delete(id);
      for (const id of ids) registry.set(id, me);
      owned = ids;
    } catch (error) { fail(error); }
  };
  const changed = () => {
    if (!active || timer !== undefined) return;
    const wait = lastWrite + throttle - clock.now();
    if (wait <= 0) write(); else timer = clock.setTimeout(write, wait);
  };
  const unsubscribe = source.subscribe(changed);
  changed();
  return () => {
    if (!active) return; active = false;
    unsubscribe();
    if (timer !== undefined) clock.clearTimeout(timer);
    for (const id of owned) if (registry.get(id) === me) registry.delete(id);
  };
}
