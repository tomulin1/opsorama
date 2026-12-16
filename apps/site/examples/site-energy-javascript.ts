import { createSceneRenderer, type SceneRenderer } from '@opsorama/three';
import { makeSiteEnergyStore, type SiteEnergySession } from './site-energy-data';
import { exampleAssets } from './appearance';

export function mountSiteEnergyJavaScript(container: HTMLElement, ready: (renderer: SceneRenderer) => void): SiteEnergySession {
  const store = makeSiteEnergyStore();
  const renderer = createSceneRenderer(container, store, { assets: exampleAssets }); ready(renderer);
  return { store, dispose: () => { renderer.dispose(); store.dispose(); } };
}
