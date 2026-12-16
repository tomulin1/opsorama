import { createSceneStore, type AssetNode, type NodeRoute, type SceneNode, type SceneStore, type Vec3, type VisualState } from '@opsorama/core';
import { applySnapshotLighting, snapshotLighting } from '../snapshot-lighting';
import { PARKING_BAY, personHairColor, type CarVariant, type ParkingBayVariant } from '@opsorama/objects';

/** Zones of the car park; the host's parking system owns the real zone and tariff definitions. */
export type ZoneId = 'A' | 'B' | 'C' | 'D' | 'E';
export type ParkingScenario = 'morning' | 'midday' | 'evening';
/** Why a car may use a bay, as reported by the host's access or permit system. */
export type Entitlement = 'ticket' | 'reservation' | 'season' | 'blue-badge';
/** Lifecycle of a booking in the host's reservation system. `late` means the arrival window passed without the car. */
export type ReservationStatus = 'upcoming' | 'due' | 'late' | 'arrived' | 'completed' | 'no-show' | 'cancelled';
export type BookingChannel = 'app' | 'web' | 'fleet';
export type PayStationStatus = 'in-service' | 'paper-low' | 'out-of-order';
/** What a bay is right now, derived from the snapshot: occupied, held for a booking, closed or free. */
export type BayStatus = 'free' | 'occupied' | 'held' | 'closed';

export const ZONES: Readonly<Record<ZoneId, { label: string; short: string; color: string; note: string }>> = {
  A: { label: 'Short stay', short: 'SHORT STAY', color: '#2f6fd6', note: 'Pay by ticket, 3 h maximum. Two accessible bays by the exit.' },
  B: { label: 'Pre-booked', short: 'PRE-BOOKED', color: '#7a5cc4', note: 'Bookable bays with fold-down locks; a bay without a booking today is open to everyone.' },
  C: { label: 'Long stay', short: 'LONG STAY', color: '#2e9d84', note: 'Season tickets and day tickets.' },
  D: { label: 'EV charging', short: 'EV CHARGING', color: '#d08a1f', note: 'Eight 22 kW charging bays under the solar carports; charging slots can be booked.' },
  E: { label: 'Rapid charging', short: 'RAPID DC', color: '#16a37f', note: 'Four 150 kW DC rapid chargers by the entrance lane; 45 minutes maximum, slots can be booked.' },
};
export const RESERVATION_STATUS: Readonly<Record<ReservationStatus, { label: string; state: VisualState }>> = {
  upcoming: { label: 'Upcoming', state: 'normal' }, due: { label: 'Arriving now', state: 'busy' }, late: { label: 'Late', state: 'warning' },
  arrived: { label: 'Arrived', state: 'busy' }, completed: { label: 'Completed', state: 'inactive' }, 'no-show': { label: 'No-show', state: 'warning' }, cancelled: { label: 'Cancelled', state: 'inactive' },
};
export const BAY_STATUS: Readonly<Record<BayStatus, string>> = { free: 'Free', occupied: 'Occupied', held: 'Held for booking', closed: 'Closed' };
export const PAY_STATUS: Readonly<Record<PayStationStatus, { label: string; state: VisualState }>> = {
  'in-service': { label: 'In service', state: 'normal' }, 'paper-low': { label: 'Receipt paper low', state: 'warning' }, 'out-of-order': { label: 'Out of order', state: 'critical' },
};
/** Reservations that keep their bay free for the holder. */
export const HOLDING: readonly ReservationStatus[] = ['upcoming', 'due', 'late'];

export interface Occupant { plate: string; since: string; entitlement: Entitlement; paidUntil?: string; charging?: boolean; }
export interface BayRecord { id: string; zone: ZoneId; kind: ParkingBayVariant; occupant?: Occupant; closed?: string; alert?: string; }
export interface Reservation { id: string; bayId: string; holder: string; plate: string; from: string; until: string; channel: BookingChannel; status: ReservationStatus; note?: string; }
export interface PayStationRecord { id: 'P1' | 'P2'; label: string; status: PayStationStatus; paymentsToday: number; note: string; }
/** A barrier: boom state, passages today and waiting cars. Waiting cars at the entry have the plates `entryQueuePlate(today + k)`. */
export interface GateRecord { open: boolean; today: number; queue: number; }
/**
 * A car on the move as the host's plate recognition and guidance report it: `arrive` from the entry barrier to bay
 * `bayId`, `leave` from bay `bayId` out through the exit barrier to the street, or `advance` from second to first
 * place at the entry barrier. `elapsed` is seconds since the movement started; the scene draws it along
 * `arrivalRoute`, `departureRoute` or `advanceRoute`.
 */
export interface CarMovement { plate: string; kind: 'arrive' | 'leave' | 'advance'; bayId?: string; elapsed: number; }
export interface ParkingSnapshot {
  scenario: ParkingScenario; time: string; bays: readonly BayRecord[]; reservations: readonly Reservation[];
  payStations: readonly PayStationRecord[]; gates: { entry: GateRecord; exit: GateRecord };
  /** Cars between the street, a barrier and a bay; none in the static mock snapshots. */
  movements?: readonly CarMovement[];
}

/** Bays per zone, in the order of their row from −x to +x. */
export const ZONE_BAYS: Readonly<Record<ZoneId, number>> = { A: 10, B: 10, C: 10, D: 8, E: 4 };
const pad = (n: number) => String(n).padStart(2, '0');
export const BAY_IDS: readonly string[] = (Object.keys(ZONE_BAYS) as ZoneId[]).flatMap(zone => Array.from({ length: ZONE_BAYS[zone] }, (_, i) => `${zone}${pad(i + 1)}`));
export function bayKind(id: string): ParkingBayVariant {
  const zone = id[0] as ZoneId, n = Number(id.slice(1));
  return zone === 'B' ? 'reserved' : zone === 'D' || zone === 'E' ? 'ev' : zone === 'A' && n >= 9 ? 'accessible' : 'standard';
}

const minutes = (time: string) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
/** True when `time` is past `limit`, both `HH:MM` on the same day. */
export const isPast = (time: string, limit: string) => minutes(time) > minutes(limit);

const car = (plate: string, since: string, entitlement: Entitlement = 'ticket', extra: Partial<Occupant> = {}): Occupant => ({ plate, since, entitlement, ...extra });
/** Mock plates; real registrations come from the host's plate recognition and are personal data. */
const plate = (n: number) => `${1 + n % 9}${String.fromCharCode(65 + n * 7 % 26)}${String.fromCharCode(65 + n * 11 % 26)} ${String(1000 + n * 379 % 9000)}`;
/** Mock plate of the car that will be entry number `sequence` of the day, so a waiting car keeps its plate and look as it moves up. */
export const entryQueuePlate = (sequence: number) => plate(1000 + sequence);
function lot(occupied: Readonly<Record<string, Occupant>>, closed: Readonly<Record<string, string>> = {}, alerts: Readonly<Record<string, string>> = {}): BayRecord[] {
  return BAY_IDS.map(id => ({ id, zone: id[0] as ZoneId, kind: bayKind(id), ...(occupied[id] ? { occupant: occupied[id] } : {}), ...(closed[id] ? { closed: closed[id] } : {}), ...(alerts[id] ? { alert: alerts[id] } : {}) }));
}
/** Ticket holders in `ids`, arriving from `first` every `step` minutes, paid for `stay` minutes. */
function tickets(ids: readonly string[], seed: number, first: string, step: number, stay?: number, entitlement: Entitlement = 'ticket'): Record<string, Occupant> {
  return Object.fromEntries(ids.map((id, i) => {
    const since = minutes(first) + i * step, at = (value: number) => `${pad(Math.floor(value / 60) % 24)}:${pad(value % 60)}`;
    return [id, car(plate(seed + i), at(since), entitlement, stay ? { paidUntil: at(since + stay) } : {})];
  }));
}
const ev = (charging: boolean) => ({ charging });

export const SCENARIOS: Readonly<Record<ParkingScenario, ParkingSnapshot>> = {
  morning: {
    scenario: 'morning', time: '07:45',
    bays: lot({
      ...tickets(['A01', 'A02', 'A04', 'A07'], 3, '06:58', 11, 180),
      A09: car('6BD 2047', '07:20', 'blue-badge'),
      B01: car('2AB 4410', '07:30', 'reservation'), B04: car('8KT 1190', '07:10', 'reservation'),
      ...tickets(['C01', 'C02', 'C03', 'C04', 'C05', 'C06'], 21, '06:40', 8, undefined, 'season'),
      D01: car('3EV 0701', '06:55', 'ticket', ev(true)), D02: car('5EV 3302', '07:25', 'ticket', ev(true)),
      E01: car('8DC 1500', '07:31', 'ticket', ev(true)),
    }),
    reservations: [
      { id: 'R-2101', bayId: 'B01', holder: 'M. Novak', plate: '2AB 4410', from: '07:30', until: '17:30', channel: 'app', status: 'arrived' },
      { id: 'R-2102', bayId: 'B02', holder: 'Riverside Clinic', plate: '4CL 8812', from: '08:30', until: '12:30', channel: 'fleet', status: 'upcoming' },
      { id: 'R-2103', bayId: 'B03', holder: 'A. Svoboda', plate: '7SV 5501', from: '09:00', until: '18:00', channel: 'web', status: 'upcoming' },
      { id: 'R-2104', bayId: 'B04', holder: 'K. Dvorak', plate: '8KT 1190', from: '07:00', until: '16:00', channel: 'app', status: 'arrived' },
      { id: 'R-2105', bayId: 'B05', holder: 'P. Horak', plate: '1HP 7734', from: '07:45', until: '13:45', channel: 'app', status: 'due', note: 'Plate recognised at the city ring two minutes ago.' },
      { id: 'R-2106', bayId: 'B06', holder: 'L. Kral', plate: '9KL 2208', from: '10:00', until: '14:00', channel: 'web', status: 'upcoming' },
      { id: 'R-2201', bayId: 'D03', holder: 'City Car Share', plate: '3CS 0042', from: '08:00', until: '10:00', channel: 'fleet', status: 'upcoming', note: 'Charging slot for a shared car.' },
    ],
    payStations: [
      { id: 'P1', label: 'West pay station', status: 'in-service', paymentsToday: 18, note: 'Cash, card and contactless.' },
      { id: 'P2', label: 'East pay station', status: 'in-service', paymentsToday: 9, note: 'Card and contactless only.' },
    ],
    gates: { entry: { open: false, today: 64, queue: 1 }, exit: { open: false, today: 12, queue: 0 } },
  },
  midday: {
    scenario: 'midday', time: '12:30',
    bays: lot({
      ...tickets(['A01', 'A02', 'A03', 'A04', 'A06', 'A08'], 40, '10:12', 17, 180),
      A07: car('4OV 9015', '09:35', 'ticket', { paidUntil: '12:05' }), A09: car('6BD 2047', '07:20', 'blue-badge'), A10: car('2BB 6630', '11:48', 'blue-badge'),
      B01: car('2AB 4410', '07:30', 'reservation'), B02: car('4CL 8812', '08:26', 'reservation'), B04: car('5KL 7781', '12:12'), B05: car('1HP 7734', '07:47', 'reservation'),
      B08: car('6WK 3150', '11:02'),
      ...tickets(['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C09'], 21, '06:40', 9, undefined, 'season'),
      D01: car('3EV 0701', '06:55', 'ticket', ev(true)), D02: car('5EV 3302', '07:25', 'ticket', ev(false)), D03: car('3CS 0042', '08:04', 'reservation', ev(true)),
      D04: car('7EV 1188', '11:20', 'ticket', ev(true)), D07: car('2EV 6024', '12:02', 'ticket', ev(true)),
      E01: car('4DC 7720', '12:08', 'ticket', ev(true)), E02: car('1TX 0815', '12:14', 'reservation', ev(true)), E03: car('6DC 3390', '11:41', 'ticket', ev(false)),
    }, { C10: 'Surface repair until 15:00.' }, { B04: 'Plate 5KL 7781 is not on booking R-2104 (8KT 1190). The lock was lowered by hand.' }),
    reservations: [
      { id: 'R-2101', bayId: 'B01', holder: 'M. Novak', plate: '2AB 4410', from: '07:30', until: '17:30', channel: 'app', status: 'arrived' },
      { id: 'R-2102', bayId: 'B02', holder: 'Riverside Clinic', plate: '4CL 8812', from: '08:30', until: '12:30', channel: 'fleet', status: 'arrived', note: 'Booking ends now; the clinic usually extends by phone.' },
      { id: 'R-2103', bayId: 'B03', holder: 'A. Svoboda', plate: '7SV 5501', from: '11:45', until: '18:00', channel: 'web', status: 'late', note: 'Grace period of 15 minutes passed; the bay is held until 12:45.' },
      { id: 'R-2104', bayId: 'B04', holder: 'K. Dvorak', plate: '8KT 1190', from: '12:15', until: '16:00', channel: 'app', status: 'due', note: 'Another car is in the bay; offer B09 or a refund.' },
      { id: 'R-2105', bayId: 'B05', holder: 'P. Horak', plate: '1HP 7734', from: '07:45', until: '13:45', channel: 'app', status: 'arrived' },
      { id: 'R-2106', bayId: 'B06', holder: 'L. Kral', plate: '9KL 2208', from: '13:00', until: '17:00', channel: 'web', status: 'upcoming' },
      { id: 'R-2107', bayId: 'B07', holder: 'T. Benes', plate: '5TB 4482', from: '10:00', until: '12:00', channel: 'app', status: 'no-show', note: 'Released at 10:30; the booking fee is kept.' },
      { id: 'R-2108', bayId: 'B09', holder: 'J. Prochazka', plate: '8JP 1006', from: '12:00', until: '15:00', channel: 'web', status: 'cancelled' },
      { id: 'R-2109', bayId: 'B10', holder: 'Riverside Clinic', plate: '4CL 8840', from: '14:00', until: '18:00', channel: 'fleet', status: 'upcoming' },
      { id: 'R-2201', bayId: 'D03', holder: 'City Car Share', plate: '3CS 0042', from: '08:00', until: '13:00', channel: 'fleet', status: 'arrived' },
      { id: 'R-2202', bayId: 'D06', holder: 'E. Cerna', plate: '1EC 5150', from: '13:15', until: '15:15', channel: 'app', status: 'upcoming', note: 'Charging slot, 22 kW.' },
      { id: 'R-2401', bayId: 'E02', holder: 'Metro Taxi', plate: '1TX 0815', from: '12:10', until: '12:55', channel: 'fleet', status: 'arrived', note: 'Rapid slot, 150 kW.' },
      { id: 'R-2402', bayId: 'E04', holder: 'Metro Taxi', plate: '1TX 0822', from: '12:40', until: '13:25', channel: 'fleet', status: 'upcoming', note: 'Rapid slot, 150 kW.' },
    ],
    payStations: [
      { id: 'P1', label: 'West pay station', status: 'in-service', paymentsToday: 96, note: 'Cash, card and contactless.' },
      { id: 'P2', label: 'East pay station', status: 'paper-low', paymentsToday: 71, note: 'Receipt roll below 10 %; card payments still work.' },
    ],
    gates: { entry: { open: true, today: 212, queue: 2 }, exit: { open: false, today: 158, queue: 0 } },
  },
  evening: {
    scenario: 'evening', time: '19:10',
    bays: lot({
      A02: car('9EV 4410', '18:40', 'ticket', { paidUntil: '20:40' }), A06: car('3HR 8020', '18:55', 'ticket', { paidUntil: '19:55' }),
      B05: car('6NT 3091', '18:30', 'reservation'),
      C03: car('4DN 1157', '06:56', 'season'), C08: car('7MS 2299', '16:10', 'season'),
      D01: car('3EV 0701', '18:20', 'ticket', ev(true)), E02: car('5DC 9014', '18:58', 'ticket', ev(true)),
    }),
    reservations: [
      { id: 'R-2101', bayId: 'B01', holder: 'M. Novak', plate: '2AB 4410', from: '07:30', until: '17:30', channel: 'app', status: 'completed' },
      { id: 'R-2103', bayId: 'B03', holder: 'A. Svoboda', plate: '7SV 5501', from: '11:45', until: '18:00', channel: 'web', status: 'no-show', note: 'Released at 12:45.' },
      { id: 'R-2106', bayId: 'B06', holder: 'L. Kral', plate: '9KL 2208', from: '13:00', until: '17:00', channel: 'web', status: 'completed' },
      { id: 'R-2109', bayId: 'B10', holder: 'Riverside Clinic', plate: '4CL 8840', from: '14:00', until: '18:00', channel: 'fleet', status: 'completed' },
      { id: 'R-2301', bayId: 'B05', holder: 'Night shift: R. Nemec', plate: '6NT 3091', from: '18:30', until: '07:00', channel: 'app', status: 'arrived', note: 'Overnight booking.' },
      { id: 'R-2302', bayId: 'B02', holder: 'Hotel Riverside', plate: '1HR 0909', from: '19:30', until: '09:00', channel: 'fleet', status: 'upcoming' },
    ],
    payStations: [
      { id: 'P1', label: 'West pay station', status: 'out-of-order', paymentsToday: 141, note: 'Card reader fault reported at 18:52; technician booked for 08:00.' },
      { id: 'P2', label: 'East pay station', status: 'in-service', paymentsToday: 120, note: 'Receipt roll replaced at 13:10.' },
    ],
    gates: { entry: { open: false, today: 301, queue: 0 }, exit: { open: true, today: 289, queue: 1 } },
  },
};

export const reservationFor = (snapshot: ParkingSnapshot, bayId: string) => snapshot.reservations.filter(reservation => reservation.bayId === bayId);
/** The booking that holds or uses the bay now: arrived first, then one that still holds it. */
export const activeReservation = (snapshot: ParkingSnapshot, bayId: string) => {
  const list = reservationFor(snapshot, bayId);
  return list.find(reservation => reservation.status === 'arrived') ?? list.find(reservation => HOLDING.includes(reservation.status));
};
export function bayStatus(snapshot: ParkingSnapshot, bay: BayRecord): BayStatus {
  if (bay.closed) return 'closed';
  if (bay.occupant) return 'occupied';
  return activeReservation(snapshot, bay.id) ? 'held' : 'free';
}
/** Why the bay needs attention, if it does: a mismatch or fault from the host, an overstay or a car that finished charging. */
export function bayIssue(snapshot: ParkingSnapshot, bay: BayRecord): string | undefined {
  if (bay.alert) return bay.alert;
  const occupant = bay.occupant;
  if (occupant?.paidUntil && isPast(snapshot.time, occupant.paidUntil)) return `Overstay: paid until ${occupant.paidUntil}.`;
  if (occupant && bay.kind === 'ev' && occupant.charging === false) return 'Charging finished; the car still blocks the charger.';
  return undefined;
}
/**
 * The bay lamp: normal green free, busy blue occupied, warning amber for an overstay or a car idle at a charger,
 * critical red for a host alert, inactive unlit for a bay held for a booking or closed. The label and the panels name the reason.
 */
export function bayState(snapshot: ParkingSnapshot, bay: BayRecord): VisualState {
  const status = bayStatus(snapshot, bay);
  if (bay.alert) return 'critical';
  if (status === 'closed' || status === 'held') return 'inactive';
  if (bayIssue(snapshot, bay)) return 'warning';
  return status === 'occupied' ? 'busy' : 'normal';
}
export const payState = (station: PayStationRecord): VisualState => PAY_STATUS[station.status].state;

export function zoneCounts(snapshot: ParkingSnapshot, zone: ZoneId) {
  const bays = snapshot.bays.filter(bay => bay.zone === zone), status = bays.map(bay => bayStatus(snapshot, bay));
  const count = (value: BayStatus) => status.filter(item => item === value).length;
  return { total: bays.length, open: bays.length - count('closed'), occupied: count('occupied'), held: count('held'), free: count('free'), closed: count('closed') };
}
export function parkingMetrics(snapshot: ParkingSnapshot) {
  const zones = (Object.keys(ZONES) as ZoneId[]).map(zone => zoneCounts(snapshot, zone)), sum = (key: keyof ReturnType<typeof zoneCounts>) => zones.reduce((total, zone) => total + zone[key], 0);
  const today = snapshot.reservations.filter(reservation => reservation.status !== 'cancelled');
  const issues = snapshot.bays.filter(bay => bayIssue(snapshot, bay)).length;
  return {
    total: sum('total'), open: sum('open'), occupied: sum('occupied'), held: sum('held'), free: sum('free'), closed: sum('closed'),
    bookings: today.length, arrived: today.filter(reservation => reservation.status === 'arrived' || reservation.status === 'completed').length,
    holding: today.filter(reservation => HOLDING.includes(reservation.status)).length, late: today.filter(reservation => reservation.status === 'late').length,
    noShows: today.filter(reservation => reservation.status === 'no-show').length,
    alerts: issues + snapshot.payStations.filter(station => station.status !== 'in-service').length + today.filter(reservation => reservation.status === 'late').length,
  };
}
/** Free-space lines for the guidance sign at the entrance. */
export const signText = (snapshot: ParkingSnapshot) => (Object.keys(ZONES) as ZoneId[]).map(zone => { const { free } = zoneCounts(snapshot, zone); return `${zone}  ${ZONES[zone].short.padEnd(12)}${free ? String(free).padStart(3) : ' FULL'}`; }).join('\n');

/*
 * Layout: four rows of 2.5 m bays along x with 6 m aisles between them, a lane on the east side and the gates south of
 * it. The rapid-charging bays of zone E stand in a column east of the lane, their mouths toward the lane (−x).
 */
const v = (x: number, z: number, y = 0): Vec3 => [x, y, z];
const ROW_X0 = -13.75;
/** Centre z and facing of each zone's row: rows facing −z have their mouth toward −z (yaw π). */
export const ROWS: Readonly<Record<Exclude<ZoneId, 'E'>, { z: number; yaw: number }>> = { D: { z: -12.5, yaw: 0 }, C: { z: -1.5, yaw: Math.PI }, B: { z: 3.5, yaw: 0 }, A: { z: 14.5, yaw: Math.PI } };
/** Zone E: centre x of the column, z of its first bay (bays continue toward +z) and the facing, mouth toward −x. */
export const RAPID_HUB = Object.freeze({ x: 19, z: -9.75, yaw: -Math.PI / 2 });
export const bayPosition = (id: string): Vec3 => {
  const zone = id[0] as ZoneId, index = Number(id.slice(1)) - 1;
  return zone === 'E' ? v(RAPID_HUB.x, RAPID_HUB.z + index * PARKING_BAY.width) : v(ROW_X0 + index * PARKING_BAY.width, ROWS[zone].z);
};
export const bayYaw = (id: string) => id[0] === 'E' ? RAPID_HUB.yaw : ROWS[id[0] as Exclude<ZoneId, 'E'>].yaw;
export const AISLES = Object.freeze({ north: -7, south: 9, east: 13, west: -18 });
export const GATES = Object.freeze({ entry: v(14.5, 19), exit: v(11.5, 19) });
/** Centre line z of the street along the south edge; westbound traffic keeps to the north lane (right-hand traffic). */
export const STREET_Z = 32.5;
const LANES = Object.freeze({ westbound: STREET_Z - 1.5, eastbound: STREET_Z + 1.5 });
/** Waiting places at the entry barrier: first right behind the boom, second further down the driveway, both facing −z. */
const entryQueuePosition = (place: number) => v(GATES.entry[0], GATES.entry[2] + 3 + place * 5.3);
/** Lot driving lines: westbound cars keep to the north half of the south aisle, eastbound cars to its south half, clear of the lamp posts. */
const LOT_LANES = Object.freeze({ westbound: AISLES.south - 1.3, eastbound: AISLES.south + 1.3 });
const CAR_PROFILE = { acceleration: 2.5, turnRate: 1.5, turnInPlaceAngle: 2.2, cornerRadius: 3, cornerSpeed: 2 } as const;
/** Where a car stands in a bay: the parking-bay vehicle anchor, 0.1 m from the bay centre toward its mouth. */
const parkedPosition = (bayId: string): Vec3 => { const [x, , z] = bayPosition(bayId), yaw = bayYaw(bayId); return v(x + Math.sin(yaw) * .1, z + Math.cos(yaw) * .1); };
/** From the first waiting place through the entry barrier, west along the south aisle and nose in to a zone A bay. */
export function arrivalRoute(bayId: string): NodeRoute {
  if (bayId[0] !== 'A') throw new Error(`arrivalRoute drives to zone A bays only; ${bayId} is in zone ${bayId[0]}.`);
  const [x, , z] = parkedPosition(bayId), [gx, , gz] = GATES.entry;
  return { points: [entryQueuePosition(0), v(gx, gz), v(gx, LOT_LANES.westbound), v(x, LOT_LANES.westbound), v(x, z)], speed: 3.2, startYaw: Math.PI, endYaw: 0, profile: CAR_PROFILE };
}
/** Out of a zone A bay in reverse, east along the south aisle, out through the exit barrier and west along the street. */
export function departureRoute(bayId: string): NodeRoute {
  if (bayId[0] !== 'A') throw new Error(`departureRoute starts from zone A bays only; ${bayId} is in zone ${bayId[0]}.`);
  const [x, , z] = parkedPosition(bayId), [gx, , gz] = GATES.exit;
  return {
    points: [v(x, z), v(x, LOT_LANES.eastbound), v(gx, LOT_LANES.eastbound), v(gx, gz), v(gx, LANES.westbound), v(-25, LANES.westbound)],
    speed: 3.2, segmentSpeeds: [1.2, 3.2, 3.2, 3.2, 7], reverseSegments: 1, startYaw: 0, endYaw: -Math.PI / 2, profile: CAR_PROFILE,
  };
}
/** The second waiting car moves up to the barrier after a two-second pause. */
export const advanceRoute = (): NodeRoute => ({ points: [entryQueuePosition(1), entryQueuePosition(0)], speed: 2, stops: [{ index: 0, seconds: 2 }], startYaw: Math.PI, endYaw: Math.PI, profile: { acceleration: 2 } });
/** Index of the barrier point in `arrivalRoute` and `departureRoute`, for timing the boom. */
export const ROUTE_GATE_POINT = Object.freeze({ arrive: 1, leave: 3 });
/** Through traffic: a loop along the eastbound lane and back along the westbound lane, turning at the street ends. Illustrative. */
const TRAFFIC_LOOP: readonly Vec3[] = [v(-25, LANES.eastbound), v(25, LANES.eastbound), v(25, LANES.westbound), v(-25, LANES.westbound), v(-25, LANES.eastbound)];
/** Loop of a car looking for a space: up the east lane, west along the north aisle, down the west lane, back along the south aisle. */
export const SEARCH_LOOP: readonly Vec3[] = [v(AISLES.east + 1, AISLES.south), v(AISLES.east + 1, AISLES.north - 1), v(AISLES.west, AISLES.north - 1), v(AISLES.west, AISLES.south + 1), v(AISLES.east + 1, AISLES.south + 1), v(AISLES.east + 1, AISLES.south)];

const CAR_COLORS = ['#e9edf1', '#2f3a46', '#9aa6b4', '#b3262e', '#2f5fa8', '#4d6b52', '#c9b38f', '#f2f2f0', '#5a6270'] as const;
const CAR_VARIANTS: readonly CarVariant[] = ['hatchback', 'sedan', 'hatchback', 'suv', 'sedan'];
const hash = (text: string) => [...text].reduce((value, char) => value * 31 + char.charCodeAt(0) >>> 0, 7);
/** Deterministic body style and paint for a plate, so a car looks the same in every snapshot. */
export const carLook = (plateText: string) => ({ variant: CAR_VARIANTS[hash(plateText) % CAR_VARIANTS.length], color: CAR_COLORS[hash(`${plateText}c`) % CAR_COLORS.length] });
const decor = (id: string, asset: string, position: Vec3, extra: Partial<AssetNode> = {}): AssetNode => ({ id, kind: 'asset', asset, position, selectable: false, ...extra });
const plateLabel = (text: string) => ({ surfaceLabel: { kind: 'text' as const, text, color: '#1f2a38', background: '#f7f9fb' } });

/** Ground, surfaces, carports, lights and planting that do not depend on the snapshot. */
export const parkingBase: readonly SceneNode[] = [
  { id: 'ground', kind: 'ground', size: [58, 64], position: [0, 0, 6], color: '#c8d2c3' },
  decor('lot', 'terrain', v(-2.5, .6), { variant: 'asphalt', footprint: [38, 33.2] }),
  // The access: a two-lane street of 6 m road tiles along the south edge, a T-junction at the driveway and a two-lane
  // driveway (entry east, exit west of the dashed centre line) through the barriers into the car park.
  decor('lane-south', 'terrain', v(13, 17.6), { variant: 'asphalt', footprint: [6, 1] }),
  ...Array.from({ length: 9 }, (_, i) => -23 + i * 6).map(x => decor(`road:${x}`, 'road', v(x, STREET_Z), { variant: x === GATES.entry[0] - 1.5 ? 't-junction' : 'straight', ...(x === GATES.entry[0] - 1.5 ? { rotation: [0, Math.PI, 0] as Vec3 } : {}) })),
  // Two tiles of driveway leave room for two waiting cars between the barriers and the street.
  ...[20.5, 26.5].map((z, i) => decor(`driveway-${i}`, 'road', v(GATES.entry[0] - 1.5, z), { variant: 'straight', rotation: [0, Math.PI / 2, 0] })),
  decor('sidewalk-west', 'sidewalk', v(-8, STREET_Z - 3.75), { footprint: [36, 1.5] }),
  decor('sidewalk-east', 'sidewalk', v(22, STREET_Z - 3.75), { footprint: [12, 1.5] }),
  ...([[-21, 24.5], [-9, 24.5], [3, 24.5], [23.5, 24.5]] as const).map(([x, z], i) => decor(`street-tree-${i}`, 'tree', v(x, z))),
  ...[0, 5.5, 11].map((elapsed, i) => {
    const look = carLook(`traffic-${i}`);
    return decor(`traffic:${i}`, 'car', TRAFFIC_LOOP[0], { variant: look.variant, color: look.color, route: { points: [...TRAFFIC_LOOP], speed: 7, loop: true, elapsed, profile: { acceleration: 4, turnRate: 2, turnInPlaceAngle: 3.1, cornerRadius: 1.4, cornerSpeed: 3 } } });
  }),
  decor('walkway', 'terrain', v(-2.75, 18.6), { variant: 'pavers', footprint: [24.5, 2.8] }),
  decor('verge-east', 'terrain', v(21, 7.75), { variant: 'grass', footprint: [8, 16.5] }),
  decor('rapid-hub', 'terrain', v(19.9, -6), { variant: 'asphalt', footprint: [6.8, 11] }),
  decor('carport-1', 'carport', v(-10, ROWS.D.z)), decor('carport-2', 'carport', v(0, ROWS.D.z)),
  ...[-20.5, -7, 6.5].flatMap((x, i) => [decor(`lamp-n-${i}`, 'lamp-post', v(x, AISLES.north)), decor(`lamp-s-${i}`, 'lamp-post', v(x, AISLES.south))]),
  ...([[-23.5, -14], [-23.5, -4], [-23.5, 6], [-23.5, 16], [19, -14], [24, -13.5], [19.5, 4], [22.5, 12], [-17.5, 19.2], [9.5, 19.4]] as const).map(([x, z], i) => decor(`tree-${i}`, i % 3 ? 'tree' : 'tree-pine', v(x, z))),
  ...[-12, 0].map((x, i) => decor(`bench-${i}`, 'bench', v(x, 19.4), { rotation: [0, Math.PI, 0] })),
  decor('bin', 'waste-bin', v(-9, 19.5)),
];

/** Snapshot-dependent nodes: bays, cars, locks, chargers, pay stations, gates, the guidance sign and moving traffic. */
export function parkingNodes(snapshot: ParkingSnapshot): SceneNode[] {
  const nodes: SceneNode[] = [...parkingBase];
  for (const bay of snapshot.bays) {
    const status = bayStatus(snapshot, bay), state = bayState(snapshot, bay), booking = activeReservation(snapshot, bay.id);
    const reason = bay.alert ? 'Alert' : bayIssue(snapshot, bay) ? 'Attention' : status === 'held' && booking ? `Held ${booking.from}` : BAY_STATUS[status];
    nodes.push({ id: `bay:${bay.id}`, entityId: bay.id, kind: 'asset', asset: 'parking-bay', variant: bay.kind, position: bayPosition(bay.id), rotation: [0, bayYaw(bay.id), 0], state, label: `${bay.id} · ${reason}`, labelMode: 'active', selectable: true, options: { surfaceLabel: { kind: 'text', text: bay.id, color: '#f4f6f8' } } });
    if (bay.occupant) {
      const look = carLook(bay.occupant.plate);
      nodes.push({ id: `car:${bay.id}`, entityId: bay.id, kind: 'asset', asset: 'car', variant: look.variant, color: look.color, attachment: { nodeId: `bay:${bay.id}`, anchor: 'vehicle' }, selectable: true, options: plateLabel(bay.occupant.plate) });
    }
    // A lock stands up while a booking holds the bay and folds down for the holder, after a booking and for walk-ins.
    if (bay.kind === 'reserved') nodes.push({ id: `lock:${bay.id}`, entityId: bay.id, kind: 'asset', asset: 'bay-lock', variant: status === 'held' ? 'raised' : 'lowered', attachment: { nodeId: `bay:${bay.id}`, anchor: 'lock' }, selectable: true });
    if (bay.kind === 'ev') {
      const [x, , z] = bayPosition(bay.id), charging = bay.occupant?.charging, chargerState = charging ? 'busy' : bay.occupant ? 'warning' : status === 'held' ? 'inactive' : 'normal';
      // Zone D has 22 kW pedestal chargers at the head of each bay; zone E has DC rapid chargers with a screen message.
      if (bay.zone === 'E') {
        const message = charging ? 'CHARGING\n150 kW' : bay.occupant ? 'DONE\nPLEASE MOVE' : status === 'held' && booking ? `BOOKED\n${booking.from}` : 'FREE\n150 kW';
        nodes.push({ id: `charger:${bay.id}`, entityId: bay.id, kind: 'asset', asset: 'rapid-charger', variant: bay.occupant ? 'plugged' : 'holstered', position: v(x + 2.9, z), rotation: [0, RAPID_HUB.yaw, 0], state: chargerState, selectable: true, options: { surfaceLabel: { kind: 'text', layout: 'multiline', text: message, color: charging ? '#9fd8ff' : bay.occupant ? '#ffcf5a' : '#8ff0c8', background: '#0f1d2c' } } });
      } else nodes.push({ id: `charger:${bay.id}`, entityId: bay.id, kind: 'asset', asset: 'ev-charger', position: v(x, z - 2.9), state: chargerState, selectable: true });
    }
    if (bay.closed) nodes.push(decor(`cone:${bay.id}`, 'traffic-cone', bayPosition(bay.id)));
  }
  snapshot.payStations.forEach((station, i) => nodes.push({ id: `pay:${station.id}`, entityId: station.id, kind: 'asset', asset: 'pay-station', position: v(i ? 6 : -6, 18.9), rotation: [0, Math.PI, 0], state: payState(station), label: `${station.id} · ${PAY_STATUS[station.status].label}`, labelMode: 'active', selectable: true, options: { surfaceLabel: { kind: 'text', text: station.status === 'out-of-order' ? 'OUT OF ORDER' : 'PAY HERE', color: station.status === 'out-of-order' ? '#ffb4a8' : '#e9f3ff', background: '#14263d' } } }));
  for (const [id, gate] of Object.entries(snapshot.gates) as ['entry' | 'exit', GateRecord][]) {
    nodes.push({ id: `gate:${id}`, entityId: id, kind: 'asset', asset: 'gate', variant: gate.open ? 'open' : 'closed', position: GATES[id], rotation: [0, id === 'entry' ? Math.PI : 0, 0], label: `${id === 'entry' ? 'Entry' : 'Exit'} · ${gate.today} today`, labelMode: 'active', selectable: true });
    // Waiting cars: inbound ones on the driveway facing −z, outbound ones north of the exit facing +z. An inbound car
    // keeps its plate and look as it moves up; one that is moving up follows `advanceRoute`.
    for (let k = 0; k < Math.min(2, gate.queue); k++) {
      const [x, , z] = GATES[id], plateText = id === 'entry' ? entryQueuePlate(gate.today + k) : `exit-${snapshot.scenario}-${k}`, look = carLook(plateText);
      const advance = id === 'entry' && snapshot.movements?.find(movement => movement.kind === 'advance' && movement.plate === plateText);
      nodes.push(decor(`queue:${id}:${plateText}`, 'car', id === 'exit' ? v(x, z - 3 - k * 5.5) : entryQueuePosition(k), {
        variant: look.variant, color: look.color, rotation: [0, id === 'entry' ? Math.PI : 0, 0], ...(advance ? { route: { ...advanceRoute(), elapsed: advance.elapsed } } : {}),
      }));
    }
  }
  for (const movement of snapshot.movements ?? []) {
    if (movement.kind === 'advance' || !movement.bayId) continue;
    const look = carLook(movement.plate), route = movement.kind === 'arrive' ? arrivalRoute(movement.bayId) : departureRoute(movement.bayId);
    nodes.push(decor(`moving:${movement.plate}`, 'car', route.points[0], { variant: look.variant, color: look.color, route: { ...route, elapsed: movement.elapsed }, options: plateLabel(movement.plate), label: `${movement.plate} · ${movement.kind === 'arrive' ? `to ${movement.bayId}` : `leaving ${movement.bayId}`}`, labelMode: 'active' }));
  }
  nodes.push({ id: 'sign:entrance', entityId: 'entrance', kind: 'asset', asset: 'parking-sign', position: v(19, 21.2), label: 'Guidance sign', labelMode: 'active', selectable: true, options: { surfaceLabel: { kind: 'text', layout: 'multiline', text: signText(snapshot), color: '#ffcf5a', background: '#0d1622' } } });
  const metrics = parkingMetrics(snapshot);
  if (metrics.free <= 6 && metrics.occupied > 10) {
    const look = carLook('searching');
    nodes.push(decor('car:searching', 'car', SEARCH_LOOP[0], { variant: look.variant, color: '#d6a93a', route: { points: [...SEARCH_LOOP], speed: 2.6, loop: true }, label: 'Looking for a space', labelMode: 'active' }));
  }
  // Two people walk between the cars and the pay stations; illustrative only.
  ([[-6, 'walker:west', [[-6, 17.6], [-9.5, AISLES.south], [-14, AISLES.south]]], [6, 'walker:east', [[6, 17.6], [3, AISLES.south + 1.2], [-1, AISLES.south + 1.2]]]] as const).forEach(([, id, path], i) => {
    const points = [...path, ...[...path].reverse().slice(1)].map(([x, z]) => v(x, z));
    nodes.push(decor(id, 'worker', points[0], { variant: 'walking', materials: { hair: personHairColor(id) }, color: i ? '#5d7fb8' : '#b0705a', route: { points, speed: .9, loop: true }, ...(i ? { options: { person: { figure: 'feminine' } } } : {}) }));
  });
  return nodes;
}

export function createParkingStore(scenario: ParkingScenario = 'midday'): SceneStore {
  return createSceneStore({ schemaVersion: 1, nodes: parkingNodes(SCENARIOS[scenario]) }, { zoom: 1.15, lighting: snapshotLighting(SCENARIOS[scenario].time), quality: 'balanced', ambientOcclusion: true, sky: true });
}
/** Replace with a confirmed host snapshot; the lighting follows its clock. Nothing in the UI changes bookings, locks or payments optimistically. */
export function applyParkingSnapshot(store: SceneStore, snapshot: ParkingSnapshot): void {
  store.replace(parkingNodes(snapshot));
  applySnapshotLighting(store, snapshot.time);
}
