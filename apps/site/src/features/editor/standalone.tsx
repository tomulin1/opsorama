/**
 * The editor page that `opsorama edit` serves on 127.0.0.1: the website's scene editor connected to the local bridge,
 * without the website header. scripts/build-editor-app.mjs bundles it into @opsorama/cli (dist/editor-app).
 */
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../app/palette.css';
import '../../app/globals.css';
import '../../app/toolkit.css';
import '../../app/hud.css';
import '../../app/editor/editor.css';
import { SceneEditor } from './SceneEditor';
import { bridgeToken, connectEditorBridge, type EditorBridgeLink } from './bridge-client';

function StandaloneEditor() {
  const [state, setState] = useState<{ link?: EditorBridgeLink; error?: string }>({});
  useEffect(() => {
    const token = bridgeToken();
    if (!token) { setState({ error: 'This address has no session token. Open the full address that opsorama edit printed (it ends with #token=...).' }); return; }
    let link: EditorBridgeLink | undefined;
    connectEditorBridge(token).then(value => { link = value; setState({ link: value }); }, (error: Error) => setState({ error: error.message }));
    return () => link?.close();
  }, []);
  if (state.link) return <SceneEditor bridge={state.link} />;
  return <main className="editor-standalone-message"><h1>Opsorama scene editor</h1><p role={state.error ? 'alert' : 'status'}>{state.error ?? 'Connecting to opsorama edit…'}</p></main>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><StandaloneEditor /></StrictMode>);
