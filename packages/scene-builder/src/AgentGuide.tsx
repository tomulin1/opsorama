import { useEffect, useRef, useState } from 'react';
import { Bot, Check, Copy, X } from 'lucide-react';

/** One command with a copy button. */
function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {}); };
  return <div className="editor-command"><code>{text}</code><button type="button" className="sb-icon-button" aria-label={copied ? 'Copied' : `Copy ${text}`} onClick={copy}>{copied ? <Check size={14} /> : <Copy size={14} />}</button></div>;
}

export interface AgentGuideProps {
  open: boolean;
  onClose: () => void;
  /** The scene file `opsorama edit` keeps in sync, when the builder runs through it. */
  file?: string;
}

/**
 * A short guide to building a scene with a coding agent (for example Claude Code) through `opsorama edit` and the
 * `opsorama editor` commands. A modal dialog: Escape and the close button close it, and the scene behind it takes no clicks.
 */
export function AgentGuide({ open, onClose, file }: AgentGuideProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  const name = file?.split(/[\\/]/).pop() ?? 'scene.json';
  return <dialog ref={dialog} className="editor-dialog" aria-labelledby="editor-agent-guide-title" onClose={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header>
      <span className="sb-symbol"><Bot size={18} /></span>
      <div><span className="sb-eyebrow">CODING AGENT</span><h2 id="editor-agent-guide-title">Build the scene with an agent</h2></div>
      <button type="button" className="sb-icon-button" aria-label="Close the agent guide" onClick={onClose}><X size={16} /></button>
    </header>
    <p className="editor-dialog-lead">Your coding agent (for example Claude Code) changes the scene while you watch here: each change appears live and Undo reverts it. It runs on your machine with its own plan, so no API key is needed.</p>
    <ol className="editor-steps">
      {file
        ? <li><strong>The builder is connected.</strong> Every change is saved to <code>{name}</code>. Run the agent in the folder where <code>opsorama edit</code> runs.</li>
        : <>
          <li><strong>Install the command line and the builder</strong> in your project.<Command text="npm install --save-dev @opsorama/cli @opsorama/scene-builder" /></li>
          <li><strong>Open a scene file in the builder.</strong> It opens in your browser and saves every change to the file.<Command text="npx opsorama edit scene.json" /></li>
        </>}
      <li><strong>Teach the agent the commands once</strong> with the Opsorama skill.<Command text="npx opsorama skill" /></li>
      <li><strong>Ask for the scene in your words</strong>, for example: <em>“In the open editor, add an aisle of six pallet racks, a forklift and a picking zone in front of them.”</em> Select a node first to say “this rack”.</li>
    </ol>
    <details className="editor-dialog-more"><summary>What the agent runs</summary>
      <ul>
        <li><code>opsorama editor state</code> reads the scene, your selection and the problems.</li>
        <li><code>opsorama editor apply ops.json</code> applies scene operations as one undo step; a change to a node you edited meanwhile is refused.</li>
        <li><code>opsorama editor capture</code> saves the view as an image so the agent can check it, and <code>opsorama editor watch</code> follows your edits.</li>
        <li>Nodes always stand on the floor: heights are set to 0.</li>
      </ul>
    </details>
  </dialog>;
}
