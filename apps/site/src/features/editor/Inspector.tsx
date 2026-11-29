'use client';
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, LIGHTING_PRESETS, QUALITY_LEVELS, type SceneNode, type SceneSettings, type VisualState } from '@opsorama/core';
import type { EditorProblem, EditorSession, EditorSnapshot } from '@opsorama/editor';
import { assetDescriptors } from '@opsorama/objects';

const STATES: readonly VisualState[] = ['normal', 'busy', 'warning', 'critical', 'inactive'];
const DEGREES = 180 / Math.PI;
const round = (value: number, digits = 4) => Number(value.toFixed(digits)) || 0;
const shown = (value: unknown) => value === undefined ? '' : JSON.stringify(value);
type Record_ = Record<string, unknown>;

/** A text input that edits a copy and commits it on Enter or when it loses focus; Escape restores the value. */
function CommitInput({ value, onCommit, label, type = 'text', step, multiline, placeholder }: { value: string; onCommit: (value: string) => void; label: string; type?: 'text' | 'number'; step?: number; multiline?: boolean; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  const key = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Escape') { setDraft(value); (event.target as HTMLElement).blur(); }
    if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) { event.preventDefault(); commit(); }
  };
  const props = { 'aria-label': label, value: draft, placeholder, onChange: (event: { target: { value: string } }) => setDraft(event.target.value), onBlur: commit, onKeyDown: key };
  return multiline ? <textarea {...props} rows={8} spellCheck={false} /> : <input {...props} type={type} step={step} />;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="editor-field"><span>{label}</span><div>{children}</div></div>;
}

/** Three number inputs for a vector field; `scale` converts between the stored value and the shown one. */
function VectorField({ label, value, fallback, step, scale = 1, onCommit }: { label: string; value: readonly number[] | undefined; fallback: number; step: number; scale?: number; onCommit: (value: [number, number, number]) => void }) {
  const current = [0, 1, 2].map(index => value?.[index] ?? fallback);
  return <Row label={label}>{['x', 'y', 'z'].map((axis, index) => <CommitInput key={axis} type="number" step={step} label={`${label} ${axis}`} value={String(round(current[index] * scale))} onCommit={text => {
    const number = Number(text);
    if (text.trim() === '' || !Number.isFinite(number)) return;
    const next = [...current] as [number, number, number]; next[index] = round(number / scale, 6); onCommit(next);
  }} />)}</Row>;
}

export interface InspectorProps {
  session: EditorSession;
  snapshot: EditorSnapshot;
  /** Step of position inputs in metres. */
  step: number;
  /** Shows the problems of a refused change. */
  onRefused: (problems: readonly EditorProblem[]) => void;
}

/** The inspector of the primary selection, or the scene settings when nothing is selected. */
export function Inspector({ session, snapshot, step, onRefused }: InspectorProps) {
  const nodes = snapshot.document.definition.nodes;
  const primary = snapshot.selection.at(-1);
  const node = primary ? nodes.find(item => item.id === primary) : undefined;
  if (snapshot.selection.length > 1) return <MultiSelection count={snapshot.selection.length} />;
  if (!node) return <SettingsInspector session={session} snapshot={snapshot} onRefused={onRefused} />;
  return <NodeInspector key={node.id} node={node} session={session} snapshot={snapshot} step={step} onRefused={onRefused} />;
}

function MultiSelection({ count }: { count: number }) {
  return <section className="editor-inspector"><header><span className="editor-eyebrow">SELECTION</span><h2>{count} nodes</h2></header>
    <p className="editor-hint">Drag any selected node to move them together. R and Shift+R rotate, Ctrl+D duplicates, Delete removes, arrow keys nudge.</p></section>;
}

function NodeInspector({ node, session, snapshot, step, onRefused }: { node: SceneNode } & InspectorProps) {
  const fields = node as unknown as Record_;
  const update = (label: string, set: Record_, unset: string[] = []) => {
    const result = session.apply({ label, operations: [{ op: 'update', id: node.id, set, unset }] });
    if (!result.ok) onRefused(result.problems);
  };
  const text = (field: string, label: string) => <Row label={label}><CommitInput label={label} value={typeof fields[field] === 'string' ? fields[field] as string : ''} onCommit={value => value.trim() ? update(`Set ${label.toLowerCase()} of ${node.id}`, { [field]: value }) : update(`Clear ${label.toLowerCase()} of ${node.id}`, {}, [field])} /></Row>;
  const descriptor = node.kind === 'asset' ? assetDescriptors[node.asset] : undefined;
  const problems = snapshot.problems.filter(problem => problem.nodeId === node.id);
  const containers = snapshot.document.definition.nodes.filter(item => (item.kind === 'group' || item.kind === 'asset') && item.id !== node.id);
  const options = (node.kind === 'asset' ? node.options ?? {} : {}) as Record_;

  return <section className="editor-inspector" aria-label={`Inspector of ${node.id}`}>
    <header><span className="editor-eyebrow">{node.kind === 'asset' ? `ASSET · ${node.asset}` : node.kind.toUpperCase()}</span><h2>{node.label ?? descriptor?.name ?? node.id}</h2>
      {descriptor && <p className="editor-hint">{descriptor.purpose}</p>}</header>
    {problems.length > 0 && <ul className="editor-node-problems">{problems.map((problem, index) => <li key={index} data-severity={problem.severity}><strong>{problem.message}</strong> {problem.fix}</li>)}</ul>}
    <Row label="ID"><CommitInput label="ID" value={node.id} onCommit={newId => {
      const result = session.apply({ label: `Rename ${node.id}`, operations: [{ op: 'rename', id: node.id, newId: newId.trim() }] });
      if (!result.ok) onRefused(result.problems);
    }} /></Row>
    {text('label', 'Label')}
    {text('entityId', 'Entity ID')}
    <VectorField label="Position" value={node.position} fallback={0} step={step || 0.1} onCommit={position => update(`Move ${node.id}`, { position })} />
    <VectorField label="Rotation °" value={node.rotation} fallback={0} step={15} scale={DEGREES} onCommit={rotation => update(`Rotate ${node.id}`, { rotation })} />
    {(node.kind === 'shape' || node.kind === 'line') && <VectorField label="Scale" value={node.scale} fallback={1} step={0.1} onCommit={scale => update(`Scale ${node.id}`, { scale })} />}
    <Row label="State"><select aria-label="State" value={node.state ?? 'normal'} onChange={event => event.target.value === 'normal' ? update(`Clear state of ${node.id}`, {}, ['state']) : update(`Set state of ${node.id}`, { state: event.target.value })}>{STATES.map(state => <option key={state}>{state}</option>)}</select></Row>
    {!node.attachment && <Row label="Parent"><select aria-label="Parent" value={node.parentId ?? ''} onChange={event => event.target.value ? update(`Move ${node.id} into ${event.target.value}`, { parentId: event.target.value }) : update(`Move ${node.id} to the scene`, {}, ['parentId'])}>
      <option value="">Scene (no parent)</option>{containers.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select></Row>}
    {(node.kind === 'ground' || node.kind === 'zone') && <Row label="Size w × d">{[0, 1].map(index => <CommitInput key={index} type="number" step={0.5} label={`Size ${index ? 'depth' : 'width'}`} value={String(node.size[index])} onCommit={value => { const size = [...node.size]; size[index] = Number(value); update(`Resize ${node.id}`, { size }); }} />)}</Row>}
    {node.kind === 'text' && <Row label="Text"><CommitInput label="Text" value={node.text} onCommit={value => update(`Edit text of ${node.id}`, { text: value })} /></Row>}
    {(node.kind === 'shape' || node.kind === 'zone' || node.kind === 'text') && text('color', 'Color')}
    {node.kind === 'shape' && <Row label="Geometry"><CommitInput label="Geometry" value={JSON.stringify(node.shape)} onCommit={value => { try { update(`Edit geometry of ${node.id}`, { shape: JSON.parse(value) }); } catch { onRefused([{ path: '/shape', rule: 'json-value', severity: 'error', message: 'The geometry is not valid JSON.', fix: 'Write it as JSON, such as {"type":"box","size":[1,1,1]}.' }]); } }} /></Row>}
    {descriptor && descriptor.customization.length > 0 && <details className="editor-options" open>
      <summary>Model options</summary>
      {descriptor.customization.map(option => {
        const optionName = option.field.startsWith('options.') ? option.field.slice('options.'.length) : null;
        const value = optionName ? options[optionName] : fields[option.field];
        return <div key={option.field} className="editor-option">
          <label><code>{option.field}</code><small>{option.type}</small></label>
          <CommitInput label={option.field} value={shown(value)} placeholder={`default ${option.default}`} onCommit={raw => {
            let parsed: unknown;
            if (raw.trim() !== '') { try { parsed = JSON.parse(raw); } catch { onRefused([{ path: `/${option.field.replace('.', '/')}`, rule: 'json-value', severity: 'error', message: `${option.field} is not valid JSON.`, fix: 'Write a JSON value: a number, true or false, a quoted string, an array or an object. Leave it empty for the default.' }]); return; } }
            if (!optionName) { if (parsed === undefined) update(`Reset ${option.field} of ${node.id}`, {}, [option.field]); else update(`Set ${option.field} of ${node.id}`, { [option.field]: parsed }); return; }
            const next = { ...options }; if (parsed === undefined) delete next[optionName]; else next[optionName] = parsed;
            if (Object.keys(next).length) update(`Set ${option.field} of ${node.id}`, { options: next }); else update(`Reset options of ${node.id}`, {}, ['options']);
          }} />
          <p>{option.description}</p>
        </div>;
      })}
    </details>}
    <details className="editor-options"><summary>Node JSON</summary>
      <CommitInput multiline label="Node JSON" value={JSON.stringify(node, null, 2)} onCommit={raw => {
        let parsed: Record_;
        try { parsed = JSON.parse(raw); } catch { onRefused([{ path: '', rule: 'json-value', severity: 'error', message: 'The node is not valid JSON.', fix: 'Correct the JSON, or press Escape to restore it.' }]); return; }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) { onRefused([{ path: '', rule: 'operation-object', severity: 'error', message: 'A node is a JSON object.', fix: 'Write an object such as {"id":"box-1","kind":"shape",...}.' }]); return; }
        if (parsed.id !== node.id) { onRefused([{ path: '/id', rule: 'immutable-field', severity: 'error', message: 'The JSON editor keeps the ID.', fix: 'Change the ID in the ID field above, which also updates references.' }]); return; }
        const { id: _id, ...set } = parsed; void _id;
        update(`Edit ${node.id} as JSON`, set, Object.keys(fields).filter(key => key !== 'id' && !(key in parsed)));
      }} />
      <p className="editor-hint">Ctrl+Enter or leaving the field applies the JSON; Escape restores it.</p>
    </details>
  </section>;
}

const SETTING_SWITCHES = ['labels', 'shadows', 'grid', 'sky', 'fog'] as const satisfies readonly (keyof SceneSettings)[];

function SettingsInspector({ session, snapshot, onRefused }: Omit<InspectorProps, 'step'>) {
  const settings = snapshot.settings;
  const change = (label: string, key: keyof SceneSettings, value: unknown) => {
    // A setting equal to its default is removed from the document, so the saved settings list only real choices.
    const operation = value === DEFAULT_SETTINGS[key] ? { op: 'settings' as const, unset: [key] } : { op: 'settings' as const, set: { [key]: value } };
    const result = session.apply({ label, operations: [operation] });
    if (!result.ok) onRefused(result.problems);
  };
  return <section className="editor-inspector" aria-label="Scene settings">
    <header><span className="editor-eyebrow">SCENE</span><h2>Scene settings</h2><p className="editor-hint">Nothing is selected. These settings are saved with the scene; the editor always shows the grid while snapping and keeps motion off unless Preview motion is on.</p></header>
    <Row label="Theme"><select aria-label="Theme" value={settings.theme} onChange={event => change('Change theme', 'theme', event.target.value)}><option>light</option><option>midnight</option></select></Row>
    <Row label="Lighting"><select aria-label="Lighting" value={settings.lighting} onChange={event => change('Change lighting', 'lighting', event.target.value)}>{LIGHTING_PRESETS.map(preset => <option key={preset}>{preset}</option>)}</select></Row>
    <Row label="Quality"><select aria-label="Quality" value={settings.quality} onChange={event => change('Change quality', 'quality', event.target.value)}>{QUALITY_LEVELS.map(level => <option key={level}>{level}</option>)}</select></Row>
    {SETTING_SWITCHES.map(key => <label key={key} className="editor-switch"><input type="checkbox" checked={settings[key]} onChange={event => change(`${event.target.checked ? 'Turn on' : 'Turn off'} ${key}`, key, event.target.checked)} /> {key}</label>)}
    <p className="editor-hint">{Object.keys(snapshot.document.settings).length ? `Saved settings: ${JSON.stringify(snapshot.document.settings)}` : 'All settings use their defaults.'}</p>
  </section>;
}
