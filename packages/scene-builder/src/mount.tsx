import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SceneBuilder } from './SceneBuilder';
import { connectEditorBridge, type EditorBridgeLink } from './bridge-client';

/** Options of `mountSceneBuilder`. */
export interface SceneBuilderOptions {
  /**
   * Connects to the local bridge of `opsorama edit` with this session token: the builder opens the bridge's scene file,
   * applies coding agents' operations and changes on disk as undoable steps and reports every edit, so the file stays in
   * sync. The page must be served by the bridge (same origin). Default: no bridge; the builder starts from a starter
   * scene, opens and saves files through the browser and keeps the last document in browser storage.
   */
  bridge?: { token: string };
}

/** A mounted scene builder. */
export interface SceneBuilderHandle {
  /** Unmounts the builder, disposes its renderer and store and closes the bridge connection. Safe to call twice. */
  dispose(): void;
}

function Message({ text, alert }: { text: string; alert?: boolean }) {
  return <div className="sb-message"><h1>Opsorama scene builder</h1><p role={alert ? 'alert' : 'status'}>{text}</p></div>;
}

function BridgedBuilder({ token }: { token: string }) {
  const [state, setState] = useState<{ link?: EditorBridgeLink; error?: string }>({});
  useEffect(() => {
    let link: EditorBridgeLink | undefined, closed = false;
    connectEditorBridge(token).then(value => { if (closed) value.close(); else { link = value; setState({ link: value }); } }, (error: Error) => { if (!closed) setState({ error: error.message }); });
    return () => { closed = true; link?.close(); };
  }, [token]);
  if (state.link) return <SceneBuilder bridge={state.link} />;
  return <Message text={state.error ?? 'Connecting to opsorama edit…'} alert={!!state.error} />;
}

/**
 * Mounts the scene builder into `element`, which it fills (give the element a height, for example `100dvh` or a flex
 * child's remaining space). The builder is an application, not a component: it brings its own React root, so the host
 * can use any framework or none. Import `@opsorama/scene-builder/styles.css` once for its look. Call `dispose` to remove it.
 */
export function mountSceneBuilder(element: HTMLElement, options: SceneBuilderOptions = {}): SceneBuilderHandle {
  if (!(element instanceof HTMLElement)) throw new Error('mountSceneBuilder needs an HTMLElement to mount into, for example document.getElementById("builder").');
  const root = createRoot(element);
  root.render(<StrictMode>{options.bridge ? <BridgedBuilder token={options.bridge.token} /> : <SceneBuilder />}</StrictMode>);
  let disposed = false;
  return { dispose() { if (!disposed) { disposed = true; root.unmount(); } } };
}
