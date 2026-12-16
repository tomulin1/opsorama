'use client';
import { exampleSelectionNodeId } from '../example-selection';
import { useSnapshotScene } from '../example-data';
import { liveParking } from '../example-live';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AlertTriangle, CalendarClock, Car, Crosshair, Eye, EyeOff, Info, LayoutGrid, Maximize2, Minimize2, Palette, SquareParking, X } from 'lucide-react';
import { DashboardProvider, SceneCanvas, useScene, useSceneStore } from '@opsorama/react';
import { DataPanel } from '@opsorama/react/ui';
import type { SceneStore } from '@opsorama/core';
import type { SceneRenderer } from '@opsorama/three';
import { SiteHeader } from '@/components/toolkit/SiteHeader';
import { HudMetrics, HudNodePreview, HudZoom, MetricSizeControl, useHudMetricSize } from '../example-hud';
import { SCENARIOS, parkingMetrics, parkingNodes, createParkingStore, type ParkingScenario } from './model';
import { BayInspector, EmptyInspector, GateInspector, IssueList, ParkingLibrary, PayStationInspector, ReservationList, SignInspector, ZoneBoard, parkingHudMetrics } from './components';
import '@opsorama/ui/styles.css';
import { exampleAssets } from '../../../examples/appearance';

const SCENARIO_LABELS: Readonly<Record<ParkingScenario, string>> = { morning: 'Morning arrivals', midday: 'Busy midday', evening: 'Evening' };
const SCENARIO_NOTES: Readonly<Record<ParkingScenario, string>> = {
  morning: 'Commuters arriving; one booking is due now and a car waits at the entry.',
  midday: 'Nearly full: a wrong car in booked bay B04, a late booking, an overstay, a car idle at a charger and low receipt paper.',
  evening: 'Emptying out; the west pay station is out of order and an overnight booking has arrived.',
};
const DEFAULT_ZOOM = 1.15;
/** Below this width the floating panels share one area, so opening one closes the other. */
const NARROW_QUERY = '(max-width: 760px)';
type LeftPanel = 'zones' | 'attention' | 'about';
type SidePanel = 'bookings' | 'inspector';
/** Scene nodes that stand for a bay: the bay itself, its car, lock and charger. */
const BAY_KINDS = new Set(['bay', 'car', 'lock', 'charger']);

/** Host-owned HUD over one React scene. Shared panels own presentation; mock data and commands stay in this example. */
function ParkingViewport() {
  const store = useSceneStore(), scene = useScene(), renderer = useRef<SceneRenderer | null>(null);
  const onReady = useCallback((value: SceneRenderer) => { renderer.current = value; }, []);
  const [scenario, setScenario] = useState<ParkingScenario>('midday');
  const [leftPanel, setLeftPanel] = useState<LeftPanel | null>(null), [sidePanel, setSidePanel] = useState<SidePanel | null>(null);
  const [expanded, setExpanded] = useState(false), [panelsVisible, setPanelsVisible] = useState(true);
  const { metricSize, setMetricSize } = useHudMetricSize();
  // The current mock snapshot is a push source; bindScene maps it into the scene and the panels read it.
  const { snapshot, show, freshness } = useSnapshotScene(store, () => SCENARIOS[scenario], parkingNodes, 'Mock feed · no parking system connection', liveParking);
  const selection = exampleSelectionNodeId(scene);
  const [kind, id] = (selection ?? '').split(':') as [string, string | undefined];
  const selectedBay = BAY_KINDS.has(kind) ? snapshot.bays.find(bay => bay.id === id) : undefined;
  const selectedPay = kind === 'pay' ? snapshot.payStations.find(station => station.id === id) : undefined;

  // A selection from the scene or a list opens the inspector; narrow layouts close the left panel that would cover it.
  const openInspector = useCallback(() => {
    setSidePanel('inspector'); setPanelsVisible(true);
    if (window.matchMedia(NARROW_QUERY).matches) setLeftPanel(null);
  }, []);
  useEffect(() => { if (selection) openInspector(); }, [selection, openInspector]);
  useEffect(() => {
    if (!expanded) return;
    const exit = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    document.addEventListener('keydown', exit); return () => document.removeEventListener('keydown', exit);
  }, [expanded]);

  // Re-selecting the current record does not change the selection, so list clicks open the inspector directly.
  const select = (nodeId: string) => { store.select(nodeId, 'keyboard'); openInspector(); };
  const overview = () => { const view = renderer.current; if (view && !view.getDiagnostics().disposed) view.overview(); store.select(null); };
  const changeScenario = (value: ParkingScenario) => { show(SCENARIOS[value]); setScenario(value); };
  const toggleLeft = (panel: LeftPanel) => { setPanelsVisible(true); setLeftPanel(value => value === panel ? null : panel); if (window.matchMedia(NARROW_QUERY).matches) setSidePanel(null); };
  const toggleSide = (panel: SidePanel) => { setPanelsVisible(true); setSidePanel(value => value === panel ? null : panel); if (window.matchMedia(NARROW_QUERY).matches) setLeftPanel(null); };
  const closeLeft = <button type="button" className="hud-icon-button" aria-label="Close information panel" onClick={() => setLeftPanel(null)}><X size={15} /></button>;
  const sideTabs = <div className="hud-side-tabs"><button type="button" aria-pressed={sidePanel === 'bookings'} onClick={() => setSidePanel('bookings')}>Bookings</button><button type="button" aria-pressed={sidePanel === 'inspector'} onClick={() => setSidePanel('inspector')}>Inspector</button><button type="button" className="hud-icon-button" aria-label="Hide side panel" onClick={() => setSidePanel(null)}><X size={15} /></button></div>;
  const inspector = selectedBay ? <BayInspector snapshot={snapshot} bay={selectedBay} /> : selectedPay ? <PayStationInspector station={selectedPay} /> : kind === 'gate' && (id === 'entry' || id === 'exit') ? <GateInspector id={id} gate={snapshot.gates[id]} snapshot={snapshot} /> : kind === 'sign' ? <SignInspector snapshot={snapshot} /> : <EmptyInspector />;
  const metrics = parkingMetrics(snapshot);

  return <section className="pk-viewport hud-viewport" aria-label="Car park" data-expanded={expanded} data-metric-size={metricSize} data-panels-visible={panelsVisible} data-left-panel={leftPanel ?? 'none'} data-side-panel={sidePanel ?? 'none'}>
    {/* The scene stays mounted, so toggling or expanding panels never remounts the canvas. */}
    <div className="hud-scene-surface"><SceneCanvas assets={exampleAssets} className="hud-canvas" wheelZoom onReady={onReady} /></div>

    {panelsVisible && <div className="hud-top">
      <DataPanel className="hud-navigation" label="Car park navigation" density="compact" slots={{ header: <div className="hud-navigation-heading"><span className="hud-symbol dp-tone" data-tone="info"><SquareParking size={24} /></span><div className="hud-navigation-title"><span className="hud-eyebrow">DOMAIN 30 / CAR PARK</span><h1>Occupancy &amp; bookings</h1></div><button type="button" className="hud-icon-button" aria-label={expanded ? 'Exit expanded view' : 'Expand viewport'} onClick={() => setExpanded(value => !value)}>{expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button></div> }}>
        <div className="hud-navigation-control"><label htmlFor="pk-snapshot">Mock snapshot</label><select id="pk-snapshot" aria-label="Mock snapshot" value={scenario} onChange={event => changeScenario(event.target.value as ParkingScenario)}>{(Object.keys(SCENARIO_LABELS) as ParkingScenario[]).map(value => <option key={value} value={value}>{SCENARIO_LABELS[value]}</option>)}</select><span className="hud-clock"><strong>{snapshot.time}</strong> {metrics.free} free</span></div>
        <p className="hud-navigation-note" role="status">{SCENARIO_NOTES[scenario]} Mock data · no parking or booking system connection.</p>
      </DataPanel>
      <HudMetrics label="Car park metrics" size={metricSize} metrics={parkingHudMetrics(snapshot, {
        occupancy: { label: 'Open zone occupancy', onActivate: () => toggleLeft('zones'), pressed: leftPanel === 'zones' },
        free: { label: 'Open free bays by zone', onActivate: () => toggleLeft('zones'), pressed: leftPanel === 'zones' },
        bookings: { label: 'Open bookings', onActivate: () => toggleSide('bookings'), pressed: sidePanel === 'bookings' },
        alerts: { label: 'Open items that need attention', onActivate: () => toggleLeft('attention'), pressed: leftPanel === 'attention' },
      })} />
    </div>}

    {panelsVisible && sidePanel === 'bookings' && <DataPanel className="hud-side-panel" label="Bookings" density="compact" slots={{ header: sideTabs }} freshness={freshness}>
      <ReservationList snapshot={snapshot} selectedBay={selectedBay?.id} onSelect={bayId => select(`bay:${bayId}`)} />
    </DataPanel>}
    {panelsVisible && sidePanel === 'inspector' && <DataPanel className="hud-side-panel pk-inspector-panel" label="Car park inspector" density="compact" slots={{ header: sideTabs }}><HudNodePreview nodeId={selectedBay ? `bay:${selectedBay.id}` : selection} />{inspector}</DataPanel>}

    {panelsVisible && leftPanel === 'zones' && <DataPanel className="hud-floating-panel pk-zones-panel" title="Zones" label="Zone occupancy" description={`${metrics.occupied} of ${metrics.open} open bays occupied · ${metrics.held} held for bookings`} density="compact" slots={{ icon: <LayoutGrid size={16} />, actions: closeLeft }}>
      <ZoneBoard snapshot={snapshot} selectedId={selectedBay?.id} onSelect={bayId => select(`bay:${bayId}`)} />
    </DataPanel>}
    {panelsVisible && leftPanel === 'attention' && <DataPanel className="hud-floating-panel pk-attention-panel" title="Needs attention" label="Items that need attention" density="compact" slots={{ icon: <AlertTriangle size={16} />, actions: closeLeft }}>
      <IssueList snapshot={snapshot} onSelect={select} />
    </DataPanel>}
    {panelsVisible && leftPanel === 'about' && <DataPanel className="hud-floating-panel pk-about" title="Car park" label="Car park information" density="compact" slots={{ icon: <Info size={16} />, actions: closeLeft }}>
      <p className="hud-concept-note">A 42-bay surface car park in five zones: short stay with two accessible bays, bookable bays with fold-down locks, long stay, eight EV charging bays under solar carports and four DC rapid chargers by the entrance lane. Bay lamps show occupancy, bay locks show bookings that hold a bay, and the guidance sign counts free bays. All data is mock data.</p>
      <ParkingLibrary />
    </DataPanel>}

    <div className="hud-viewport-controls">
      <HudZoom rendererRef={renderer} defaultZoom={DEFAULT_ZOOM} />
      <DataPanel className="hud-viewport-toolbar" label="Viewport controls" density="compact">
        <div className="hud-toolbar-group"><button type="button" aria-pressed={leftPanel === 'zones' && panelsVisible} onClick={() => toggleLeft('zones')}><LayoutGrid size={14} />Zones</button><button type="button" aria-pressed={leftPanel === 'attention' && panelsVisible} onClick={() => toggleLeft('attention')}><AlertTriangle size={14} />Attention</button><button type="button" aria-pressed={leftPanel === 'about' && panelsVisible} onClick={() => toggleLeft('about')}><Info size={14} />Info</button><button type="button" aria-pressed={sidePanel === 'bookings' && panelsVisible} onClick={() => toggleSide('bookings')}><CalendarClock size={14} />Bookings</button></div>
        <MetricSizeControl size={metricSize} onChange={setMetricSize} />
        <div className="hud-toolbar-group hud-scene-controls"><button type="button" onClick={overview}><Crosshair size={14} />Overview</button><button type="button" onClick={() => store.configure({ theme: scene.settings.theme === 'light' ? 'midnight' : 'light' })}><Palette size={14} />Change theme</button></div>
        <label className="hud-motion"><Activity size={13} /><span>Motion</span><input aria-label="Car park motion" type="checkbox" checked={scene.settings.motion} onChange={event => store.configure({ motion: event.target.checked })} /></label>
        <div className="hud-toolbar-group hud-display-controls"><button type="button" aria-label={panelsVisible ? 'Hide information panels' : 'Show information panels'} onClick={() => setPanelsVisible(value => !value)}>{panelsVisible ? <EyeOff size={15} /> : <Eye size={15} />}</button>{!panelsVisible && <button type="button" aria-label={expanded ? 'Exit expanded view' : 'Expand viewport'} onClick={() => setExpanded(value => !value)}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>}<span><Car size={12} aria-hidden="true" /> Drag to pan · select a bay, car, charger or pay station</span></div>
      </DataPanel>
    </div>
  </section>;
}

export function ParkingDashboard() {
  const [store, setStore] = useState<SceneStore | null>(null);
  useEffect(() => { const session = createParkingStore(); setStore(session); return () => session.dispose(); }, []);
  return <main className="hud-page parking-page"><SiteHeader />{store ? <DashboardProvider store={store}><ParkingViewport /></DashboardProvider> : <p className="pk-preparing">Preparing car park dashboard…</p>}</main>;
}
