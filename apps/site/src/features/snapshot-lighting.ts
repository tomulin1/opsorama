import type { LightingPreset, SceneStore } from '@opsorama/core';
import type { DataSource } from '@opsorama/core/data';

/** Illustrative local HH:MM on the dashboard clock, independent of the viewer's time zone. */
export function snapshotLighting(time: string): LightingPreset {
  const hour = Number(time.slice(0, 2));
  if (hour < 6 || hour >= 21) return 'night';
  if (hour < 8) return 'overcast';
  return hour < 18 ? 'daylight' : 'dusk';
}

export function applySnapshotLighting(store: SceneStore, time: string) {
  const lighting = snapshotLighting(time);
  if (store.getSnapshot().settings.lighting !== lighting) store.configure({ lighting });
}

/** Follow both scenario switches and simulated minutes, without extra writes inside a lighting period. */
export function followSnapshotLighting(store: SceneStore, source: DataSource<{ time: string }>) {
  const update = () => {
    const snapshot = source.getSnapshot().value;
    if (snapshot) applySnapshotLighting(store, snapshot.time);
  };
  update();
  return source.subscribe(update);
}
