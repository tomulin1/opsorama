import { describe, expect, it } from 'vitest';
import { createSceneStore, DEFAULT_SETTINGS } from '@opsorama/core';
import { settingsChange, viewSettings } from '../packages/scene-builder/src/view-settings';

describe('scene builder viewport settings', () => {
  it('return a setting the document no longer has to its default, because configure merges', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: [] });
    const dark = viewSettings({ theme: 'midnight', lighting: 'night', labels: false, grid: true }, false);
    store.configure(settingsChange({}, dark));
    expect(store.getSnapshot().settings).toMatchObject({ theme: 'midnight', lighting: 'night', labels: false, grid: true });

    // Choosing the default again unsets the setting in the document (the inspector writes no default values).
    const light = viewSettings({ lighting: 'night' }, false);
    const merged = createSceneStore({ schemaVersion: 1, nodes: [] }, dark);
    merged.configure(light);
    expect(merged.getSnapshot().settings.theme).toBe('midnight');
    store.configure(settingsChange(dark, light));
    expect(store.getSnapshot().settings).toMatchObject({ theme: DEFAULT_SETTINGS.theme, lighting: 'night', labels: DEFAULT_SETTINGS.labels, grid: DEFAULT_SETTINGS.grid });
    store.dispose(); merged.dispose();
  });

  it('show the scene as saved, except motion only while previewed and no framing on select', () => {
    expect(viewSettings({}, false)).toEqual({ motion: false, camera: { frameOnSelect: false } });
    expect(viewSettings({ grid: true, shadows: false, motion: true }, true)).toMatchObject({ grid: true, shadows: false, motion: true });
    expect(viewSettings({ motion: true }, false).motion).toBe(false);
  });
});
