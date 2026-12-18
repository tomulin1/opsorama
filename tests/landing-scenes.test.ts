import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createLandingScene, LANDING_SCENE_IMAGES } from '../apps/site/src/features/landing/scenes';
import { locationCode } from '../apps/site/src/features/warehouse/model';
import { datacenterPlugins } from '../apps/site/examples/datacenter-facility';
import { exampleAssets } from '../apps/site/examples/appearance';
import { officePlugins } from '../apps/site/src/features/office/scene';
import { DEFAULT_ZOOM as WAREHOUSE_ZOOM, warehousePlugins } from '../apps/site/src/features/warehouse/scene';
import { actorActions } from '../apps/site/src/features/cutoff/ring';

describe('home page scenes', () => {
  it('opens the game with the forklift commanded, and its commands reach the running shift', () => {
    const scene = createLandingScene('cutoff'), commands = scene.commands!;
    expect(commands.initialActor).toBe('forklift');
    expect(scene.store.getSnapshot().selection?.nodeId).toBe('forklift');
    expect(scene.store.getSnapshot().settings.camera.frameOnSelect).toBe(false);
    const forklift = commands.view().actors.find(actor => actor.id === 'forklift')!;
    const ring = actorActions(forklift, commands.view(), commands.game, run => run(), { picking: false, available: true, toggle: () => {} });
    expect(ring.map(action => action.id)).toEqual(['auto', 'move']);
    expect(ring.find(action => action.id === 'auto')?.pressed).toBe(true);
    // Auto switches the forklift's assist off in the game; the panels read it once the records are published again.
    ring.find(action => action.id === 'auto')!.onSelect!();
    commands.refresh();
    expect(commands.view().actors.find(actor => actor.id === 'forklift')?.assist).toBe(false);
    expect(scene.metrics?.dark).toBe(true);
    scene.dispose();
  });

  it('opens the distribution centre with rack bay A05-07-L selected, so its inspector shows, and the camera kept on the overview', () => {
    const scene = createLandingScene('warehouse'), { selection, settings } = scene.store.getSnapshot();
    expect(locationCode('A05', 6, 'L')).toBe('A05-07-L');
    expect(selection?.nodeId).toBe('rack:A05:6:L');
    expect(settings.camera.frameOnSelect).toBe(false);
    expect(scene.side).toBeDefined();
    scene.dispose();
  });

  it('gives the dashboards their right-hand panels and makes clickable only the top panels that open them, as in the examples', () => {
    const opens = { shop: ['shoppers'], warehouse: ['putaway'], datacenter: ['inlet', 'alerts'] } as const;
    for (const [id, ids] of Object.entries(opens) as [keyof typeof opens, readonly string[]][]) {
      const scene = createLandingScene(id);
      expect(Object.keys(scene.side!.metrics)).toEqual(ids);
      const action = { label: 'test', onActivate: () => {} };
      const metrics = scene.metrics!.read(Object.fromEntries(ids.map(metric => [metric, action])));
      expect(metrics.filter(metric => metric.action).map(metric => metric.id)).toEqual(ids);
      scene.dispose();
    }
    expect(createLandingScene('cutoff').side).toBeUndefined();
  });

  it('starts every scene two zoom steps closer than its example', () => {
    const scene = createLandingScene('warehouse');
    expect(scene.zoom).toBeCloseTo(WAREHOUSE_ZOOM + .4);
    expect(scene.store.getSnapshot().settings.zoom).toBeCloseTo(WAREHOUSE_ZOOM + .4);
    scene.dispose();
  });

  it.each([
    ['warehouse', warehousePlugins, 'daylight'],
    ['datacenter', datacenterPlugins, 'overcast'],
    ['office', officePlugins, 'daylight'],
  ] as const)('uses the %s example lighting and mounted effects on the home page', (id, plugins, lighting) => {
    const scene = createLandingScene(id);
    expect(scene.assets).toBe(exampleAssets);
    expect(scene.plugins).toBe(plugins);
    expect(scene.store.getSnapshot().settings).toMatchObject({ lighting, ambientOcclusion: true });
    scene.dispose();
  });

  it('has a captured image behind every scene', () => {
    for (const path of Object.values(LANDING_SCENE_IMAGES)) expect(existsSync(new URL(`../apps/site/public${path}`, import.meta.url)), path).toBe(true);
  });

  it('gives the dashboards light panels, without actions unless the home page passes them', () => {
    for (const id of ['shop', 'warehouse', 'datacenter'] as const) {
      const scene = createLandingScene(id), metrics = scene.metrics!.read({});
      expect(metrics).toHaveLength(4);
      expect(metrics.every(metric => metric.action === undefined)).toBe(true);
      expect(scene.metrics!.dark).toBeFalsy();
      expect(scene.commands).toBeUndefined();
      scene.dispose();
    }
  });
});
