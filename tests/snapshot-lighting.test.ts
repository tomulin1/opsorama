import { describe, expect, it } from 'vitest';
import { createSceneStore } from '@opsorama/core';
import { pushSource } from '@opsorama/core/data';
import { followSnapshotLighting, snapshotLighting } from '../apps/site/src/features/snapshot-lighting';
import { liveAquatics, liveWarehouse, SECONDS_PER_MINUTE } from '../apps/site/src/features/example-live';
import { SCENARIOS as pools, applyAquaticsSnapshot, createAquaticsStore } from '../apps/site/src/features/aquatics/model';
import { SCENARIOS as warehouse } from '../apps/site/src/features/warehouse/model';
import { applyWarehouseSnapshot, createWarehouseStore } from '../apps/site/src/features/warehouse/scene';
import { SCENARIOS as farm } from '../apps/site/src/features/farm/model';
import { applyFarmSnapshot, createFarmStore } from '../apps/site/src/features/farm/scene';
import { SCENARIOS as office } from '../apps/site/src/features/office/model';
import { applyOfficeSnapshot, createOfficeStore } from '../apps/site/src/features/office/scene';
import { createEcommerceSimulation, createEcommerceStore } from '../apps/site/src/features/ecommerce/simulation';
import { createFeedSources, publishFeed } from '../apps/site/src/features/ecommerce/feed-sources';

describe('mock snapshot lighting', () => {
  it('uses the displayed clock, including overnight rollover', () => {
    expect(['05:59', '06:00', '07:59', '08:00', '17:59', '18:00', '20:59', '21:00', '23:59', '00:00'].map(snapshotLighting))
      .toEqual(['night', 'overcast', 'overcast', 'daylight', 'daylight', 'dusk', 'dusk', 'night', 'night', 'night']);
  });

  it('follows the moving warehouse and pool clocks even without a scenario switch', () => {
    const hall = createWarehouseStore('night'), pool = createAquaticsStore('closed');
    expect(hall.getSnapshot().settings.lighting).toBe('night');
    expect(pool.getSnapshot().settings.lighting).toBe('night');
    applyWarehouseSnapshot(hall, warehouse.inbound);
    applyAquaticsSnapshot(pool, pools.morning);
    expect(hall.getSnapshot().settings.lighting).toBe('overcast');
    expect(pool.getSnapshot().settings.lighting).toBe('overcast');
    applyWarehouseSnapshot(hall, liveWarehouse(warehouse.inbound, 80 * SECONDS_PER_MINUTE));
    applyAquaticsSnapshot(pool, liveAquatics(pools.afternoon, 80 * SECONDS_PER_MINUTE));
    expect(hall.getSnapshot().settings.lighting).toBe('daylight');
    expect(pool.getSnapshot().settings.lighting).toBe('dusk');
    hall.dispose();
    pool.dispose();
  });

  it('keeps independent graphics settings through farm and office snapshots', () => {
    const field = createFarmStore('morning'), desks = createOfficeStore('release');
    expect(field.getSnapshot().settings.lighting).toBe('overcast');
    field.configure({ quality: 'low', ambientOcclusion: false, zoom: 2 });
    for (const snapshot of [farm.harvest, farm.heat]) {
      applyFarmSnapshot(field, snapshot);
      expect(field.getSnapshot().settings).toMatchObject({ lighting: 'daylight', quality: 'low', ambientOcclusion: false, zoom: 2 });
    }
    for (const snapshot of Object.values(office)) {
      applyOfficeSnapshot(desks, snapshot);
      expect(desks.getSnapshot().settings.lighting).toBe('daylight');
    }
    field.dispose();
    desks.dispose();
  });

  it('follows the shop feed when starting and replacing a simulation', async () => {
    const night = createEcommerceSimulation('night'), day = createEcommerceSimulation('steady');
    const store = createEcommerceStore('night', night), sources = createFeedSources(night);
    expect(store.getSnapshot().settings.lighting).toBe('night');
    const stop = followSnapshotLighting(store, sources.records);
    publishFeed(day, sources);
    await Promise.resolve();
    expect(store.getSnapshot().settings.lighting).toBe('daylight');
    stop();
    sources.scene.dispose();
    sources.records.dispose();
    night.dispose();
    day.dispose();
    store.dispose();
  });

  it('writes only at period changes and unsubscribes on cleanup', async () => {
    const source = pushSource({ initial: { time: '17:58' } }), store = createSceneStore();
    const stop = followSnapshotLighting(store, source);
    const start = store.getSnapshot().revision;
    for (const time of ['17:59', '18:00', '18:01']) {
      source.publish({ time });
      await Promise.resolve();
    }
    expect(store.getSnapshot().settings.lighting).toBe('dusk');
    expect(store.getSnapshot().revision).toBe(start + 1);
    stop();
    source.publish({ time: '23:00' });
    await Promise.resolve();
    expect(store.getSnapshot().settings.lighting).toBe('dusk');
    source.dispose();
    store.dispose();
  });
});
