import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { LightingPreset } from '@opsorama/core';
import type { RendererPlugin } from './plugins';
import { lightingLook } from './lighting';

// Keep highlights from the room's panels while leaving the preset in charge of the time of day.
const LIGHT_LEVEL: Record<LightingPreset, number> = {
  studio: 1, daylight: 1, overcast: .8, dusk: .45, night: .16,
};

/** Prefilter once per renderer. The room and the convolution buffers never enter the visible scene. */
function makeRoomMap(renderer: THREE.WebGLRenderer) {
  const room = new RoomEnvironment();
  const generator = new THREE.PMREMGenerator(renderer);
  try {
    return generator.fromScene(room, 0, .1, 100, { size: 64 });
  } finally {
    generator.dispose();
    room.traverse(object => { if (object instanceof THREE.InstancedMesh) object.dispose(); });
    room.dispose();
  }
}

/**
 * Mount-time plugin for soft studio reflections and indirect light on standard and physical materials.
 * The room is synthetic and fixed in world space. It never replaces the visible background or reflects live objects.
 * `intensity` is a unitless multiplier in [0, 1], default .35. Zero disables the effect. The plugin dims the map
 * at dusk, at night and in the midnight theme. It reduces the preset's hemisphere fill to compensate.
 * With roomReflections off or low quality the map is released. Unsupported half-float targets and scenes with an
 * existing environment keep their original lighting. The renderer releases its map when the plugin unmounts.
 */
export function roomEnvironment(intensity = .35): RendererPlugin {
  if (!Number.isFinite(intensity) || intensity < 0 || intensity > 1) {
    throw new Error('roomEnvironment intensity must be a number from 0 to 1. Omit it for .35.');
  }
  return {
    name: 'room-environment',
    setup({ scene, renderer, store, reportError }) {
      if (!intensity || scene.environment || !(renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'))) return;
      const previousIntensity = scene.environmentIntensity;
      // The renderer adds its own lights before building nodes or installing any plugins.
      const fill = scene.children.find(object => object instanceof THREE.HemisphereLight);
      const setFill = (indirect: number) => {
        const { lighting, theme } = store.getSnapshot().settings;
        const preset = lightingLook(lighting, theme).ambient.intensity;
        // The studio map supplies roughly three units of hemisphere fill at full strength.
        if (fill) fill.intensity = Math.max(.15 * preset, preset - 3 * indirect);
      };
      let target: THREE.WebGLCubeRenderTarget | undefined, failed = false;
      const release = () => {
        if (!target) return;
        if (scene.environment === target.texture) {
          scene.environment = null;
          scene.environmentIntensity = previousIntensity;
        }
        target.dispose();
        target = undefined;
        setFill(0);
      };
      let last = '';
      const update = () => {
        const { quality, lighting, theme, sky, fog, roomReflections } = store.getSnapshot().settings;
        const signature = `${quality}|${lighting}|${theme}|${sky}|${fog}|${roomReflections}`;
        if (last === signature) return;
        last = signature;
        if (!roomReflections || quality === 'low') { release(); return; }
        if (failed || (scene.environment && scene.environment !== target?.texture)) return;
        if (!target) {
          try { target = makeRoomMap(renderer); }
          catch (error) { failed = true; reportError(error); return; }
          scene.environment = target.texture;
        }
        scene.environmentIntensity = intensity * LIGHT_LEVEL[lighting] * (theme === 'midnight' ? .55 : 1);
        setFill(scene.environmentIntensity);
      };
      update();
      const stop = store.subscribe(update);
      return () => { stop(); release(); };
    },
  };
}
