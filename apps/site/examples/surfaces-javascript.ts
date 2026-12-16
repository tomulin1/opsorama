import { createSceneRenderer, type SceneRenderer } from '@opsorama/three';
import { makeSurfacesStore, type SurfacesSession } from './surfaces-data';
import { exampleAssets } from './appearance';

export function mountSurfacesJavaScript(container: HTMLElement, ready: (renderer: SceneRenderer) => void): SurfacesSession {
  const store = makeSurfacesStore();
  const renderer = createSceneRenderer(container, store, { assets: exampleAssets }); ready(renderer);
  return { store, dispose: () => { renderer.dispose(); store.dispose(); } };
}
