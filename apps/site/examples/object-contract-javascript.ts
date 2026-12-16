import { createSceneStore, type SceneNode } from '@opsorama/core';
import { createSceneRenderer, type SceneRenderer } from '@opsorama/three';
import { exampleAssets, roomPlugins, studio } from './appearance';

export function mountContractJavaScript(container: HTMLElement, nodes: readonly SceneNode[], ready: (renderer: SceneRenderer) => void) {
  const store = createSceneStore({ schemaVersion: 1, nodes }, { ...studio, zoom: 2.6 }), renderer = createSceneRenderer(container, store, { assets: exampleAssets, plugins: roomPlugins }); ready(renderer);
  // replace() commits every node at once; unchanged nodes keep their model and position.
  return { update: (next: readonly SceneNode[]) => store.replace(next), store, dispose: () => { renderer.dispose(); store.dispose(); } };
}
