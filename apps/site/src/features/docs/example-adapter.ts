'use client';
import { useSyncExternalStore } from 'react';

/** The adapter an /examples page mounts its scene with. */
export type ExampleAdapter = 'React' | 'Vue' | 'JavaScript';

/**
 * Reads the adapter from a URL query string. Example pages show no framework switcher because every adapter renders
 * the same scene; they mount React. `?adapter=vue` or `?adapter=javascript` (case-insensitive) mounts the native Vue
 * or plain JavaScript source of the same example instead, which the browser tests use to check adapter parity. Any
 * other or missing value means React.
 */
export function parseExampleAdapter(search: string): ExampleAdapter {
  const value = new URLSearchParams(search).get('adapter')?.toLowerCase();
  return value === 'vue' ? 'Vue' : value === 'javascript' ? 'JavaScript' : 'React';
}

const subscribe = () => () => {};

/**
 * The adapter an example page mounts, from `?adapter=` (see parseExampleAdapter). Returns null during server rendering
 * and hydration, so the page mounts its scene once, after the query string is known.
 */
export function useExampleAdapter(): ExampleAdapter | null {
  return useSyncExternalStore(subscribe, () => parseExampleAdapter(window.location.search), () => null);
}
