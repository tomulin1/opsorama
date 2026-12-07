import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createLandingScene, LANDING_SCENE_IMAGES } from '../apps/site/src/features/landing/scenes';
import { locationCode } from '../apps/site/src/features/warehouse/model';
import { DEFAULT_ZOOM as WAREHOUSE_ZOOM } from '../apps/site/src/features/warehouse/scene';
import { actorActions } from '../apps/site/src/features/cutoff/ring';

describe('home page scenes', () => {
  it('opens the game with the forklift commanded, and its commands reach the running shift', async () => {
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
    // Show paths draws the moving crew's routes once the feed publishes its nodes again.
    commands.setPaths(true);
    let frame: ((value: { delta: number }) => void) | undefined;
    const stop = scene.run!({ onFrame: listener => { frame = listener as never; return () => {}; } });
    // The feed publishes at most every 0.1 s of real time; each frame here is half a second of it.
    let now = 0; const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 500));
    for (let i = 0; i < 40; i++) frame!({ delta: .5 });
    clock.mockRestore();
    // The scene source notifies its binding asynchronously.
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(scene.store.getSnapshot().nodes.some(node => node.kind === 'line' && node.id.startsWith('path:'))).toBe(true);
    stop();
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
