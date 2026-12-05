import { datacenterIncidents, datacenterInletLimit, datacenterRecords, type DatacenterFacilityState, type DatacenterIncident, type DatacenterRecord } from './datacenter-data';

/**
 * A simulated monitoring feed for the datacenter example, so its panels and alert pins change as a real facility's would.
 * Every rack's CPU drifts and its power and inlet follow; on top of that one cycle of four minutes plays three incidents:
 *
 * - Rack A02 (database cluster) heats up: a warning above 28 °C, critical above the 30 °C policy, until the cooling is
 *   adjusted at 2:00 and it cools down; the incident closes below 28 °C.
 * - Rack A04 (edge networking) loses packets on its primary uplink from 0:50 to 2:50.
 * - Rack B03 (backup compute) loses a power supply at 1:35; the replacement is installed and redundancy returns at 3:20.
 *
 * Scene seconds drive it (one simulated second per second at speed 1), so it follows the scene's pause and speed. It is
 * seeded, so two runs with one seed are identical. Thresholds are example policies, not universal equipment limits.
 */
export const DATACENTER_CYCLE_SECONDS = 240;
/** Seconds between samples of the rack load history; the history keeps the last 12 (one minute). */
const HISTORY_STEP = 5, HISTORY_SIZE = 12;

const seeded = (seed: number) => () => { seed = seed + 0x6d2b79f5 >>> 0; let t = seed; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const ease = (from: number, to: number, start: number, end: number, time: number) => from + (to - from) * clamp((time - start) / (end - start), 0, 1);
const fixture = (id: string) => datacenterIncidents.find(incident => incident.id === id)!;

/** The inlet of Rack A02 over the cycle: rising to 34.8 °C, holding, then cooling to 24.2 °C after the adjustment. */
function hotInlet(time: number) {
  if (time < 60) return ease(24.6, 34.8, 0, 60, time);
  if (time < 120) return 34.8 - .3 * Math.sin((time - 60) / 6);
  return ease(34.6, 24.2, 120, 165, time);
}

/** One step of the incidents at `time` seconds into the cycle, from the readings of their racks. */
function incidentsAt(time: number, inlet: number, loss: number): DatacenterIncident[] {
  const incidents: DatacenterIncident[] = [];
  if (inlet > 28) {
    const critical = inlet > datacenterInletLimit, base = fixture('thermal');
    incidents.push({ ...base, severity: critical ? 'critical' : 'warning', reading: `${inlet.toFixed(1)} °C · policy > ${datacenterInletLimit} °C`,
      detail: time >= 120 ? 'Cooling adjusted at 2:00: the inlet is falling. The database hosts remain online.' : critical ? base.detail : 'The upper rack inlet sensor is rising toward the fixture threshold. The database hosts remain online.',
      nextStep: time >= 120 ? 'Watch the inlet return below 28 °C, then confirm the cause of the obstruction.' : base.nextStep });
  }
  if (time >= 50 && time < 170) incidents.push({ ...fixture('network'), reading: `${loss.toFixed(1)}% loss · policy > 1%` });
  if (time >= 95 && time < 200) {
    const base = fixture('power'), installing = time >= 180;
    incidents.push({ ...base, reading: installing ? 'Replacement PSU installing · PSU 1 online' : base.reading, detail: installing ? 'A technician is installing the replacement power supply; the host still runs on PSU 1.' : base.detail });
  }
  return incidents;
}

/** The live datacenter feed: `advance` it by scene seconds and read `snapshot()` when `revision` changed. */
export interface DatacenterLive {
  /** Seconds since the feed started. */
  readonly time: number;
  /** Increases whenever the snapshot changed. */
  readonly revision: number;
  advance(seconds: number): void;
  snapshot(): DatacenterFacilityState;
}

/**
 * Creates the live feed `startAt` seconds into its cycle (default 60: the inlet of Rack A02 is critical and the uplink of
 * Rack A04 is losing packets, so the first view shows open incidents that then evolve).
 */
export function createDatacenterLive(seed = 12, startAt = 60): DatacenterLive {
  const random = seeded(seed);
  const baseline = new Map(datacenterRecords.map(record => [record.id, record]));
  let records: DatacenterRecord[] = datacenterRecords.map(record => ({ ...record, ...(record.id === 'rack-a02' ? { inlet: hotInlet(0), load: 72 } : {}) }));
  let time = 0, stepped = 0, revision = 0, history: number[] = [], incidents: DatacenterIncident[] = [], cached: DatacenterFacilityState | null = null;
  const total = () => records.reduce((sum, rack) => sum + rack.power, 0);
  /** One simulated second: CPU drifts, power and inlet follow, the incidents follow their racks. */
  const step = () => {
    stepped++;
    const cycle = stepped % DATACENTER_CYCLE_SECONDS, loss = 1.2 + 1.9 * Math.abs(Math.sin(stepped / 9));
    records = records.map(record => {
      const base = baseline.get(record.id)!;
      // The database cluster works harder while it overheats; everything else drifts around its baseline.
      const target = record.id === 'rack-a02' ? (cycle < 130 ? 88 : 66) : base.load;
      const load = clamp(record.load + (target - record.load) * .08 + (random() - .5) * 3, 25, 97);
      const power = base.power * (.7 + .3 * load / Math.max(base.load, 1)) * (record.id === 'rack-b03' && cycle >= 95 && cycle < 200 ? .96 : 1);
      const inlet = record.id === 'rack-a02' ? hotInlet(cycle) + (random() - .5) * .1 : clamp(base.inlet + .02 * (load - base.load) + (random() - .5) * .2, 18, 29.5);
      return { ...record, load: Math.round(load * 10) / 10, power: Math.round(power * 100) / 100, inlet: Math.round(inlet * 10) / 10 };
    });
    incidents = incidentsAt(cycle, records.find(record => record.id === 'rack-a02')!.inlet, loss);
    if (stepped % HISTORY_STEP === 0 || !history.length) history = [...history, total()].slice(-HISTORY_SIZE);
    revision++; cached = null;
  };
  step();
  while (stepped < startAt) step();
  time = stepped;
  return {
    get time() { return time; },
    get revision() { return revision; },
    advance(seconds) {
      if (!(seconds > 0)) return;
      time += seconds;
      while (stepped < Math.floor(time)) step();
    },
    snapshot() {
      cached ??= { mode: 'live', records, incidents, history: history.length > 1 ? history : [history[0], history[0]], historyLabel: 'Rack load over the last minute, sampled every 5 seconds' };
      return cached;
    },
  };
}
