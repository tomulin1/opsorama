import { describe, expect, it } from 'vitest';
import { createSceneStore, DEFAULT_SETTINGS } from '@opsorama/core';
import { settingsChange, viewSettings } from '../packages/scene-builder/src/view-settings';

describe('scene builder viewport settings', () => {
  it('return a setting the document no longer has to its default, because configure merges', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: [] });
    const dark = viewSettings({ theme: 'midnight', lighting: 'night', labels: false }, 0.5, false);
    store.configure(settingsChange({}, dark));
    expect(store.getSnapshot().settings).toMatchObject({ theme: 'midnight', lighting: 'night', labels: false, grid: true });

    // Choosing the default again unsets the setting in the document (the inspector writes no default values).
    const light = viewSettings({ lighting: 'night' }, 0.5, false);
    const merged = createSceneStore({ schemaVersion: 1, nodes: [] }, dark);
    merged.configure(light);
    expect(merged.getSnapshot().settings.theme).toBe('midnight');
    store.configure(settingsChange(dark, light));
    expect(store.getSnapshot().settings).toMatchObject({ theme: DEFAULT_SETTINGS.theme, lighting: 'night', labels: DEFAULT_SETTINGS.labels });
    store.dispose(); merged.dispose();
  });

  it('keep the editor view choices: the grid while snapping, motion off unless previewed, no framing on select', () => {
    expect(viewSettings({}, 0, false)).toMatchObject({ grid: false, motion: false, camera: { frameOnSelect: false } });
    expect(viewSettings({ grid: true, motion: true }, 0, true)).toMatchObject({ grid: true, motion: true });
    expect(viewSettings({}, 0.25, false).grid).toBe(true);
  });
});
