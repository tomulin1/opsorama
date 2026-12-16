'use client';
import Link from 'next/link';
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Activity, AlertTriangle, ArrowUpRight, Building2, Eye, EyeOff, Info, List, Maximize2, Minimize2, Settings2, X } from 'lucide-react';
import { DataPanel, FieldList, StatusBadge, ZoomControl } from '@opsorama/react/ui';
import { useRendererFps } from '@opsorama/react';
import { datacenterPlugins } from '../../../examples/datacenter-facility';
import { HudGraphics } from '../hud-graphics';
import type { SceneStore } from '@opsorama/core';
import type { SceneRenderer } from '@opsorama/three';
import type { PanelFreshness } from '@opsorama/core/data';
import { datacenterDefinition, datacenterInletLimit, datacenterRecords, datacenterRooms, rackState, type DatacenterFacilityState, type DatacenterMode } from '../../../examples/datacenter-data';
import { HudMetrics, HudObjectThumbnail, MetricSizeControl, useHudMetricSize } from '../example-hud';
import { datacenterHudMetrics, datacenterPeakRack } from './metrics';
import { DatacenterSidePanel, rackHealth, type DatacenterSidePanelId } from './side-panel';
import '@opsorama/ui/styles.css';

export interface DatacenterViewportProps {
  airflow: boolean;
  onAirflowChange(value: boolean): void;
  onFocusAisle(): void;
  store: SceneStore | null;
  /** The scene canvas, or null while it is preparing. Its identity stays stable for the life of the page. */
  scene: ReactNode;
  /** Live 3D copy of the inspected equipment, or null while the scene is preparing. */
  preview: ReactNode;
  ports: number; modules: number; motion: boolean; zoom: number;
  /** The facility as the panels show it, from the live feed or a snapshot, and how fresh it is. */
  facility: DatacenterFacilityState; freshness: PanelFreshness; room: string; rackPage: number; selected: string | null; error: string | null;
  rendererRef: RefObject<SceneRenderer | null>;
  onPortsChange(value: number): void; onModulesChange(value: number): void; onMotionChange(value: boolean): void;
  onZoomChange(value: number): void; onZoomReset(): void;
  onModeChange(value: DatacenterMode): void; onFocusRoom(id: string): void; onResetView(): void; onRackPageChange(page: number): void; onSelect(id: string): void;
}


/** Owns the FPS sample so its once-per-second update re-renders only the zoom bar, not the whole HUD. */
function DatacenterZoom({ store, zoom, error, rendererRef, onZoomChange, onZoomReset }: DatacenterViewportProps) {
  // Shared sampler: reads completed renderer frames, no second animation loop.
  const fps = useRendererFps(rendererRef, !error);
  return <ZoomControl className="hud-zoom" value={zoom} onChange={onZoomChange} step={.2} reset onReset={onZoomReset} disabled={!!error} caption="Zoom" fps={fps} labels={{ group: 'Camera zoom' }}>
    {store && <HudGraphics store={store} plugins={datacenterPlugins} />}
  </ZoomControl>;
}

/** Host-owned HUD composition over one scene. Shared panels own presentation; fixture data and commands stay here. */
export function DatacenterViewport(props: DatacenterViewportProps) {
  const { scene, ports, modules, motion, facility, room, rackPage, selected } = props;
  const [leftPanel, setLeftPanel] = useState<'racks' | 'controls' | 'about' | null>(null);
  const [sidePanel, setSidePanel] = useState<DatacenterSidePanelId | null>(null);
  const [expanded, setExpanded] = useState(false), [panelsVisible, setPanelsVisible] = useState(true);
  const { metricSize, setMetricSize } = useHudMetricSize();
  useEffect(() => { if (selected) { setSidePanel('inspector'); setPanelsVisible(true); setLeftPanel(null); } }, [selected]);
  // Escape leaves expanded view wherever focus is, including after a click on the canvas.
  useEffect(() => {
    if (!expanded) return;
    const exit = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    document.addEventListener('keydown', exit); return () => document.removeEventListener('keydown', exit);
  }, [expanded]);
  const onSelect = (id: string) => { setLeftPanel(null); setSidePanel('inspector'); setPanelsVisible(true); props.onSelect(id); };
  const roomDetails = datacenterRooms.find(value => value.id === room);
  const tableRecords = roomDetails?.kind === 'hall' ? datacenterRecords.filter(record => record.roomId === room) : datacenterRecords;
  const pageRecords = tableRecords.slice(rackPage * 8, rackPage * 8 + 8);
  const { rack: peakRack } = datacenterPeakRack(facility);
  const peakInspected = sidePanel === 'inspector' && selected === peakRack.id;
  const metrics = datacenterHudMetrics(facility, {
    cpu: { label: 'Open rack overview for CPU', onActivate: () => toggleLeft('racks'), pressed: leftPanel === 'racks' },
    load: { label: 'Open rack overview for power', onActivate: () => toggleLeft('racks'), pressed: leftPanel === 'racks' },
    inlet: { label: 'Inspect the rack with the peak inlet', onActivate: () => { if (peakInspected) setSidePanel(null); else onSelect(peakRack.id); }, pressed: peakInspected },
    alerts: { label: 'Open alert queue', onActivate: () => toggleAlerts(), pressed: sidePanel === 'alerts' },
  });
  const toggleLeft = (panel: NonNullable<typeof leftPanel>) => { setPanelsVisible(true); setLeftPanel(value => value === panel ? null : panel); };
  const toggleAlerts = () => { setPanelsVisible(true); setLeftPanel(null); setSidePanel(value => value === 'alerts' ? null : 'alerts'); };
  const closeLeft = <button type="button" className="hud-icon-button" aria-label="Close information panel" onClick={() => setLeftPanel(null)}><X size={15} /></button>;

  return <section className="datacenter-example dc-viewport hud-viewport" aria-label="Datacenter operations" data-expanded={expanded} data-panels-visible={panelsVisible} data-left-panel={leftPanel ?? 'none'} data-metric-size={metricSize}>
    {/* The scene stays mounted, so toggling or expanding panels never remounts the canvas. */}
    <div className="hud-scene-surface">{scene}</div>

    {panelsVisible && <div className="hud-top">
      <DataPanel className="hud-navigation" label="Facility navigation" density="compact" slots={{ header: <div className="hud-navigation-heading"><span className="hud-symbol dp-tone" data-tone="info"><Building2 size={24} /></span><div className="hud-navigation-title"><span className="hud-eyebrow">DOMAIN 12 / DATACENTER</span><h1>Datacenter operations</h1></div><button type="button" className="hud-icon-button" aria-label={expanded ? 'Exit expanded view' : 'Expand viewport'} onClick={() => setExpanded(value => !value)}>{expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button></div> }}>
        <div className="hud-navigation-control"><label htmlFor="dc-room">Explore</label><select id="dc-room" aria-label="Focus room" value={room} onChange={event => props.onFocusRoom(event.target.value)}><option value="overview">Whole facility</option><optgroup label="IT halls">{datacenterRooms.filter(room => room.kind === 'hall').map(room => <option key={room.id} value={room.id}>{room.name} · 32 racks</option>)}</optgroup><optgroup label="Support rooms">{datacenterRooms.filter(room => room.kind !== 'hall').map(room => <option key={room.id} value={room.id}>{room.name}</option>)}</optgroup><option value="plant-yard">Outdoor plant yard</option></select><button type="button" onClick={props.onResetView}>Reset view</button></div>
        <p className="hud-navigation-note">{roomDetails ? `${roomDetails.size[0]} × ${roomDetails.size[1]} m · ${roomDetails.purpose}` : room === 'plant-yard' ? 'Outdoor standby generation and cooling' : 'Four IT halls · 14 rooms · mock operational data'}</p>
      </DataPanel>
      <HudMetrics label="Facility metrics" size={metricSize} metrics={metrics} />
    </div>}

    {panelsVisible && sidePanel && <DatacenterSidePanel facility={facility} freshness={props.freshness} panel={sidePanel} selected={selected} preview={props.preview} onPanel={setSidePanel} onSelect={onSelect} onModeChange={props.onModeChange} />}

    {panelsVisible && leftPanel === 'racks' && <DataPanel className="hud-floating-panel dc-racks" title="Rack overview" label="Rack readings" description={`${tableRecords.length} fixture records · ${roomDetails?.kind === 'hall' ? roomDetails.name : 'all halls'}`} density="compact" slots={{ icon: <List size={16} />, actions: closeLeft, footer: <div className="dc-pagination"><button type="button" disabled={rackPage === 0} onClick={() => props.onRackPageChange(rackPage - 1)}>Previous racks</button><span>{rackPage * 8 + 1}–{Math.min((rackPage + 1) * 8, tableRecords.length)} of {tableRecords.length}</span><button type="button" disabled={(rackPage + 1) * 8 >= tableRecords.length} onClick={() => props.onRackPageChange(rackPage + 1)}>Next racks</button></div> }}>
      <div className="dc-table-scroll"><table><thead><tr><th>Rack / workload</th><th>Health</th><th>Inlet</th><th>Power</th><th>CPU</th></tr></thead><tbody>{pageRecords.map(record => { const value = facility.records.find(reading => reading.id === record.id) ?? record, health = rackHealth(rackState(facility, record.id)); return <tr key={record.id} data-selected={selected === record.id}><td><div className="dc-rack-cell"><HudObjectThumbnail model="rack-server" /><div><button type="button" aria-pressed={selected === record.id} onClick={() => onSelect(record.id)}>{record.name}</button><small>{datacenterRooms.find(room => room.id === record.roomId)?.name} · {record.role}</small></div></div></td><td><StatusBadge label={health.label} tone={health.tone} /></td><td><span className="hud-reading dp-tone" data-tone={value.inlet > datacenterInletLimit ? 'critical' : 'neutral'}>{value.inlet.toFixed(1)} °C</span></td><td>{value.power.toFixed(1)} kW</td><td><span className="dc-cpu"><span className="dc-cpu-bar" aria-hidden="true"><span style={{ width: `${value.load}%` }} /></span>{value.load}%</span></td></tr>; })}</tbody></table></div>
    </DataPanel>}

    {panelsVisible && leftPanel === 'controls' && <DataPanel className="hud-floating-panel dc-controls-panel" title="Equipment controls" label="Equipment controls" density="compact" slots={{ icon: <Settings2 size={16} />, actions: closeLeft, footer: 'Counts represent connected plugs and installed modules.' }}>
      <div className="datacenter-controls"><label>Switch A ports <input aria-label="Connected ports" type="range" min={0} max={24} value={ports} onChange={event => props.onPortsChange(Number(event.target.value))} /><output>{ports} / 24</output></label><label>UPS A modules <input aria-label="Battery modules" type="range" min={0} max={6} value={modules} onChange={event => props.onModulesChange(Number(event.target.value))} /><output>{modules} / 6</output></label></div>
      <div className="datacenter-records" aria-label="Individual equipment">{datacenterDefinition.nodes.filter(node => ['server-a', 'server-b', 'switch', 'cooling', 'ups', 'ups-b', 'generator-1', 'chiller-1', 'electrical-a-gear-0', 'battery-room-a-bank-0'].includes(node.id)).map(node => <button type="button" key={node.id} aria-pressed={selected === node.id} onClick={() => onSelect(node.id)}>{node.label}</button>)}</div>
    </DataPanel>}

    {panelsVisible && leftPanel === 'about' && <DataPanel className="hud-floating-panel dc-about" title="Facility information" label="Facility information" density="compact" slots={{ icon: <Info size={16} />, actions: closeLeft, footer: <div className="dc-document-links"><Link href="/docs/data-panels">Panel components <ArrowUpRight size={12} /></Link><Link href="/docs/objects/generator-set">Facility assets <ArrowUpRight size={12} /></Link></div> }}>
      <FieldList fields={[{ id: 'site', label: 'Site', value: '106 × 90 m' }, { id: 'building', label: 'Building', value: '68 × 48 m · 3,264 m² gross' }, { id: 'halls', label: 'IT hall footprints', value: '4 × 360 m² · 128 rack records' }, { id: 'support', label: 'Support spaces', value: '10 rooms + outdoor plant' }]} />
      <p className="hud-concept-note">Original research-informed concept with mock readings and alerts. Dimensions, clearance and plant capacity are illustrative; no Tier or code certification is claimed. Fan motion and activity LEDs are decorative.</p>
      <div className="dc-legend" aria-label="Scene legend"><StatusBadge label="Cold intake aisle" tone="info" /><StatusBadge label="Warm exhaust / service" tone="warning" /><StatusBadge label="Critical" tone="critical" /></div>
    </DataPanel>}

    <div className="hud-viewport-controls">
    {props.airflow && <div className="dc-flow-legend" role="status">
      <strong>Airflow · schematic</strong>
      <span>Cold supply</span><span>Warm return</span>
    </div>}
    <DatacenterZoom {...props} />
    <DataPanel className="hud-viewport-toolbar" label="Viewport controls" density="compact">
      <div className="hud-toolbar-group"><button type="button" aria-pressed={leftPanel === 'racks' && panelsVisible} onClick={() => toggleLeft('racks')}><List size={14} />Racks</button><button type="button" aria-pressed={leftPanel === 'controls' && panelsVisible} onClick={() => toggleLeft('controls')}><Settings2 size={14} />Controls</button><button type="button" aria-pressed={leftPanel === 'about' && panelsVisible} onClick={() => toggleLeft('about')}><Info size={14} />Info</button><button type="button" aria-pressed={sidePanel === 'alerts' && panelsVisible} onClick={toggleAlerts}><AlertTriangle size={14} />Alerts</button></div>
      <MetricSizeControl size={metricSize} onChange={setMetricSize} />
      <div className="hud-toolbar-group">
        <button type="button" disabled={!props.store} onClick={props.onFocusAisle}>Cold aisle</button>
        <label className="hud-motion"><input type="checkbox" checked={props.airflow} onChange={event => props.onAirflowChange(event.target.checked)} />Airflow</label>
      </div>
      <label className="hud-motion"><Activity size={13} /><span>Motion</span><input aria-label="Equipment motion" type="checkbox" checked={motion} onChange={event => props.onMotionChange(event.target.checked)} /></label>
      <div className="hud-toolbar-group hud-display-controls"><button type="button" aria-label={panelsVisible ? 'Hide information panels' : 'Show information panels'} onClick={() => setPanelsVisible(value => !value)}>{panelsVisible ? <EyeOff size={15} /> : <Eye size={15} />}</button>{!panelsVisible && <button type="button" aria-label={expanded ? 'Exit expanded view' : 'Expand viewport'} onClick={() => setExpanded(value => !value)}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>}<span>Drag to pan · select equipment</span></div>
    </DataPanel>
    </div>
  </section>;
}
