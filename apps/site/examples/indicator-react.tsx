import { createRoot } from 'react-dom/client';
import { createSceneStore, type AssetNode } from '@opsorama/core';
import { DashboardProvider, Asset, SceneCanvas } from '@opsorama/react';
import type { SceneRenderer } from '@opsorama/three';
import { catalogAssets } from '@opsorama/objects';
import { studio } from './appearance';

export function mountIndicatorReact(container: HTMLElement, initial: AssetNode, ready: (renderer: SceneRenderer) => void) {
  const store = createSceneStore(undefined, { ...studio, motion: false, shadows: false }), root = createRoot(container);
  const update = (node: AssetNode) => root.render(<DashboardProvider store={store}><SceneCanvas assets={catalogAssets} style={{ height: 380 }} onReady={ready}><Asset {...node} /></SceneCanvas></DashboardProvider>);
  update(initial);
  return { store, update, dispose: () => { queueMicrotask(() => { root.unmount(); store.dispose(); }); } };
}
