'use client';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { DataSource, SourceSnapshot } from '@opsorama/core/data';

/**
 * Creates a source once per mounted component and disposes it after the component unmounts. A React StrictMode remount
 * keeps the same source: disposal waits until the cleanup is not followed by a remount. Sources shared through a module
 * or a context do not need it.
 */
export function useSource<S extends DataSource<unknown>>(create: () => S): S {
  const [source] = useState(create), pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(pending.current);
    return () => { pending.current = setTimeout(() => source.dispose(), 0); };
  }, [source]);
  return source;
}

/** Options of `useDataset`. */
export interface UseDatasetOptions {
  /** Milliseconds between re-renders for fast sources, leading and trailing. Default: none. */
  throttle?: number;
}

/** The source's snapshot, re-rendering when it changes. Subscribes on the client only, so server rendering starts no work. */
export function useDataset<T>(source: DataSource<T>, select?: undefined, options?: UseDatasetOptions): SourceSnapshot<T>;
/** A part of the source's snapshot, re-rendering only when `select` returns a different value (`Object.is`). */
export function useDataset<T, R>(source: DataSource<T>, select: (snapshot: SourceSnapshot<T>) => R, options?: UseDatasetOptions): R;
export function useDataset<T, R>(source: DataSource<T>, select?: (snapshot: SourceSnapshot<T>) => R, options: UseDatasetOptions = {}): SourceSnapshot<T> | R {
  const { throttle = 0 } = options;
  if (typeof throttle !== 'number' || !Number.isFinite(throttle) || throttle < 0) throw new Error(`useDataset: throttle must be a number of milliseconds of at least 0; got ${String(throttle)}.`);
  const cache = useRef<{ source?: DataSource<T>; snapshot?: SourceSnapshot<T>; select?: typeof select; value?: SourceSnapshot<T> | R }>({});
  const subscribe = useCallback((notify: () => void) => {
    if (!throttle) return source.subscribe(notify);
    let last = -Infinity, timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => { timer = undefined; last = Date.now(); notify(); };
    const unsubscribe = source.subscribe(() => {
      if (timer !== undefined) return;
      const wait = last + throttle - Date.now();
      if (wait <= 0) run(); else timer = setTimeout(run, wait);
    });
    return () => { unsubscribe(); clearTimeout(timer); };
  }, [source, throttle]);
  const read = () => {
    const snapshot = source.getSnapshot(), cached = cache.current;
    if (cached.source === source && cached.snapshot === snapshot && cached.select === select) return cached.value as SourceSnapshot<T> | R;
    const value = select ? select(snapshot) : snapshot;
    const stable = cached.source === source && 'value' in cached && Object.is(cached.value, value) ? cached.value as SourceSnapshot<T> | R : value;
    cache.current = { source, snapshot, select, value: stable };
    return stable;
  };
  return useSyncExternalStore(subscribe, read, read);
}
