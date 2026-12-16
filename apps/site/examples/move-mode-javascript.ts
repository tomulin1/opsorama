import { createSceneRenderer, type SceneRenderer } from '@opsorama/three';
import { createMoveModeSession, type MoveModeSession } from './move-mode-data';
import { exampleAssets, warehousePlugins } from './appearance';

export function mountMoveModeJavaScript(container: HTMLElement, ready: (renderer: SceneRenderer) => void): MoveModeSession {
  const session = createMoveModeSession(), renderer = createSceneRenderer(container, session.store, { assets: exampleAssets, plugins: warehousePlugins });
  session.connect(renderer); ready(renderer);
  return { ...session, dispose: () => { session.dispose(); renderer.dispose(); } };
}
