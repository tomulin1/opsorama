import { createRoot } from 'react-dom/client';
import { DashboardProvider, SceneCanvas } from '@opsorama/react';
import type { SceneRenderer } from '@opsorama/three';
import { makeWarehouseObjectsStore, type WarehouseObjectsSession } from './warehouse-objects-data';
import { exampleAssets, warehousePlugins } from './appearance';

export function mountWarehouseObjectsReact(container: HTMLElement, ready: (renderer: SceneRenderer) => void): WarehouseObjectsSession {
  const store = makeWarehouseObjectsStore(), root = createRoot(container);
  root.render(<DashboardProvider store={store}><SceneCanvas assets={exampleAssets} plugins={warehousePlugins} style={{ height: 420 }} onReady={ready} /></DashboardProvider>);
  return { store, dispose: () => { queueMicrotask(() => { root.unmount(); store.dispose(); }); } };
}
