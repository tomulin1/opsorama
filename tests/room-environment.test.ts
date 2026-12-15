import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createSceneStore } from '@opsorama/core';
import { roomEnvironment, type RendererPluginContext } from '@opsorama/three';

function fixture(supported = true) {
  const scene = new THREE.Scene(), store = createSceneStore();
  const fill = new THREE.HemisphereLight(0xffffff, 0xffffff, 2);
  scene.add(fill);
  const reportError = vi.fn();
  const context = { scene, store, reportError, renderer: { extensions: { has: () => supported } } } as unknown as RendererPluginContext;
  return { scene, store, fill, reportError, context };
}

afterEach(() => vi.restoreAllMocks());

describe('room environment', () => {
  it('can suspend reflections without changing the preset, shadows or quality', () => {
    const { scene, store, fill, context } = fixture();
    const generate = vi.spyOn(THREE.PMREMGenerator.prototype, 'fromScene').mockImplementation(() => new THREE.WebGLCubeRenderTarget(64));
    store.configure({ roomReflections: false });
    const stop = roomEnvironment().setup(context);
    expect(generate).not.toHaveBeenCalled();
    store.configure({ roomReflections: true });
    expect(scene.environment).not.toBeNull();
    store.configure({ roomReflections: false });
    expect(scene.environment).toBeNull();
    expect(fill.intensity).toBe(2);
    expect(store.getSnapshot().settings).toMatchObject({ quality: 'high', lighting: 'studio', shadows: true });
    stop?.();
    store.dispose();
  });

  it('scales with the preset, handles quality changes, and frees targets and the subscription', () => {
    const { scene, store, fill, context } = fixture();
    const first = new THREE.WebGLCubeRenderTarget(64), second = new THREE.WebGLCubeRenderTarget(64);
    const releaseFirst = vi.spyOn(first, 'dispose'), releaseSecond = vi.spyOn(second, 'dispose');
    const generate = vi.spyOn(THREE.PMREMGenerator.prototype, 'fromScene').mockReturnValueOnce(first).mockReturnValueOnce(second);
    const stop = roomEnvironment(.25).setup(context);
    expect(scene.environment).toBe(first.texture);
    expect(scene.background).toBeNull();
    expect(scene.environmentIntensity).toBe(.25);
    expect(fill.intensity).toBeLessThan(2);
    store.configure({ lighting: 'night', theme: 'midnight', quality: 'balanced' });
    expect(scene.environmentIntensity).toBeLessThan(.05);
    expect(generate).toHaveBeenCalledOnce();
    store.configure({ quality: 'low' });
    expect(scene.environment).toBeNull();
    expect(fill.intensity).toBe(.6);
    expect(releaseFirst).toHaveBeenCalledOnce();
    store.configure({ quality: 'high' });
    expect(scene.environment).toBe(second.texture);
    stop?.();
    expect(releaseSecond).toHaveBeenCalledOnce();
    expect(scene.environment).toBeNull();
    expect(scene.environmentIntensity).toBe(1);
    store.configure({ lighting: 'studio' });
    expect(generate).toHaveBeenCalledTimes(2);
    store.dispose();
  });

  it('leaves disabled, unsupported and host-provided environments alone', () => {
    const generate = vi.spyOn(THREE.PMREMGenerator.prototype, 'fromScene');
    const { scene, context, store } = fixture();
    const other = fixture(false);
    roomEnvironment(0).setup(context);
    roomEnvironment().setup(other.context);
    const host = new THREE.Texture();
    scene.environment = host;
    roomEnvironment().setup(context);
    expect(generate).not.toHaveBeenCalled();
    expect(scene.environment).toBe(host);
    expect(() => roomEnvironment(-1)).toThrow(/intensity/);
    expect(() => roomEnvironment(NaN)).toThrow(/intensity/);
    host.dispose();
    store.dispose();
    other.store.dispose();
  });

  it('keeps preset lighting after an unsuccessful generation and reports it once', () => {
    const { scene, store, fill, context, reportError } = fixture();
    vi.spyOn(THREE.PMREMGenerator.prototype, 'fromScene').mockImplementation(() => { throw new Error('No target'); });
    const stop = roomEnvironment().setup(context);
    store.configure({ sky: true });
    expect(reportError).toHaveBeenCalledOnce();
    expect(fill.intensity).toBe(2);
    expect(scene.environment).toBeNull();
    stop?.();
    store.dispose();
  });
});
