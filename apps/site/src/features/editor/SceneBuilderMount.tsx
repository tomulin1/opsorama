'use client';
import { useEffect, useRef } from 'react';
import '@opsorama/ui/styles.css';
import '@opsorama/scene-builder/styles.css';

/** Mounts the scene builder application (@opsorama/scene-builder) below the website header; it fills the rest of the page. */
export function SceneBuilderMount() {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let handle: { dispose(): void } | undefined, cancelled = false;
    void import('@opsorama/scene-builder').then(({ mountSceneBuilder }) => { if (!cancelled && element.current) handle = mountSceneBuilder(element.current); });
    return () => { cancelled = true; handle?.dispose(); };
  }, []);
  return <div ref={element} className="editor-site-mount" style={{ flex: 1, minHeight: 0 }} />;
}
