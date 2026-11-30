import { describe, expect, it } from 'vitest';
import { validateScene, type SceneNode } from '@opsorama/core';
import { assetValidator } from '@opsorama/three';
import { catalogAssets } from '@opsorama/objects';
import { addMinutes, liveAquatics, liveWarehouse, AQUATICS_LIVE_CYCLE, WAREHOUSE_LIVE_CYCLE } from '../apps/site/src/features/example-live';
import { SCENARIOS as WAREHOUSE, chilledState } from '../apps/site/src/features/warehouse/model';
import { warehouseNodes } from '../apps/site/src/features/warehouse/scene';
import { SCENARIOS as AQUATICS, aquaticsNodes, waterState } from '../apps/site/src/features/aquatics/model';

describe('live example readings', () => {
  it('adds minutes to a clock across midnight', () => {
    expect(addMinutes('14:08', 7)).toBe('14:15');
    expect(addMinutes('23:58', 5)).toBe('00:03');
  });

  it('plays the chilled chamber door story on the distribution centre', () => {
    const base = WAREHOUSE.dispatch, at = (seconds: number) => liveWarehouse(base, seconds);
    expect(at(0).chilled).toMatchObject({ doorOpenMinutes: 12 });
    expect(chilledState(at(0))).toBe('critical');
    expect(at(30).chilled.doorOpenMinutes).toBe(15);
    expect(at(60).chilled.doorOpenMinutes).toBe(0);
    expect(chilledState(at(110))).toBe('normal');
    expect(at(140).chilled.doorOpenMinutes).toBe(3);
    expect(chilledState(at(150))).toBe('warning');
    expect(chilledState(at(195))).toBe('normal');
    expect(at(160).events.slice(0, 4).map(event => event.text)).toEqual([
      'Chilled chamber door closed after the pallet run', expect.stringMatching(/^Chilled chamber warming/), 'Chilled chamber door open for a pallet run', 'Chilled chamber door closed by the team leader',
    ]);
    expect(at(160).events.slice(4)).toEqual(base.events);
    expect(at(60).time).toBe(addMinutes(base.time, 6));
    expect(at(600).picking.linesPicked).toBeGreaterThan(base.picking.linesPicked);
    expect(at(1e6).picking.linesPicked).toBe(base.picking.linesPlanned);
    // The next cycle starts from a closed door at the setpoint and runs only the pallet run.
    expect(at(WAREHOUSE_LIVE_CYCLE + 10).chilled.doorOpenMinutes).toBe(0);
    expect(chilledState(at(WAREHOUSE_LIVE_CYCLE + 10))).toBe('normal');
    expect(liveWarehouse(WAREHOUSE.inbound, 30).chilled.doorOpenMinutes).toBe(0);
  });

  it('lets the teaching pool chlorine fall, alarm and recover after dosing', () => {
    const base = AQUATICS.afternoon, at = (seconds: number) => liveAquatics(base, seconds);
    expect(at(0).water.teaching.chlorine).toBe(base.water.teaching.chlorine);
    expect(waterState(at(70).water.teaching)).toBe('warning');
    expect(waterState(at(105).water.teaching)).toBe('critical');
    expect(waterState(at(175).water.teaching)).not.toBe('critical');
    expect(waterState(at(AQUATICS_LIVE_CYCLE + 10).water.teaching)).toBe(waterState(at(10).water.teaching));
    expect(Math.abs(at(50).water.main.temperature - base.water.main.temperature)).toBeLessThanOrEqual(.11);
    expect(liveAquatics(AQUATICS.closed, 120).water).toEqual(AQUATICS.closed.water);
  });

  it('keeps the live snapshots mappable to valid scenes', () => {
    const errors = (nodes: SceneNode[]) => validateScene({ schemaVersion: 1, nodes }, { validateAsset: assetValidator(catalogAssets) }).filter(problem => problem.severity === 'error');
    for (const seconds of [0, 60, 140, 190]) expect(errors(warehouseNodes(liveWarehouse(WAREHOUSE.dispatch, seconds)))).toEqual([]);
    for (const seconds of [0, 105, 175]) expect(errors(aquaticsNodes(liveAquatics(AQUATICS.afternoon, seconds)))).toEqual([]);
  });
});
