import { createApp, h, defineComponent } from 'vue';
import { DashboardProvider, SceneCanvas, useScene } from '@opsorama/vue';
import { makeExampleStore, moveSample } from '../shared';
import type { SceneStore } from '@opsorama/core';
import { exampleAssets, studio } from '../appearance';
export function mountVueExample(container: HTMLElement, instancing = true, onStore?: (store: SceneStore) => void) {
  const store = makeExampleStore(studio);
  onStore?.(store);
  const Controls = defineComponent({ setup() { const snapshot = useScene(); return () => h('div', { class: 'adapter-example-controls' }, [h('button', { onClick: () => moveSample(store) }, 'Move order #1001'), h('span', `Selected: ${snapshot.value.selection?.entityId || 'none'}`)]); } });
  const app = createApp({ render: () => h(DashboardProvider, { store }, { default: () => [h(SceneCanvas, { assets: exampleAssets, instancing, style: { height: '360px' } }), h(Controls)] }) });
  app.mount(container);
  return () => { app.unmount(); store.dispose(); };
}
