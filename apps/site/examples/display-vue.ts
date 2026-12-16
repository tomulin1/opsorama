import { createApp, h, shallowRef } from 'vue';
import { createSceneStore, type AssetNode } from '@opsorama/core';
import { DashboardProvider, Asset, SceneCanvas } from '@opsorama/vue';
import { catalogAssets } from '@opsorama/objects';
import { studio } from './appearance';

export function mountDisplayVue(container: HTMLElement, initial: AssetNode) {
  const store = createSceneStore(undefined, { ...studio, shadows: false }), node = shallowRef(initial);
  const app = createApp({ render: () => h(DashboardProvider, { store }, { default: () => h(SceneCanvas, { assets: catalogAssets, style: { height: '380px' } }, { default: () => h(Asset, { ...node.value, position: node.value.position && [...node.value.position], rotation: node.value.rotation && [...node.value.rotation], scale: node.value.scale && [...node.value.scale] }) }) }) });
  app.mount(container);
  return { store, update: (value: AssetNode) => { node.value = value; }, configure: store.configure, dispose: () => { app.unmount(); store.dispose(); } };
}
