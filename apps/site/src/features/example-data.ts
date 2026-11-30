'use client';
import { useEffect } from 'react';
import type { SceneNode, SceneStore } from '@opsorama/core';
import { bindScene, freshnessOf, pushSource, type PanelFreshness, type PushSource } from '@opsorama/core/data';
import { useDataset, useSource } from '@opsorama/react/data';

/**
 * The data of a domain example that switches between mock snapshots: one push source holds the current snapshot,
 * `bindScene` maps it into the store, and the panels read it with its freshness. Switching the scenario publishes the
 * next snapshot. `toNodes` must be a stable function (defined at module level).
 */
export function useSnapshotScene<S>(store: SceneStore, initial: () => S, toNodes: (snapshot: S) => SceneNode[], label: string): { snapshot: S; source: PushSource<S>; freshness: PanelFreshness } {
  const source = useSource(() => pushSource<S>({ initial: initial() }));
  useEffect(() => bindScene(source, store, toNodes, { throttle: 0 }), [source, store, toNodes]);
  const current = useDataset(source);
  return { snapshot: current.value as S, source, freshness: freshnessOf(current, { labels: { live: label } }) };
}
