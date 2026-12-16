'use client';
import { useExampleGraphics } from './example-graphics';
import { useEffect, useRef, useState } from 'react';
import type { SceneStore } from '@opsorama/core';
import type { SceneRenderer } from '@opsorama/three';
import '@opsorama/ui/styles.css';
import { useExampleAdapter } from './example-adapter';


/**
 * The data-sources example: one yard scene fed by a polled mock API and a recorded event stream, mounted through native
 * React, Vue or plain JavaScript. The outage switch makes the mock API fail, so the docks panel goes stale, then offline,
 * while the trucks stay where they were.
 */
export function DataSourcesExample() {
  const [graphics, setGraphicsStore] = useExampleGraphics();
  const adapter = useExampleAdapter(), [mounted, setMounted] = useState(true), [outage, setOutage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const container = useRef<HTMLDivElement>(null), failing = useRef(outage); failing.current = outage;
  useEffect(() => {
    if (!mounted || !adapter) return;
    let active = true, view: { store: SceneStore; dispose(): void } | null = null;
    setError(null);
    const ready = (renderer: SceneRenderer) => { if (active) renderer.overview(); };
    void (async () => {
      const mount = adapter === 'React' ? (await import('../../../examples/data-sources-react')).mountDataSourcesReact : adapter === 'Vue' ? (await import('../../../examples/data-sources-vue')).mountDataSourcesVue : (await import('../../../examples/data-sources-javascript')).mountDataSourcesJavaScript;
      if (!active || !container.current) return;
      view = mount(container.current, () => failing.current, ready);
      setGraphicsStore(view.store);
    })().catch(failure => { if (active) setError(failure instanceof Error ? failure.message : String(failure)); });
    return () => { active = false; setGraphicsStore(null); view?.dispose(); };
  }, [setGraphicsStore, adapter, mounted]);
  return <section className="adapter-example data-sources-example" aria-label="Data sources">
    <div className="adapter-example-tabs">{graphics}<button className="adapter-remount" onClick={() => setMounted(value => !value)}>{mounted ? 'Unmount scene' : 'Mount scene'}</button></div>
    <div className="adapter-example-surface">{mounted ? <div key={adapter} ref={container} className="data-sources-surface" /> : <div className="adapter-example-unmounted">Scene unmounted · sources stopped</div>}</div>
    <div className="data-sources-controls"><label><input type="checkbox" aria-label="Simulate a dock API outage" checked={outage} onChange={event => setOutage(event.target.checked)} /> Simulate a dock API outage</label></div>
    <p className="data-sources-note">Trucks come from <code>pollingSource</code> over a mock yard API; pallets from <code>replaySource</code> playing a recorded event stream through <code>keyedCollection</code> rules (domain events folded by <code>reduce</code>, a recorded outage included). <code>bindScene</code> maps both into the scene and <code>freshnessOf</code> feeds the panels. Unmounting stops both sources after one second.</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
