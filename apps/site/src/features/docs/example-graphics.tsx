'use client';
import { useState } from 'react';
import type { SceneStore } from '@opsorama/core';
import type { RendererPlugin } from '@opsorama/three';
import { HudGraphics } from '../hud-graphics';

/** The page owns the controls. Bind the mounted adapter's store, clearing it on unmount. */
export function useExampleGraphics(plugins?: readonly RendererPlugin[]) {
  const [store, setStore] = useState<SceneStore | null>(null);
  const controls = store && <div className="example-graphics"><HudGraphics store={store} plugins={plugins} /></div>;
  return [controls, setStore] as const;
}
