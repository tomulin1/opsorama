'use client';
import Link from 'next/link';
import { AlertTriangle, BatteryCharging, CalendarCheck, CalendarClock, Car, CircleParking, CreditCard, Lock, LockOpen, SquareParking, Wrench } from 'lucide-react';
import { StatusBadge, type MetricAction } from '@opsorama/react/ui';
import { HUD_STATE_TONE, HudObjectLabel, type HudMetric } from '../example-hud';
import type { HudThumbnailModel } from '../hud-thumbnails';
import {
  BAY_STATUS, PAY_STATUS, RESERVATION_STATUS, ZONES, activeReservation, bayIssue, bayState, bayStatus, parkingMetrics, payState, reservationFor, zoneCounts,
  type BayRecord, type BayStatus, type GateRecord, type ParkingSnapshot, type PayStationRecord, type Reservation, type ReservationStatus, type ZoneId,
} from './model';

const ENTITLEMENT = { ticket: 'Ticket', reservation: 'Booking', season: 'Season ticket', 'blue-badge': 'Blue badge' } as const;
const CHANNEL = { app: 'App', web: 'Website', fleet: 'Fleet account' } as const;
const KIND = { standard: 'Standard bay', accessible: 'Accessible bay', ev: 'EV charging bay', reserved: 'Bookable bay' } as const;
const BAY_TONE: Readonly<Record<BayStatus, 'success' | 'info' | 'neutral' | 'warning'>> = { free: 'success', occupied: 'info', held: 'neutral', closed: 'neutral' };
/** Reservation statuses in the order the list shows them: what needs action first. */
const STATUS_ORDER: readonly ReservationStatus[] = ['late', 'due', 'upcoming', 'arrived', 'no-show', 'completed', 'cancelled'];

export function BayStatusBadge({ snapshot, bay }: { snapshot: ParkingSnapshot; bay: BayRecord }) {
  const status = bayStatus(snapshot, bay), state = bayState(snapshot, bay);
  return <StatusBadge label={bay.alert ? 'Alert' : bayIssue(snapshot, bay) ? `${BAY_STATUS[status]} · attention` : BAY_STATUS[status]} tone={state === 'critical' || state === 'warning' ? HUD_STATE_TONE[state] : BAY_TONE[status]} icon={status === 'held' ? <Lock /> : status === 'occupied' ? <Car /> : undefined} />;
}
export function ReservationBadge({ status }: { status: ReservationStatus }) {
  const value = RESERVATION_STATUS[status];
  return <StatusBadge label={value.label} tone={HUD_STATE_TONE[value.state]} icon={status === 'upcoming' ? <CalendarClock /> : status === 'arrived' ? <CalendarCheck /> : undefined} />;
}
function PayBadge({ station }: { station: PayStationRecord }) {
  return <StatusBadge label={PAY_STATUS[station.status].label} tone={HUD_STATE_TONE[payState(station)]} icon={station.status === 'out-of-order' ? <Wrench /> : undefined} />;
}

export type ParkingMetricId = 'occupancy' | 'free' | 'bookings' | 'alerts';
/** Four short panels for the top of the floating HUD. The viewport supplies the detail each one opens. */
export function parkingHudMetrics(snapshot: ParkingSnapshot, actions: Readonly<Record<ParkingMetricId, MetricAction>>): readonly HudMetric[] {
  const metrics = parkingMetrics(snapshot), share = metrics.open ? Math.round(metrics.occupied / metrics.open * 100) : 0;
  const full = (Object.keys(ZONES) as ZoneId[]).filter(zone => !zoneCounts(snapshot, zone).free).map(zone => `Zone ${zone}`);
  const waiting = metrics.holding - metrics.late;
  return [
    { id: 'occupancy', title: 'Occupied', value: metrics.occupied, unit: `/ ${metrics.open}`, tone: share >= 90 ? 'warning' : 'info', visual: { kind: 'capacity', max: metrics.open }, comparison: `${share} % full${metrics.closed ? ` · ${metrics.closed} closed` : ''}`, action: actions.occupancy, icon: <Car size={16} /> },
    { id: 'free', title: 'Free bays', value: metrics.free, tone: metrics.free ? 'success' : 'critical', comparison: full.length ? `Full: ${full.join(', ')}` : `${metrics.held} held for bookings`, action: actions.free, icon: <SquareParking size={16} /> },
    { id: 'bookings', title: 'Bookings today', value: metrics.arrived, unit: `/ ${metrics.bookings} arrived`, tone: metrics.late || metrics.noShows ? 'warning' : 'info', visual: { kind: 'capacity', max: metrics.bookings || null }, comparison: [waiting && `${waiting} to come`, metrics.late && `${metrics.late} late`, metrics.noShows && `${metrics.noShows} no-show`].filter(Boolean).join(' · ') || 'No open bookings', action: actions.bookings, icon: <CalendarClock size={16} /> },
    { id: 'alerts', title: 'Needs attention', value: metrics.alerts, tone: metrics.alerts ? snapshot.bays.some(bay => bay.alert) || snapshot.payStations.some(station => station.status === 'out-of-order') ? 'critical' : 'warning' : 'success', comparison: metrics.alerts ? 'Overstays, mismatches, devices' : 'Nothing to follow up', action: actions.alerts, icon: <AlertTriangle size={16} /> },
  ];
}

/** Zone cards with the occupancy meter and one chip per bay, colored like its lamp; a chip selects the bay. */
export function ZoneBoard({ snapshot, selectedId, onSelect }: { snapshot: ParkingSnapshot; selectedId?: string; onSelect: (bayId: string) => void }) {
  return <div className="pk-zones">{(Object.keys(ZONES) as ZoneId[]).map(zone => {
    const counts = zoneCounts(snapshot, zone), info = ZONES[zone];
    return <section key={zone} className="pk-zone" style={{ borderTopColor: info.color }} aria-label={`Zone ${zone}: ${info.label}`}>
      <header><strong>Zone {zone}</strong><span>{info.label}</span><small>{counts.free ? `${counts.free} free` : 'Full'}</small></header>
      <meter min={0} max={Math.max(1, counts.open)} value={counts.occupied} aria-hidden="true" />
      <small className="pk-zone-counts">{counts.occupied} occupied{counts.held ? ` · ${counts.held} held` : ''}{counts.closed ? ` · ${counts.closed} closed` : ''} of {counts.total}</small>
      <nav className="pk-bays" aria-label={`Bays in zone ${zone}`}>{snapshot.bays.filter(bay => bay.zone === zone).map(bay => {
        const status = bayStatus(snapshot, bay), state = bayState(snapshot, bay);
        return <button key={bay.id} type="button" data-state={state} aria-pressed={selectedId === bay.id} aria-label={`Inspect bay ${bay.id}: ${BAY_STATUS[status]}${bayIssue(snapshot, bay) ? ', needs attention' : ''}`} title={`${bay.id} · ${BAY_STATUS[status]}`} onClick={() => onSelect(bay.id)}>{bay.id.slice(1)}{bay.kind === 'ev' ? <BatteryCharging size={10} aria-hidden="true" /> : bay.kind === 'accessible' ? <span aria-hidden="true">♿</span> : null}</button>;
      })}</nav>
    </section>;
  })}</div>;
}

/** Today's bookings, what needs action first. */
export function ReservationList({ snapshot, selectedBay, onSelect }: { snapshot: ParkingSnapshot; selectedBay?: string; onSelect: (bayId: string) => void }) {
  const list = [...snapshot.reservations].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.from.localeCompare(b.from));
  return <nav className="pk-list" aria-label="Bookings today">{list.map(reservation => {
    const attention = reservation.status === 'late' || reservation.status === 'no-show' || snapshot.bays.some(bay => bay.id === reservation.bayId && bay.alert);
    return <button key={reservation.id} type="button" data-alert={attention || undefined} aria-pressed={selectedBay === reservation.bayId} aria-label={`Inspect booking ${reservation.id} for bay ${reservation.bayId}: ${RESERVATION_STATUS[reservation.status].label}`} onClick={() => onSelect(reservation.bayId)}>
      <HudObjectLabel model={reservation.bayId.startsWith('D') ? 'ev-charger' : reservation.bayId.startsWith('E') ? 'rapid-charger' : 'bay-lock'}><strong>{reservation.bayId} · {reservation.from}–{reservation.until}</strong><small>{reservation.holder} · {reservation.plate}</small></HudObjectLabel>
      <ReservationBadge status={reservation.status} />
    </button>;
  })}</nav>;
}

interface Issue { id: string; title: string; detail: string; tone: 'warning' | 'critical'; model: HudThumbnailModel; select: string; }
export function parkingIssues(snapshot: ParkingSnapshot): Issue[] {
  const issues: Issue[] = [];
  for (const bay of snapshot.bays) { const issue = bayIssue(snapshot, bay); if (issue) issues.push({ id: `bay-${bay.id}`, title: `Bay ${bay.id}`, detail: issue, tone: bay.alert ? 'critical' : 'warning', model: bay.zone === 'E' ? 'rapid-charger' : bay.kind === 'ev' ? 'ev-charger' : 'car', select: `bay:${bay.id}` }); }
  for (const reservation of snapshot.reservations.filter(item => item.status === 'late')) issues.push({ id: reservation.id, title: `Booking ${reservation.id} late`, detail: `${reservation.holder} was due at ${reservation.from}; bay ${reservation.bayId} is held. ${reservation.note ?? ''}`.trim(), tone: 'warning', model: 'bay-lock', select: `bay:${reservation.bayId}` });
  for (const station of snapshot.payStations.filter(item => item.status !== 'in-service')) issues.push({ id: station.id, title: station.label, detail: station.note, tone: station.status === 'out-of-order' ? 'critical' : 'warning', model: 'pay-station', select: `pay:${station.id}` });
  return issues.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'critical' ? -1 : 1));
}
export function IssueList({ snapshot, onSelect }: { snapshot: ParkingSnapshot; onSelect: (nodeId: string) => void }) {
  const issues = parkingIssues(snapshot);
  if (!issues.length) return <p className="pk-empty">Nothing needs attention.</p>;
  return <nav className="pk-list" aria-label="Items that need attention">{issues.map(issue => <button key={issue.id} type="button" data-alert onClick={() => onSelect(issue.select)} aria-label={`Inspect ${issue.title}`}>
    <HudObjectLabel model={issue.model}><strong>{issue.title}</strong><small>{issue.detail}</small></HudObjectLabel><StatusBadge label={issue.tone === 'critical' ? 'Critical' : 'Warning'} tone={issue.tone} />
  </button>)}</nav>;
}

function Booking({ reservation }: { reservation: Reservation }) {
  return <div className="pk-card" data-status={RESERVATION_STATUS[reservation.status].state}><div><strong>{reservation.id} · {reservation.from}–{reservation.until}</strong><ReservationBadge status={reservation.status} /></div><small>{reservation.holder} · {reservation.plate} · {CHANNEL[reservation.channel]}</small>{reservation.note && <small>{reservation.note}</small>}</div>;
}

export function BayInspector({ snapshot, bay }: { snapshot: ParkingSnapshot; bay: BayRecord }) {
  const occupant = bay.occupant, bookings = reservationFor(snapshot, bay.id), active = activeReservation(snapshot, bay.id), issue = bayIssue(snapshot, bay);
  return <aside className="pk-inspector" aria-label="Bay inspector"><div className="pk-eyebrow">ZONE {bay.zone} · {ZONES[bay.zone].label.toUpperCase()} / {KIND[bay.kind].toUpperCase()}</div><h2><CircleParking size={20} aria-hidden="true" /> Bay {bay.id}</h2><BayStatusBadge snapshot={snapshot} bay={bay} />
    <dl><dt>Vehicle</dt><dd>{occupant?.plate ?? '—'}</dd><dt>Parked since</dt><dd>{occupant?.since ?? '—'}</dd><dt>Entitlement</dt><dd>{occupant ? ENTITLEMENT[occupant.entitlement] : '—'}</dd><dt>Paid until</dt><dd>{occupant?.paidUntil ?? (occupant ? 'Not needed' : '—')}</dd>
      {bay.kind === 'ev' && <><dt>Charger</dt><dd>{bay.zone === 'E' ? 'DC rapid, 150 kW' : 'AC, 22 kW'}</dd><dt>Charging</dt><dd>{occupant ? occupant.charging ? 'Charging' : 'Finished' : 'Charger free'}</dd></>}
      {bay.kind === 'reserved' && <><dt>Bay lock</dt><dd>{bayStatus(snapshot, bay) === 'held' ? <><Lock size={12} aria-hidden="true" /> Raised</> : <><LockOpen size={12} aria-hidden="true" /> Lowered</>}</dd></>}</dl>
    {issue && <p className="pk-alert" role="alert">{issue}</p>}{bay.closed && <p>{bay.closed}</p>}
    {bookings.length > 0 && <><h3>Bookings today</h3>{bookings.map(reservation => <Booking key={reservation.id} reservation={reservation} />)}</>}
    <div className="pk-host-note">{active && !occupant ? `The bay is held for ${active.holder} until the booking starts or its grace period ends; its lamp is off and the lock is up.` : 'Occupancy comes from the host’s bay sensors and plate recognition.'} The bay lamp shows the state; bookings, payments and enforcement stay in the host systems.</div></aside>;
}

export function PayStationInspector({ station }: { station: PayStationRecord }) {
  return <aside className="pk-inspector" aria-label="Pay station inspector"><div className="pk-eyebrow">PAY STATION / {station.id}</div><h2><CreditCard size={20} aria-hidden="true" /> {station.label}</h2><PayBadge station={station} />
    <dl><dt>Payments today</dt><dd>{station.paymentsToday}</dd><dt>Status strip</dt><dd>{PAY_STATUS[station.status].label}</dd></dl><p>{station.note}</p>
    <div className="pk-host-note">Payments, tariffs and service tickets come from the host’s payment system. The screen is a surface label fed by the host.</div></aside>;
}
export function GateInspector({ id, gate, snapshot }: { id: 'entry' | 'exit'; gate: GateRecord; snapshot: ParkingSnapshot }) {
  return <aside className="pk-inspector" aria-label="Gate inspector"><div className="pk-eyebrow">BARRIER / {id.toUpperCase()}</div><h2><SquareParking size={20} aria-hidden="true" /> {id === 'entry' ? 'Entry barrier' : 'Exit barrier'}</h2><StatusBadge label={gate.open ? 'Open' : 'Closed'} tone={gate.open ? 'info' : 'neutral'} />
    <dl><dt>{id === 'entry' ? 'Entries' : 'Exits'} today</dt><dd>{gate.today}</dd><dt>Waiting</dt><dd>{gate.queue}</dd><dt>In the car park</dt><dd>{parkingMetrics(snapshot).occupied}</dd></dl>
    <div className="pk-host-note">The barrier follows the host’s access control: plate recognition opens it for bookings and season tickets. Nothing in this page opens it.</div></aside>;
}
export function SignInspector({ snapshot }: { snapshot: ParkingSnapshot }) {
  return <aside className="pk-inspector" aria-label="Guidance sign inspector"><div className="pk-eyebrow">GUIDANCE SIGN / ENTRANCE</div><h2><SquareParking size={20} aria-hidden="true" /> Free spaces</h2>
    <dl>{(Object.keys(ZONES) as ZoneId[]).map(zone => { const counts = zoneCounts(snapshot, zone); return [<dt key={`${zone}t`}>Zone {zone} · {ZONES[zone].label}</dt>, <dd key={`${zone}d`}>{counts.free ? `${counts.free} free` : 'Full'}</dd>]; })}</dl>
    <div className="pk-host-note">The sign counts free bays only: held, closed and occupied bays are excluded. The host writes the lines into the sign’s surface label.</div></aside>;
}
export function EmptyInspector() {
  return <div className="pk-inspector"><div className="pk-eyebrow">CAR PARK INSPECTOR</div><h2>Select a bay</h2><p>Choose a bay, a car, a bay lock, a charger, a pay station, a barrier or the guidance sign in the scene, or use the Zones, Bookings and Attention panels.</p>
    <p>Bay lamps: green free, blue occupied, amber overstay or charging finished, red alert, unlit held for a booking or closed.</p></div>;
}

export const PARKING_CATALOG = [
  ['parking-bay', 'Parking bay', 'Bay with lines, wheel stop, sensor and a status lamp.'],
  ['car', 'Car', 'Hatchback, sedan or SUV with a number plate.'],
  ['bay-lock', 'Bay lock', 'Fold-down lock that holds a booked bay.'],
  ['pay-station', 'Pay station', 'Screen, card reader and a status strip.'],
  ['parking-sign', 'Parking guidance sign', 'Free spaces per zone on an LED display.'],
  ['carport', 'Solar carport', 'PV canopy over four bays.'],
  ['ev-charger', 'EV charger', 'Charging state on a status strip.'],
  ['rapid-charger', 'Rapid charger', 'DC charging state on light strips and a screen message.'],
  ['gate', 'Gate / barrier', 'Entry and exit barriers.'],
] as const;
/** Links to the shared catalog pages of every model in the scene. */
export function ParkingLibrary() {
  return <section className="pk-library" aria-label="Parking objects"><h3><SquareParking size={15} aria-hidden="true" /> {PARKING_CATALOG.length} shared objects in this scene</h3>
    <ul>{PARKING_CATALOG.map(([asset, name, description]) => <li key={asset}><Link href={`/docs/objects/${asset}`} title={description}>{name}</Link></li>)}</ul></section>;
}
