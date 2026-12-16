import { describe, expect, it } from 'vitest';
import { interiorAreas, isWithinInteriorArea } from '@opsorama/core';
import { makeLogisticsStore, updateLogistics } from '../apps/site/examples/logistics-data';
import { makeWarehouseObjectsStore, updateWarehouseObjects } from '../apps/site/examples/warehouse-objects-data';
import { createMoveModeSession } from '../apps/site/examples/move-mode-data';
import { makeSiteEnergyStore } from '../apps/site/examples/site-energy-data';
import { makeLightingStore, DEFAULT_LIGHTING_DATA } from '../apps/site/examples/lighting-data';
import { createPerformanceStore } from '../apps/site/src/features/performance/model';
import { createRestaurantStore } from '../apps/site/src/features/restaurant/model';
import { createAquaticsStore } from '../apps/site/src/features/aquatics/model';
import { createFarmStore } from '../apps/site/src/features/farm/scene';

describe('example graphics', () => {
  it('uses the intended lighting and keeps the performance baseline opt-in', () => {
    const views = [
      [createFarmStore(), 'daylight', 'balanced'],
      [createRestaurantStore(), 'dusk', 'high'],
      [createAquaticsStore(), 'daylight', 'high'],
      [makeLightingStore(DEFAULT_LIGHTING_DATA), 'studio', 'high'],
    ] as const;
    for (const [view, lighting, quality] of views) {
      expect(view.getSnapshot().settings).toMatchObject({ lighting, quality, ambientOcclusion: true });
      view.dispose();
    }
    const baseline = createPerformanceStore('baseline');
    expect(baseline.getSnapshot().settings.ambientOcclusion).toBe(false);
    baseline.dispose();
  });

  it('keeps graphics choices when a fixture updates and isolates other mounts', () => {
    const logistics = makeLogisticsStore(), hall = makeWarehouseObjectsStore();
    logistics.configure({ quality: 'low', ambientOcclusion: false });
    updateLogistics(logistics, true, true);
    hall.configure({ roomReflections: false, contactShadows: false });
    updateWarehouseObjects(hall, { midnight: true, wrapperStopped: true });
    expect(logistics.getSnapshot().settings).toMatchObject({ quality: 'low', ambientOcclusion: false, theme: 'midnight' });
    expect(hall.getSnapshot().settings).toMatchObject({ ambientOcclusion: true, contactShadows: false, roomReflections: false });
    logistics.dispose();
    hall.dispose();
  });

  it('keeps warehouse equipment at floor height and the floor outside handling and picking', () => {
    const move = createMoveModeSession(), warehouse = makeWarehouseObjectsStore();
    for (const store of [move.store, warehouse]) {
      const { nodes } = store.getSnapshot(), areas = interiorAreas(nodes);
      expect(nodes.find(node => node.id === 'hall-floor')).toMatchObject({ kind: 'asset', asset: 'floor', selectable: false, interior: true });
      const rack = nodes.find(node => node.kind === 'asset' && node.asset === 'pallet-rack')!;
      expect(rack.position![1]).toBe(0);
      expect(isWithinInteriorArea(rack.position!, areas)).toBe(true);
    }
    const yard = makeSiteEnergyStore();
    expect(yard.getSnapshot().settings.camera.overview).toBe('bounds');
    yard.dispose();
    move.dispose();
    warehouse.dispose();
  });
});
