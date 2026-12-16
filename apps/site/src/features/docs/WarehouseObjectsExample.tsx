'use client';
import { useExampleGraphics } from './example-graphics';
import { warehousePlugins } from '../../../examples/appearance';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { warehouseObjectsDefinition, updateWarehouseObjects, type WarehouseObjectsOptions, type WarehouseObjectsSession } from '../../../examples/warehouse-objects-data';
import type { SceneRenderer } from '@opsorama/three';
import { useExampleAdapter } from './example-adapter';

export function WarehouseObjectsExample() {
  const [graphics, setGraphicsStore] = useExampleGraphics(warehousePlugins);
  const adapter = useExampleAdapter(), [mounted, setMounted] = useState(true);
  const [options, setOptions] = useState<WarehouseObjectsOptions>({ wrapperStopped: false, midnight: false });
  const [selected, setSelected] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const container = useRef<HTMLDivElement>(null), session = useRef<WarehouseObjectsSession | null>(null), renderer = useRef<SceneRenderer | null>(null);
  const latest = useRef(options); latest.current = options;
  useEffect(() => {
    if (!mounted || !adapter) return;
    let active = true, view: WarehouseObjectsSession | undefined, unsubscribe: (() => void) | undefined;
    setError(null); setSelected(null);
    const ready = (value: SceneRenderer) => { if (active) renderer.current = value; };
    void (async () => {
      const mount = adapter === 'React' ? (await import('../../../examples/warehouse-objects-react')).mountWarehouseObjectsReact : adapter === 'Vue' ? (await import('../../../examples/warehouse-objects-vue')).mountWarehouseObjectsVue : (await import('../../../examples/warehouse-objects-javascript')).mountWarehouseObjectsJavaScript;
      if (!active || !container.current) return;
      view = mount(container.current, ready); session.current = view;
      setGraphicsStore(view.store);
      updateWarehouseObjects(view.store, latest.current);
      unsubscribe = view.store.subscribe(() => setSelected(view?.store.getSnapshot().selection?.nodeId ?? null));
    })().catch(failure => { if (active) setError(failure instanceof Error ? failure.message : String(failure)); });
    return () => { active = false; unsubscribe?.(); setGraphicsStore(null); view?.dispose(); session.current = null; renderer.current = null; };
  }, [setGraphicsStore, adapter, mounted]);
  useEffect(() => { if (session.current) updateWarehouseObjects(session.current.store, options); }, [options]);
  const toggle = (key: keyof WarehouseObjectsOptions, label: string) => <label>{label} <input aria-label={label} type="checkbox" checked={options[key]} onChange={event => setOptions(value => ({ ...value, [key]: event.target.checked }))} /></label>;
  return <section className="datacenter-example" aria-label="Warehouse objects">
    <div className="adapter-example-tabs">{graphics}<button className="adapter-remount" onClick={() => setMounted(value => !value)}>{mounted ? 'Unmount scene' : 'Mount scene'}</button></div>
    <div className="adapter-example-surface" data-adapter={adapter}>{mounted ? <div key={adapter} ref={container} className="datacenter-canvas" /> : <div className="adapter-example-unmounted">Scene unmounted</div>}</div>
    {error && <p role="alert">{error}</p>}
    <div className="datacenter-controls">{toggle('wrapperStopped', 'Wrapper stopped')}{toggle('midnight', 'Midnight palette')}</div>
    <p role="status">Selected: {warehouseObjectsDefinition.nodes.find(node => node.id === selected)?.label ?? 'none'}</p>
    <div className="datacenter-records">{warehouseObjectsDefinition.nodes.filter(node => node.kind === 'asset' && node.selectable).map(node => <div key={node.id}><button disabled={!mounted} aria-pressed={selected === node.id} onClick={() => { session.current?.store.select(node.id, 'keyboard'); renderer.current?.frame(node.id); }}>{node.label}</button>{node.kind === 'asset' && <Link href={`/docs/objects/${node.asset}`}>Model details</Link>}</div>)}</div>
  </section>;
}
