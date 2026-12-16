import { createRoot } from 'react-dom/client';
import { DashboardProvider, SceneCanvas } from '@opsorama/react';
import type { SceneRenderer } from '@opsorama/three';
import { createMoveModeSession, type MoveModeSession } from './move-mode-data';
import { exampleAssets, warehousePlugins } from './appearance';

export function mountMoveModeReact(container: HTMLElement, ready: (renderer: SceneRenderer) => void): MoveModeSession {
  const session = createMoveModeSession(), root = createRoot(container);
  const onReady = (renderer: SceneRenderer) => { session.connect(renderer); ready(renderer); };
  root.render(<DashboardProvider store={session.store}><SceneCanvas assets={exampleAssets} plugins={warehousePlugins} style={{ height: 460 }} onReady={onReady} /></DashboardProvider>);
  return { ...session, dispose: () => { queueMicrotask(() => { root.unmount(); session.dispose(); }); } };
}
