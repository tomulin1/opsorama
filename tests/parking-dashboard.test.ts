import { describe, expect, it } from 'vitest';
import { validateScene, type AssetNode, type SceneNode } from '@opsorama/core';
import { assetValidator } from '@opsorama/three';
import { PARKING_BAY, catalogAssets } from '@opsorama/objects';
import { liveParking, PARKING_LIVE_CYCLE, PARKING_LIVE_EVENTS } from '../apps/site/src/features/example-live';
import { BAY_IDS, SCENARIOS, arrivalRoute, entryQueuePlate, ZONE_BAYS, activeReservation, applyParkingSnapshot, bayPosition, bayState, bayStatus, createParkingStore, parkingMetrics, parkingNodes, signText, zoneCounts, type ParkingScenario } from '../apps/site/src/features/parking/model';

const asset = (nodes: readonly SceneNode[], id: string) => nodes.find(node => node.id === id) as AssetNode;
const scenarios = Object.keys(SCENARIOS) as ParkingScenario[];
const errors = (nodes: SceneNode[]) => validateScene({ schemaVersion: 1, nodes }, { validateAsset: assetValidator(catalogAssets) }).filter(problem => problem.severity === 'error');
const bay = (scenario: ParkingScenario, id: string) => SCENARIOS[scenario].bays.find(record => record.id === id)!;

describe('car park dashboard model', () => {
  it('builds valid scenes for every snapshot and replaces them without stale cars or locks', () => {
    const store = createParkingStore('morning');
    for (const scenario of [...scenarios, 'morning'] as const) {
      const snapshot = SCENARIOS[scenario], nodes = parkingNodes(snapshot);
      expect(errors(nodes), scenario).toEqual([]);
      applyParkingSnapshot(store, snapshot);
      const current = store.getSnapshot().nodes;
      expect(current.filter(node => node.id.startsWith('car:') && node.id !== 'car:searching'), scenario).toHaveLength(snapshot.bays.filter(record => record.occupant).length);
      expect(current.filter(node => node.id.startsWith('lock:')), scenario).toHaveLength(ZONE_BAYS.B);
      for (const node of current) if (node.attachment) expect(current.some(other => other.id === node.attachment!.nodeId), node.id).toBe(true);
    }
    store.dispose();
  });

  it('lays the bays out in rows 2.5 m apart without overlaps, one per id', () => {
    expect(BAY_IDS).toHaveLength(42);
    const positions = BAY_IDS.map(bayPosition);
    for (let i = 0; i < positions.length; i++) for (let k = i + 1; k < positions.length; k++) {
      const [a, b] = [positions[i], positions[k]];
      // Rows run along x; the rapid-charging column (zone E) runs along z, so its bays are 2.5 m apart in z.
      const along = BAY_IDS[i][0] === 'E' && BAY_IDS[k][0] === 'E' ? Math.abs(a[2] - b[2]) >= PARKING_BAY.width - 1e-6 : Math.abs(a[0] - b[0]) >= PARKING_BAY.width - 1e-6 || Math.abs(a[2] - b[2]) >= PARKING_BAY.depth;
      expect(along || Math.abs(a[0] - b[0]) >= PARKING_BAY.depth, `${BAY_IDS[i]} ${BAY_IDS[k]}`).toBe(true);
    }
    const nodes = parkingNodes(SCENARIOS.midday);
    expect(asset(nodes, 'bay:A09').variant).toBe('accessible'); expect(asset(nodes, 'bay:B01').variant).toBe('reserved'); expect(asset(nodes, 'bay:D01').variant).toBe('ev'); expect(asset(nodes, 'bay:E01').variant).toBe('ev');
  });

  it('maps occupancy, bookings and alerts to the bay lamp, the lock and the charger', () => {
    const midday = SCENARIOS.midday, nodes = parkingNodes(midday);
    expect(bayState(midday, bay('midday', 'A07'))).toBe('warning');
    expect(bayState(midday, bay('midday', 'B04'))).toBe('critical');
    expect(bayStatus(midday, bay('midday', 'B03'))).toBe('held'); expect(bayState(midday, bay('midday', 'B03'))).toBe('inactive');
    expect(asset(nodes, 'lock:B03').variant).toBe('raised'); expect(asset(nodes, 'lock:B01').variant).toBe('lowered');
    // A no-show and a cancellation release the bay.
    expect(bayStatus(midday, bay('midday', 'B07'))).toBe('free'); expect(bayStatus(midday, bay('midday', 'B09'))).toBe('free');
    expect(asset(nodes, 'charger:D02').state).toBe('warning'); expect(asset(nodes, 'charger:D01').state).toBe('busy'); expect(asset(nodes, 'charger:D06').state).toBe('inactive');
    expect(asset(nodes, 'charger:E01')).toMatchObject({ asset: 'rapid-charger', state: 'busy' }); expect(asset(nodes, 'charger:E03').state).toBe('warning'); expect(asset(nodes, 'charger:E04').state).toBe('inactive');
    expect(asset(nodes, 'charger:D01').asset).toBe('ev-charger');
    expect(bayState(midday, bay('midday', 'C10'))).toBe('inactive'); expect(nodes.some(node => node.id === 'cone:C10')).toBe(true);
    expect(asset(nodes, 'pay:P2').state).toBe('warning'); expect(asset(nodes, 'car:A07').attachment).toEqual({ nodeId: 'bay:A07', anchor: 'vehicle' });
    expect(activeReservation(midday, 'B04')?.id).toBe('R-2104');
  });

  it('derives metrics and the guidance sign from the same snapshot', () => {
    for (const scenario of scenarios) {
      const snapshot = SCENARIOS[scenario], metrics = parkingMetrics(snapshot);
      expect(metrics.occupied + metrics.free + metrics.held + metrics.closed, scenario).toBe(metrics.total);
      expect(metrics.occupied).toBe(snapshot.bays.filter(record => record.occupant).length);
      const lines = signText(snapshot).split('\n');
      expect(lines).toHaveLength(5);
      lines.forEach((line, i) => { const free = zoneCounts(snapshot, 'ABCDE'[i] as 'A').free; expect(line.trim().endsWith(free ? String(free) : 'FULL'), line).toBe(true); });
    }
    expect(parkingMetrics(SCENARIOS.midday)).toMatchObject({ late: 1, noShows: 1, closed: 1 });
    expect(parkingMetrics(SCENARIOS.midday).alerts).toBeGreaterThanOrEqual(5);
    expect(parkingNodes(SCENARIOS.midday).some(node => node.id === 'car:searching')).toBe(true);
    expect(parkingNodes(SCENARIOS.evening).some(node => node.id === 'car:searching')).toBe(false);
  });

  it('lets a waiting car in, parks it and lets it out again in the live feed', () => {
    const base = SCENARIOS.midday, at = (seconds: number) => liveParking(base, seconds), free = parkingMetrics(base).free;
    expect(at(10).bays).toEqual(base.bays);
    expect(parkingMetrics(at(40)).free).toBe(free - 1); expect(at(40).gates.entry.today).toBe(base.gates.entry.today + 1);
    expect(parkingMetrics(at(160)).free).toBe(free); expect(at(160).gates.exit.today).toBe(base.gates.exit.today + 1);
    expect(parkingMetrics(at(PARKING_LIVE_CYCLE + 40)).free).toBe(free - 1);
    expect(at(60).time).toBe('12:36');
    for (const seconds of [0, 25, 40, 150, 160]) expect(errors(parkingNodes(at(seconds)))).toEqual([]);
    // The waiting car drives in along its route and keeps its plate from the queue to the bay and out again.
    const first = entryQueuePlate(base.gates.entry.today), second = entryQueuePlate(base.gates.entry.today + 1);
    expect(parkingNodes(at(10)).some(node => node.id === `queue:entry:${first}`)).toBe(true); expect(at(10).gates.entry.open).toBe(false);
    const driving = parkingNodes(at(25)), mover = asset(driving, `moving:${first}`);
    expect(mover.route?.points[0]).toEqual(arrivalRoute('A05').points[0]); expect(mover.route?.elapsed).toBe(5);
    expect(asset(driving, `queue:entry:${second}`).route?.elapsed).toBe(5); expect(driving.some(node => node.id === `queue:entry:${first}`)).toBe(false);
    expect(at(40).bays.find(record => record.id === 'A05')?.occupant?.plate).toBe(first); expect(at(40).movements).toEqual([{ plate: second, kind: 'advance', elapsed: 20 }]);
    expect(asset(parkingNodes(at(150)), `moving:${first}`).route?.reverseSegments).toBe(1);
    const boom = (seconds: number) => at(seconds).gates;
    expect(boom(PARKING_LIVE_EVENTS.enter + 1).entry.open).toBe(true); expect(boom(PARKING_LIVE_EVENTS.enter + 8).entry.open).toBe(false);
    expect([...Array(40).keys()].map(i => boom(PARKING_LIVE_EVENTS.leave + i).exit.open).filter(Boolean).length).toBe(3);
    // Without a waiting car only the clock runs.
    expect(liveParking(SCENARIOS.evening, 100).bays).toBe(SCENARIOS.evening.bays);
  });
});
