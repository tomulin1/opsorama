import { DEFAULT_SETTINGS, type SceneSettingsPatch } from '@opsorama/core';

/** Settings the viewport draws with: the document's, plus the editor's view choices, which are never saved. */
export function viewSettings(settings: SceneSettingsPatch, gridStep: number, motion: boolean): SceneSettingsPatch {
  return { ...settings, grid: settings.grid || gridStep > 0, motion, camera: { ...settings.camera, frameOnSelect: false } };
}

/**
 * The patch that takes the viewport from the settings it was last configured with to `next`. `SceneStore.configure` merges,
 * so a setting the document no longer has (an `unset`, such as choosing the default theme again) is sent as its default;
 * otherwise the viewport would keep the old value.
 */
export function settingsChange(previous: SceneSettingsPatch, next: SceneSettingsPatch): SceneSettingsPatch {
  const patch: Record<string, unknown> = { ...next };
  for (const key of Object.keys(previous)) if (!(key in next)) patch[key] = DEFAULT_SETTINGS[key as keyof typeof DEFAULT_SETTINGS];
  return patch as SceneSettingsPatch;
}
