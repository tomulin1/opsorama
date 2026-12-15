import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createSceneStore, DEFAULT_SETTINGS, SETTING_DEFINITIONS } from '@opsorama/core';
import { createAmbientOcclusion } from '../packages/three/src/ambient-occlusion';

const high = { ambientOcclusion: true, quality: 'high' } as const;
function fixture(supported = true) {
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-4, 4, 3, -3, -150, 150);
  const info = { autoReset: true }, size = new THREE.Vector2(800, 600);
  const targets: (THREE.WebGLRenderTarget | null)[] = [], draws: THREE.Object3D[] = [];
  const onError = vi.fn();
  const renderer = {
    info, extensions: { has: () => supported },
    getDrawingBufferSize: (out: THREE.Vector2) => out.copy(size),
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) => targets.push(target),
    render: (object: THREE.Object3D) => draws.push(object),
  } as unknown as THREE.WebGLRenderer;
  const pass = createAmbientOcclusion(renderer, onError);
  return { pass, scene, camera, size, info, targets, draws, onError, renderer };
}

describe('dynamic ambient occlusion', () => {
  it('validates independent boolean choices and remembers them across quality switches', () => {
    const store = createSceneStore();
    expect(store.getSnapshot().settings).toMatchObject({ ambientOcclusion: false, roomReflections: true, contactShadows: true });
    for (const key of ['ambientOcclusion', 'roomReflections', 'contactShadows'] as const) {
      expect(SETTING_DEFINITIONS[key].type).toBe('boolean');
      expect(() => store.configure({ [key]: 1 })).toThrow(`Setting ${key} must be boolean`);
    }
    store.configure({ ambientOcclusion: true, contactShadows: false, quality: 'low' });
    store.configure({ quality: 'balanced' });
    expect(store.getSnapshot().settings).toMatchObject({ ambientOcclusion: true, roomReflections: true, contactShadows: false });
    store.dispose();
  });

  it('renders the scene once, follows the drawing buffer and the live inverse projection, then releases targets', () => {
    const { pass, scene, camera, size, info, targets, draws } = fixture();
    pass.configure(DEFAULT_SETTINGS);
    pass.render(scene, camera);
    expect(draws).toEqual([scene]);
    expect(targets).toHaveLength(0);
    pass.configure(high);
    pass.render(scene, camera);
    expect(draws).toHaveLength(4);
    expect(draws[1]).toBe(scene);
    const color = targets[0]!, mask = targets[1]!, quad = draws[2] as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
    expect(color.depthTexture).toBeInstanceOf(THREE.DepthTexture);
    expect([color.width, mask.width]).toEqual([800, 800]);
    expect(quad.material.uniforms.inverseProjection.value).toEqual(camera.projectionMatrixInverse);
    size.set(937, 531);
    const perspective = new THREE.PerspectiveCamera(45, 937 / 531, .1, 1000);
    pass.configure(high);
    pass.render(scene, perspective);
    expect(quad.material.uniforms.inverseProjection.value).toEqual(perspective.projectionMatrixInverse);
    expect([color.width, mask.height]).toEqual([937, 531]);
    expect(info.autoReset).toBe(true);
    expect(targets.at(-1)).toBeNull();
    const released = [color, mask, quad.geometry, quad.material].map(resource => vi.spyOn(resource, 'dispose'));
    pass.configure({ ...high, quality: 'balanced' });
    for (const release of released) expect(release).toHaveBeenCalledOnce();
    targets.length = 0;
    pass.render(scene, camera);
    expect([targets[1]!.width, targets[1]!.height]).toEqual([469, 266]);
    const release = vi.spyOn(targets[0]!, 'dispose');
    pass.configure({ ...high, quality: 'low' });
    expect(release).toHaveBeenCalledOnce();
    targets.length = 0;
    pass.render(scene, camera);
    expect(targets).toHaveLength(0);
    pass.configure(high);
    pass.render(scene, camera);
    const stop = vi.spyOn(targets[0]!, 'dispose');
    pass.configure(DEFAULT_SETTINGS);
    pass.dispose();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('falls back to direct drawing once per activation on unsupported hardware', () => {
    const { pass, scene, camera, targets, draws, onError } = fixture(false);
    pass.configure(high);
    pass.configure(high);
    pass.render(scene, camera);
    expect(onError).toHaveBeenCalledOnce();
    expect(targets).toHaveLength(0);
    expect(draws).toEqual([scene]);
    pass.dispose();
  });

  it('restores renderer state on a failed fullscreen draw', () => {
    const { pass, renderer, scene, camera, targets, info } = fixture();
    pass.configure(high);
    vi.spyOn(renderer, 'render').mockImplementation(object => { if (object !== scene) throw new Error('test failure'); });
    expect(() => pass.render(scene, camera)).toThrow('test failure');
    expect(info.autoReset).toBe(true);
    expect(targets.at(-1)).toBeNull();
    pass.dispose();
  });
});
