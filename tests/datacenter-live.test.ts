import { describe, expect, it } from 'vitest';
import { applyDatacenterState, datacenterSnapshot, makeDatacenterStore, rackState, setDatacenterRoom } from '../apps/site/examples/datacenter-data';
import { createDatacenterLive, DATACENTER_CYCLE_SECONDS } from '../apps/site/examples/datacenter-live';
import { datacenterHudMetrics } from '../apps/site/src/features/datacenter/metrics';

const noAction = { label: '', onActivate: () => {} };
const actions = { cpu: noAction, load: noAction, inlet: noAction, alerts: noAction };
/** The live feed at `seconds` into its cycle (it starts 60 seconds in). */
function at(seconds: number) {
  const live = createDatacenterLive(12, 0);
  live.advance(seconds);
  return live.snapshot();
}
const open = (seconds: number) => at(seconds).incidents.map(incident => `${incident.id}:${incident.severity}`);

describe('datacenter live feed', () => {
  it('plays the incident cycle: the thermal alert escalates and closes, the uplink and PSU alerts open and close', () => {
    expect(open(5)).toEqual([]);
    expect(open(30)).toEqual(['thermal:warning']);
    expect(open(60)).toEqual(['thermal:critical', 'network:warning']);
    expect(open(100)).toEqual(['thermal:critical', 'network:warning', 'power:warning']);
    expect(open(160)).toEqual(['network:warning', 'power:warning']);
    expect(at(185).incidents.find(incident => incident.id === 'power')!.reading).toMatch(/Replacement PSU installing/);
    expect(open(210)).toEqual([]);
    expect(open(DATACENTER_CYCLE_SECONDS + 60)).toEqual(['thermal:critical', 'network:warning']);
  });

  it('starts mid-incident, is deterministic per seed and changes its readings every second', () => {
    const live = createDatacenterLive(), first = live.snapshot();
    expect(first.incidents.map(incident => incident.id)).toEqual(['thermal', 'network']);
    expect(createDatacenterLive().snapshot()).toEqual(first);
    const revision = live.revision;
    live.advance(.5);
    expect(live.revision).toBe(revision);
    live.advance(.5);
    expect(live.revision).toBe(revision + 1);
    expect(live.snapshot().records).not.toEqual(first.records);
    expect(live.snapshot().records).toHaveLength(first.records.length);
    live.advance(0); live.advance(-1);
    expect(live.revision).toBe(revision + 1);
  });

  it('keeps readings plausible and the load history at one minute', () => {
    const live = createDatacenterLive(3, 0);
    for (let second = 0; second < DATACENTER_CYCLE_SECONDS; second++) {
      live.advance(1);
      for (const record of live.snapshot().records) {
        expect(record.load).toBeGreaterThanOrEqual(25); expect(record.load).toBeLessThanOrEqual(97);
        expect(record.inlet).toBeGreaterThan(17); expect(record.inlet).toBeLessThan(36);
        expect(record.power).toBeGreaterThan(0);
      }
    }
    expect(live.snapshot().history).toHaveLength(12);
  });

  it('drives the HUD metrics: alert counts and tones follow the open incidents', () => {
    const metrics = (seconds: number) => Object.fromEntries(datacenterHudMetrics(at(seconds), actions).map(metric => [metric.id, metric]));
    expect(metrics(60).alerts).toMatchObject({ value: 2, tone: 'critical', comparison: '1 critical · 1 warning' });
    expect(metrics(160).alerts).toMatchObject({ value: 2, tone: 'warning', comparison: '2 warning' });
    expect(metrics(210).alerts).toMatchObject({ value: 0, tone: 'success', comparison: 'All recovered' });
    expect(metrics(60).inlet.tone).toBe('critical');
    expect(metrics(210).inlet.tone).toBe('success');
    expect(Object.fromEntries(datacenterHudMetrics(datacenterSnapshot('incident'), actions).map(metric => [metric.id, metric])).alerts).toMatchObject({ value: 3, comparison: '1 critical · 2 warning' });
  });
});

describe('applyDatacenterState', () => {
  it('updates rack and hall states and alert pins in one commit, keeping the room focus', () => {
    const store = makeDatacenterStore();
    setDatacenterRoom(store, 'hall-01');
    const variant = store.getSnapshot().nodes.find(node => node.id === 'rack-a02');
    let commits = 0; store.subscribe(() => { commits++; });
    applyDatacenterState(store, at(30));
    expect(commits).toBe(1);
    const node = (id: string) => store.getSnapshot().nodes.find(value => value.id === id);
    expect(node('rack-a02')).toMatchObject({ state: 'warning', variant: variant!.kind === 'asset' ? variant!.variant : undefined });
    expect(node('hall-01')!.state).toBe('warning');
    expect(store.getSnapshot().nodes.filter(value => value.id.startsWith('alert-')).map(value => value.id)).toEqual(['alert-thermal']);
    expect(node('alert-thermal')).toMatchObject({ state: 'warning', detail: expect.stringMatching(/°C · policy > 30 °C/) });
    applyDatacenterState(store, at(210));
    expect(store.getSnapshot().nodes.some(value => value.id.startsWith('alert-'))).toBe(false);
    expect(node('rack-a02')!.state).toBe('normal');
    // The same state again changes nothing.
    const before = commits; applyDatacenterState(store, at(210));
    expect(commits).toBe(before);
    expect(rackState(at(100), 'rack-b03')).toBe('warning');
  });
});
