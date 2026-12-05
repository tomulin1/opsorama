import { getCurrentInstance, getCurrentScope, onBeforeUnmount, onMounted, onScopeDispose, shallowRef, type ShallowRef } from 'vue';
import type { DataSource, SourceSnapshot } from '@opsorama/core/data';

/** Creates a source and disposes it when the current component or effect scope ends. */
export function useSource<S extends DataSource<unknown>>(create: () => S): S {
  const source = create();
  if (getCurrentScope()) onScopeDispose(() => source.dispose());
  return source;
}

/** Options of `useDataset`. */
export interface UseDatasetOptions {
  /** Milliseconds between updates for fast sources, leading and trailing. Default: none. */
  throttle?: number;
}

/**
 * A read-only shallow ref of the source's snapshot, or of the part `select` returns, updated when it changes (`Object.is`).
 * In a component it subscribes when mounted, so server rendering starts no work; in another effect scope it subscribes
 * at once. It unsubscribes when the component unmounts or the scope ends.
 */
export function useDataset<T>(source: DataSource<T>, select?: undefined, options?: UseDatasetOptions): Readonly<ShallowRef<SourceSnapshot<T>>>;
export function useDataset<T, R>(source: DataSource<T>, select: (snapshot: SourceSnapshot<T>) => R, options?: UseDatasetOptions): Readonly<ShallowRef<R>>;
export function useDataset<T, R>(source: DataSource<T>, select?: (snapshot: SourceSnapshot<T>) => R, options: UseDatasetOptions = {}): Readonly<ShallowRef<SourceSnapshot<T> | R>> {
  const { throttle = 0 } = options;
  if (typeof throttle !== 'number' || !Number.isFinite(throttle) || throttle < 0) throw new Error(`useDataset: throttle must be a number of milliseconds of at least 0; got ${String(throttle)}.`);
  const pick = () => select ? select(source.getSnapshot()) : source.getSnapshot();
  const state = shallowRef<SourceSnapshot<T> | R>(pick());
  const update = () => { const next = pick(); if (!Object.is(next, state.value)) state.value = next; };
  let unsubscribe: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined, last = -Infinity;
  const run = () => { timer = undefined; last = Date.now(); update(); };
  const listen = () => {
    if (unsubscribe) return;
    unsubscribe = source.subscribe(() => {
      if (!throttle) return update();
      if (timer !== undefined) return;
      const wait = last + throttle - Date.now();
      if (wait <= 0) run(); else timer = setTimeout(run, wait);
    });
    update();
  };
  const stop = () => { unsubscribe?.(); unsubscribe = undefined; clearTimeout(timer); timer = undefined; };
  if (getCurrentInstance()) { onMounted(listen); onBeforeUnmount(stop); }
  else if (getCurrentScope()) { listen(); onScopeDispose(stop); }
  else listen();
  return state;
}
