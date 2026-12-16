'use client';
import { useEffect, useState } from 'react';
import { DashboardProvider, SceneCanvas, useScene, useSceneStore } from '@opsorama/react';
import { makeExampleStore, moveSample } from '../shared';
import type { SceneStore } from '@opsorama/core';
import { exampleAssets, studio } from '../appearance';
function Controls() { const store = useSceneStore(), snapshot = useScene(); return <div className="adapter-example-controls"><button onClick={() => moveSample(store)}>Move order #1001</button><span>Selected: {snapshot.selection?.entityId || 'none'}</span></div>; }
export function ReactExample({ instancing = true, onStore }: { instancing?: boolean; onStore?: (store: SceneStore | null) => void }) {
  const [store] = useState(() => makeExampleStore(studio));
  useEffect(() => { onStore?.(store); return () => onStore?.(null); }, [store, onStore]);
  return <DashboardProvider store={store}><SceneCanvas assets={exampleAssets} instancing={instancing} style={{ height: 360 }} /><Controls /></DashboardProvider>;
}
