'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DashboardProvider, SceneCanvas } from '@opsorama/react';
import type { SceneStore } from '@opsorama/core';
import type { SceneRenderer } from '@opsorama/three';
import { SiteHeader } from '@/components/toolkit/SiteHeader';
import { freshnessOf, pushSource } from '@opsorama/core/data';
import { useDataset, useSource } from '@opsorama/react/data';
import { applyDatacenterState, datacenterRecords, datacenterRoomForNode, datacenterSnapshot, makeDatacenterStore, setDatacenterRoom, updateDatacenter, type DatacenterFacilityState, type DatacenterMode } from '../../../examples/datacenter-data';
import { createDatacenterLive } from '../../../examples/datacenter-live';
import { DatacenterViewport } from './DatacenterViewport';
import { airflowPlugin } from './airflow';
import { datacenterPlugins } from '../../../examples/datacenter-facility';
import { exampleAssets } from '../../../examples/appearance';
import { HudNodePreview } from '../example-hud';

const DEFAULT_ZOOM = 1.05;
/** Real seconds between publishes of the live feed, so the panels change about once a second. */
const LIVE_PUBLISH_SECONDS = 1;

/**
 * Host state for the datacenter domain example: one native React scene, fixture controls and selection. The facility comes
 * from one push source: the live simulated monitoring feed (the default), advanced by the renderer's frames, or a fixed
 * incident or recovered snapshot. Its value updates the racks' states and alert pins and the panels.
 */
export function DatacenterDashboard() {
  const [airflow, setAirflow] = useState(false), showFlow = useRef(false);
  const [plugins] = useState(() => [...datacenterPlugins, airflowPlugin(() => showFlow.current)]);
  useEffect(() => { showFlow.current = airflow; }, [airflow]);
  const [store, setStore] = useState<SceneStore | null>(null);
  const [ports, setPorts] = useState(12), [modules, setModules] = useState(4), [motion, setMotion] = useState(true);
  const [selected, setSelected] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<DatacenterMode>('live'), [ready, setReady] = useState<SceneRenderer | null>(null);
  const live = useRef(createDatacenterLive());
  const facility = useSource(() => pushSource<DatacenterFacilityState>({ initial: live.current.snapshot() }));
  const current = useDataset(facility), state = current.value!;
  const freshness = freshnessOf(current, { labels: { live: mode === 'live' ? undefined : mode === 'incident' ? 'Incident snapshot · no live monitoring' : 'Recovered snapshot · no live monitoring' } });
  const [room, setRoom] = useState('overview'), [rackPage, setRackPage] = useState(0);
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
  const session = useRef<SceneStore | null>(null), renderer = useRef<SceneRenderer | null>(null);
  const latest = useRef({ ports, modules, motion, room, zoom }); latest.current = { ports, modules, motion, room, zoom };
  const changeZoom = (value: number) => {
    const next = Math.max(.65, Math.min(5, Math.round(value * 100) / 100));
    latest.current.zoom = next; setZoom(next); session.current?.configure({ zoom: next });
  };
  const focusRoom = useCallback((next: string) => {
    latest.current.room = next; latest.current.zoom = DEFAULT_ZOOM; setZoom(DEFAULT_ZOOM); setRoom(next); setRackPage(0);
    if (session.current) { session.current.configure({ zoom: DEFAULT_ZOOM }); setDatacenterRoom(session.current, next); }
    if (next === 'overview') renderer.current?.overview(); else renderer.current?.frame(next, { fit: true });
  }, []);
  const onReady = useCallback((value: SceneRenderer) => {
    renderer.current = value; setReady(value);
    queueMicrotask(() => {
      const view = session.current; if (!view || renderer.current !== value) return;
      // Fit at the baseline before restoring the host's zoom after a remount.
      const zoom = latest.current.zoom; view.configure({ zoom: DEFAULT_ZOOM });
      if (latest.current.room !== 'overview') value.frame(latest.current.room, { fit: true });
      view.configure({ zoom });
    });
  }, []);
  const onError = useCallback((failure: Error) => setError(failure.message), []);
  // The store starts from the host's current controls, scenario and room.
  useEffect(() => {
    let previousId: string | null = null;
    const view = makeDatacenterStore(), config = latest.current;
    updateDatacenter(view, config.ports, config.modules, config.motion); applyDatacenterState(view, facility.getSnapshot().value!); setDatacenterRoom(view, config.room);
    session.current = view; setStore(view); setError(null); setSelected(null);
    const unsubscribe = view.subscribe(() => {
      // Wheel zoom writes the store directly.
      const wheelZoom = view.getSnapshot().settings.zoom;
      if (wheelZoom !== latest.current.zoom) { latest.current.zoom = wheelZoom; setZoom(wheelZoom); }
      const id = view.getSnapshot().selection?.nodeId ?? null;
      if (id !== previousId) { previousId = id; setSelected(id); }
    });
    // The canvas leaves the tree in the same commit, so its renderer is disposed before this store.
    // Every new facility value updates the racks and alert pins; the controls and room focus keep their parts of the nodes.
    const unfollow = facility.subscribe(() => { if (!view.getSnapshot()) return; applyDatacenterState(view, facility.getSnapshot().value!); });
    return () => { unfollow(); unsubscribe(); session.current = null; renderer.current = null; setReady(null); setStore(null); view.dispose(); };
  }, [facility]);
  useEffect(() => { if (session.current) updateDatacenter(session.current, ports, modules, motion); }, [ports, modules, motion]);
  // A snapshot publishes once; the live feed advances with the renderer's frames (so it follows pause and stops in hidden
  // tabs) and publishes about once a second when something changed.
  useEffect(() => {
    if (mode !== 'live') { facility.publish(datacenterSnapshot(mode)); return; }
    facility.publish(live.current.snapshot());
    if (!ready) return;
    let seen = live.current.revision, publishedAt = 0;
    return ready.onFrame(frame => {
      live.current.advance(frame.delta);
      const now = performance.now() / 1000;
      if (live.current.revision !== seen && now - publishedAt >= LIVE_PUBLISH_SECONDS) { seen = live.current.revision; publishedAt = now; facility.publish(live.current.snapshot(), { sourceTime: Date.now() }); }
    });
  }, [mode, ready, facility]);
  const resetView = () => { focusRoom('overview'); session.current?.select(null); };
  const focusAisle = () => {
    const hall = room.startsWith('hall-') ? room : 'hall-01';
    focusRoom(hall);
    // Fit the near aisle after the room switches to detailed equipment. Keep any selected record.
    void renderer.current?.frame(`${hall}-containment-1`, { fit: true });
  };
  // Picking in the scene only selects, as in the other examples; a list has no scene context, so it also goes to the room.
  const select = (id: string) => {
    const targetRoom = datacenterRoomForNode(id); if (targetRoom && targetRoom !== room) focusRoom(targetRoom);
    const target = datacenterRecords.find(record => record.id === id);
    if (target) setRackPage(Math.floor(datacenterRecords.filter(record => record.roomId === target.roomId).findIndex(record => record.id === id) / 8));
    session.current?.select(id, 'keyboard'); renderer.current?.frame(id);
  };
  // An alert marker has no geometry; the inspector shows a copy of the equipment it is attached to.
  const previewId = state.incidents.find(incident => `alert-${incident.id}` === selected)?.nodeId ?? (selected?.startsWith('alert-') ? null : selected);
  const preview = store ? <DashboardProvider store={store}><HudNodePreview nodeId={previewId} /></DashboardProvider> : null;
  const scene = store ? <DashboardProvider store={store}><SceneCanvas assets={exampleAssets} className="datacenter-canvas" plugins={plugins} wheelZoom onReady={onReady} onError={onError} /></DashboardProvider> : null;
  return <main className="hud-page datacenter-page"><SiteHeader /><DatacenterViewport
    store={store} scene={scene} preview={preview} ports={ports} modules={modules} motion={motion} zoom={zoom}
    airflow={airflow} onAirflowChange={setAirflow} onFocusAisle={focusAisle}
    facility={state} freshness={freshness} room={room} rackPage={rackPage} selected={selected} error={error} rendererRef={renderer}
    onPortsChange={setPorts} onModulesChange={setModules} onMotionChange={setMotion}
    onZoomChange={changeZoom} onZoomReset={() => changeZoom(DEFAULT_ZOOM)}
    onModeChange={setMode} onFocusRoom={focusRoom} onResetView={resetView} onRackPageChange={setRackPage} onSelect={select}
  /></main>;
}
