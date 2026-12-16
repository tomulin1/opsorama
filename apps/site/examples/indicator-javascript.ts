import { createSceneStore, type AssetNode } from '@opsorama/core';
import { createSceneRenderer, type SceneRenderer } from '@opsorama/three';
import { catalogAssets } from '@opsorama/objects';
import { studio } from './appearance';

export function mountIndicatorJavaScript(container: HTMLElement, initial: AssetNode, ready: (renderer: SceneRenderer) => void) {
  const store = createSceneStore({ schemaVersion: 1, nodes: [initial] }, { ...studio, motion: false, shadows: false }), renderer = createSceneRenderer(container, store, { assets: catalogAssets }); ready(renderer);
  return { store, update: (node: AssetNode) => store.upsert(node), dispose: () => { renderer.dispose(); store.dispose(); } };
}
