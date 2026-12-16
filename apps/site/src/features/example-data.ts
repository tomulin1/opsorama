'use client';
import { useCallback, useEffect, useRef } from 'react';
import type { SceneNode, SceneStore } from '@opsorama/core';
import { bindScene, freshnessOf, pushSource, type PanelFreshness, type PushSource } from '@opsorama/core/data';
import { useSceneFrame } from '@opsorama/react';
import { useDataset, useSource } from '@opsorama/react/data';
import { followSnapshotLighting } from './snapshot-lighting';

/** Real seconds between publishes of a live example's readings, so its panels change about once a second. */
const LIVE_PUBLISH_SECONDS = 1;

/**
 * The data of a domain example that switches between mock snapshots: one push source holds the current snapshot,
 * `bindScene` maps it into the store, and the panels read it with its freshness. `show(snapshot)` switches the scenario.
 * With `live`, the shown snapshot is the base of simulated readings: the renderer's frames advance it (so it follows the
 * scene's pause and speed and stops in hidden tabs) and the source publishes `live(base, seconds)` about once a second.
 * `toNodes` and `live` must be stable functions (defined at module level). Use it under a `DashboardProvider`.
 */
export function useSnapshotScene<S extends { time: string }>(store: SceneStore, initial: () => S, toNodes: (snapshot: S) => SceneNode[], label: string, live?: (base: S, seconds: number) => S): { snapshot: S; source: PushSource<S>; freshness: PanelFreshness; show(snapshot: S): void } {
  const base = useRef<S | null>(null), elapsed = useRef(0), publishedAt = useRef(0);
  const source = useSource(() => { base.current = initial(); return pushSource<S>({ initial: live ? live(base.current, 0) : base.current }); });
  useEffect(() => bindScene(source, store, toNodes, { throttle: 0 }), [source, store, toNodes]);
  useEffect(() => followSnapshotLighting(store, source), [source, store]);
  useSceneFrame(frame => {
    if (!live || base.current === null) return;
    elapsed.current += frame.delta;
    const now = performance.now() / 1000;
    if (now - publishedAt.current < LIVE_PUBLISH_SECONDS) return;
    publishedAt.current = now;
    source.publish(live(base.current, elapsed.current), { sourceTime: Date.now() });
  });
  const show = useCallback((next: S) => { base.current = next; elapsed.current = 0; source.publish(live ? live(next, 0) : next); }, [source, live]);
  const current = useDataset(source);
  return { snapshot: current.value as S, source, freshness: freshnessOf(current, live ? {} : { labels: { live: label } }), show };
}
