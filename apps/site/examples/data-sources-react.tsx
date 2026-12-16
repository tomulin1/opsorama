import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import type { SceneStore } from '@opsorama/core';
import { DashboardProvider, SceneCanvas } from '@opsorama/react';
import { DataPanel } from '@opsorama/react/ui';
import { useDataset, useSource } from '@opsorama/react/data';
import { freshnessOf } from '@opsorama/core/data';
import type { SceneRenderer } from '@opsorama/three';
import { exampleAssets } from './appearance';
import { bindDataSources, createDataSourcesStore, createDockSource, createPalletReplay, dockSummary, palletSummary } from './data-sources-data';

/** React: `useSource` owns each source for the component, `bindScene` runs in an effect and `useDataset` feeds the panels. */
function DataSourcesScene({ store, failing, ready }: { store: SceneStore; failing: () => boolean; ready: (renderer: SceneRenderer) => void }) {
  const docks = useSource(() => createDockSource(failing)), pallets = useSource(createPalletReplay);
  useEffect(() => bindDataSources(store, docks, pallets), [store, docks, pallets]);
  const dockSnapshot = useDataset(docks), palletSnapshot = useDataset(pallets);
  return <DashboardProvider store={store}>
    <SceneCanvas assets={exampleAssets} style={{ height: 380 }} onReady={ready} />
    <div className="data-sources-panels">
      <DataPanel title="Docks · polled every 2 s" label="Docks" density="compact" freshness={freshnessOf(dockSnapshot)}><ul>{dockSummary(dockSnapshot.value).map(line => <li key={line}>{line}</li>)}</ul></DataPanel>
      <DataPanel title="Pallets · recorded event stream" label="Pallets" density="compact" freshness={freshnessOf(palletSnapshot, { labels: { live: 'Replaying a recording' } })}><ul>{palletSummary(palletSnapshot.value).map(line => <li key={line}>{line}</li>)}</ul></DataPanel>
    </div>
  </DashboardProvider>;
}

export function mountDataSourcesReact(container: HTMLElement, failing: () => boolean, ready: (renderer: SceneRenderer) => void) {
  const store = createDataSourcesStore(), root = createRoot(container);
  root.render(<DataSourcesScene store={store} failing={failing} ready={ready} />);
  return { store, dispose: () => { queueMicrotask(() => { root.unmount(); store.dispose(); }); } };
}
