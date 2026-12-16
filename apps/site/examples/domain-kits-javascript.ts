import { createSceneRenderer, type SceneRenderer } from '@opsorama/three';
import { makeDomainKitsStore, type DomainKitsSession } from './domain-kits-data';
import { exampleAssets } from './appearance';

export function mountDomainKitsJavaScript(container: HTMLElement, ready: (renderer: SceneRenderer) => void): DomainKitsSession {
  const store = makeDomainKitsStore();
  const renderer = createSceneRenderer(container, store, { assets: exampleAssets }); ready(renderer);
  return { store, dispose: () => { renderer.dispose(); store.dispose(); } };
}
