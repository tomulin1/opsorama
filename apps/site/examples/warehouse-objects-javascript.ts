import { createSceneRenderer, type SceneRenderer } from '@opsorama/three';
import { makeWarehouseObjectsStore, type WarehouseObjectsSession } from './warehouse-objects-data';
import { exampleAssets, warehousePlugins } from './appearance';

export function mountWarehouseObjectsJavaScript(container: HTMLElement, ready: (renderer: SceneRenderer) => void): WarehouseObjectsSession {
  const store = makeWarehouseObjectsStore();
  const renderer = createSceneRenderer(container, store, { assets: exampleAssets, plugins: warehousePlugins }); ready(renderer);
  return { store, dispose: () => { renderer.dispose(); store.dispose(); } };
}
