import type { WarehouseEvent, WarehouseSnapshot } from './warehouse/model';
import type { AquaticsSnapshot } from './aquatics/model';
import { routeTimes } from '@opsorama/core';
import { ROUTE_GATE_POINT, arrivalRoute, departureRoute, entryQueuePlate, type CarMovement, type ParkingSnapshot } from './parking/model';

/**
 * Simulated live readings for domain examples whose panels show measurements. Each function takes the scenario's mock
 * snapshot and the scene seconds since it was shown and returns the snapshot as it would read then; it changes only
 * readings and the clock, so the scenario's records stay recognisable. Ten scene seconds are one minute on the site clock.
 * The functions are pure, so a given base and time always read the same.
 */
export const SECONDS_PER_MINUTE = 10;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const ease = (from: number, to: number, start: number, end: number, time: number) => from + (to - from) * clamp((time - start) / (end - start), 0, 1);
const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
/** `HH:MM` plus whole minutes. */
export function addMinutes(time: string, minutes: number): string {
  const [hours, mins] = time.split(':').map(Number), total = (hours * 60 + mins + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** One cycle of the chilled chamber story, in scene seconds. */
export const WAREHOUSE_LIVE_CYCLE = 200;
/**
 * The distribution centre live: the site clock runs, picking lines go up at the latest hourly rate, and the chilled chamber
 * has its door story. A door that is open in the scenario is closed after 45 s and the chamber cools to its setpoint; at
 * 1:55 a pallet run opens the door for 40 s, the chamber warms past the 4.5 °C warning, and it cools again after the door
 * closes. The event list gains a line for every door change.
 */
export function liveWarehouse(base: WarehouseSnapshot, seconds: number): WarehouseSnapshot {
  const cycle = seconds % WAREHOUSE_LIVE_CYCLE, minutes = Math.floor(seconds / SECONDS_PER_MINUTE), start = base.chilled;
  const at = (offset: number) => addMinutes(base.time, Math.floor((seconds - cycle + offset) / SECONDS_PER_MINUTE));
  const settled = start.setpoint + .1, openAtStart = start.doorOpenMinutes > 0 && seconds < WAREHOUSE_LIVE_CYCLE;
  let temperature: number, doorOpenMinutes = 0;
  const events: WarehouseEvent[] = [];
  if (cycle < 45 && openAtStart) { temperature = start.temperature + .01 * cycle; doorOpenMinutes = start.doorOpenMinutes + Math.floor(cycle / SECONDS_PER_MINUTE); }
  else if (cycle < 115) temperature = ease(openAtStart ? start.temperature + .45 : seconds < WAREHOUSE_LIVE_CYCLE ? start.temperature : settled, settled, 45, 105, cycle);
  else if (cycle < 155) { temperature = ease(settled, start.setpoint + 1.8, 115, 155, cycle); doorOpenMinutes = Math.floor((cycle - 115) / SECONDS_PER_MINUTE) + 1; }
  else temperature = ease(start.setpoint + 1.8, settled, 155, 190, cycle);
  if (openAtStart && cycle >= 45) events.push({ time: at(45), text: 'Chilled chamber door closed by the team leader', node: 'chilled:display', tone: 'success' });
  if (cycle >= 115) events.push({ time: at(115), text: 'Chilled chamber door open for a pallet run', node: 'chilled:display', tone: 'info' });
  if (cycle >= 140) events.push({ time: at(140), text: `Chilled chamber warming: ${round(ease(settled, start.setpoint + 1.8, 115, 155, 140))} °C with the door open`, node: 'chilled:display', tone: 'warning' });
  if (cycle >= 155) events.push({ time: at(155), text: 'Chilled chamber door closed after the pallet run', node: 'chilled:display', tone: 'success' });
  const rate = base.picking.perHour[base.picking.perHour.length - 1] ?? 0;
  return {
    ...base,
    time: addMinutes(base.time, minutes),
    chilled: { ...start, temperature: round(temperature + .05 * Math.sin(seconds / 7)), doorOpenMinutes },
    picking: { ...base.picking, linesPicked: Math.min(base.picking.linesPlanned, base.picking.linesPicked + Math.round(rate * minutes / 60)) },
    events: [...events.reverse(), ...base.events],
  };
}

/** One cycle of the water chemistry story, in scene seconds. */
export const AQUATICS_LIVE_CYCLE = 200;
/**
 * The leisure centre live: the clock runs, temperatures drift by a tenth of a degree, and the teaching pool's free chlorine
 * falls below the 0.3 mg/l limit from 0:40 (critical below 0.15 mg/l at its lowest), is dosed at 1:50 and recovers by 2:50.
 * The main pool's pH wanders within its limits.
 */
export function liveAquatics(base: AquaticsSnapshot, seconds: number): AquaticsSnapshot {
  if (!base.open) return { ...base, time: addMinutes(base.time, Math.floor(seconds / SECONDS_PER_MINUTE)) };
  const cycle = seconds % AQUATICS_LIVE_CYCLE, start = base.water.teaching.chlorine;
  const chlorine = cycle < 40 ? start : cycle < 110 ? ease(start, .12, 40, 105, cycle) : ease(.12, .58, 115, 170, cycle);
  return {
    ...base,
    time: addMinutes(base.time, Math.floor(seconds / SECONDS_PER_MINUTE)),
    water: {
      main: { ...base.water.main, ph: round(base.water.main.ph + .08 * Math.sin(seconds / 23), 2), temperature: round(base.water.main.temperature + .1 * Math.sin(seconds / 31)) },
      teaching: { ...base.water.teaching, chlorine: round(chlorine, 2), temperature: round(base.water.teaching.temperature + .1 * Math.sin(seconds / 19)) },
    },
  };
}

/** One cycle of the car park's arrival story, in scene seconds. */
export const PARKING_LIVE_CYCLE = 180;
/** Scene seconds into the cycle when the first waiting car drives in and when it leaves its bay again. */
export const PARKING_LIVE_EVENTS = Object.freeze({ enter: 20, leave: 140 });
/**
 * The car park live: the clock runs, and while a car waits at the entry the barrier opens at 0:19, the car drives
 * in along `arrivalRoute` to the first free short-stay bay (zone A) and parks there with a two-hour ticket, while
 * the second waiting car moves up. At 2:20 it backs out and drives out through the exit barrier to the street along
 * `departureRoute`. Each boom is up from a second before the car reaches it until two seconds after. Occupancy, the
 * free count on the guidance sign and the entry and exit counters move with it. Bookings and alerts keep their
 * scenario values.
 */
export function liveParking(base: ParkingSnapshot, seconds: number): ParkingSnapshot {
  const time = addMinutes(base.time, Math.floor(seconds / SECONDS_PER_MINUTE)), cycle = seconds % PARKING_LIVE_CYCLE, laps = Math.floor(seconds / PARKING_LIVE_CYCLE);
  const bay = base.bays.find(record => record.zone === 'A' && !record.occupant && !record.closed);
  if (!base.gates.entry.queue || !bay) return { ...base, time };
  const { enter, leave } = PARKING_LIVE_EVENTS, arrival = arrivalRoute(bay.id), departure = departureRoute(bay.id);
  const arriveTimes = routeTimes(arrival), leaveTimes = routeTimes(departure), parkedAt = enter + arriveTimes[arriveTimes.length - 1].arrive;
  const leftAt = leave + leaveTimes[leaveTimes.length - 1].arrive, entryBoom = enter + arriveTimes[ROUTE_GATE_POINT.arrive].arrive, exitBoom = leave + leaveTimes[ROUTE_GATE_POINT.leave].arrive;
  const entered = laps + (cycle >= enter ? 1 : 0), exited = laps + (cycle >= exitBoom ? 1 : 0), parked = cycle >= parkedAt && cycle < leave;
  // The car that drives in is the one that waited first in this lap; its plate follows it into the bay and out again.
  const plateText = entryQueuePlate(base.gates.entry.today + laps), since = addMinutes(base.time, Math.floor((seconds - cycle + parkedAt) / SECONDS_PER_MINUTE));
  const movements: CarMovement[] = [];
  if (cycle >= enter && cycle < parkedAt) movements.push({ plate: plateText, kind: 'arrive', bayId: bay.id, elapsed: cycle - enter });
  if (cycle >= enter && base.gates.entry.queue > 1) movements.push({ plate: entryQueuePlate(base.gates.entry.today + laps + 1), kind: 'advance', elapsed: cycle - enter });
  if (cycle >= leave && cycle < leftAt) movements.push({ plate: plateText, kind: 'leave', bayId: bay.id, elapsed: cycle - leave });
  const near = (at: number) => cycle >= at - 1 && cycle < at + 2;
  return {
    ...base, time, movements,
    bays: base.bays.map(record => record === bay && parked ? { ...record, occupant: { plate: plateText, since, entitlement: 'ticket', paidUntil: addMinutes(since, 120) } } : record),
    gates: {
      entry: { ...base.gates.entry, open: near(entryBoom), today: base.gates.entry.today + entered, queue: base.gates.entry.queue - (cycle >= enter ? 1 : 0) },
      exit: { ...base.gates.exit, open: near(exitBoom), today: base.gates.exit.today + exited },
    },
  };
}
