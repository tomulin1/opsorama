import { createApp, defineComponent, h, onBeforeUnmount } from 'vue';
import { DashboardProvider, SceneCanvas } from '@opsorama/vue';
import { DataPanel } from '@opsorama/vue/ui';
import { useDataset, useSource } from '@opsorama/vue/data';
import { freshnessOf } from '@opsorama/core/data';
import type { SceneRenderer } from '@opsorama/three';
import { exampleAssets } from './appearance';
import { bindDataSources, createDataSourcesStore, createDockSource, createPalletReplay, dockSummary, palletSummary } from './data-sources-data';

/** Vue: `useSource` disposes each source with the component, `useDataset` returns shallow refs for the panels. */
export function mountDataSourcesVue(container: HTMLElement, failing: () => boolean, ready: (renderer: SceneRenderer) => void) {
  const store = createDataSourcesStore();
  const Scene = defineComponent({
    setup() {
      const docks = useSource(() => createDockSource(failing)), pallets = useSource(createPalletReplay);
      const unbind = bindDataSources(store, docks, pallets); onBeforeUnmount(unbind);
      const dockSnapshot = useDataset(docks), palletSnapshot = useDataset(pallets);
      const list = (lines: string[]) => h('ul', lines.map(line => h('li', { key: line }, line)));
      return () => h(DashboardProvider, { store }, () => [
        h(SceneCanvas, { assets: exampleAssets, style: { height: '380px' }, onReady: ready }),
        h('div', { class: 'data-sources-panels' }, [
          h(DataPanel, { options: { title: 'Docks · polled every 2 s', label: 'Docks', density: 'compact', freshness: freshnessOf(dockSnapshot.value) } }, () => list(dockSummary(dockSnapshot.value.value))),
          h(DataPanel, { options: { title: 'Pallets · recorded event stream', label: 'Pallets', density: 'compact', freshness: freshnessOf(palletSnapshot.value, { labels: { live: 'Replaying a recording' } }) } }, () => list(palletSummary(palletSnapshot.value.value))),
        ]),
      ]);
    },
  });
  const app = createApp(Scene); app.mount(container);
  return { store, dispose: () => { app.unmount(); store.dispose(); } };
}
