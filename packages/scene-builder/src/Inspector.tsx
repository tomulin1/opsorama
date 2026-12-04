'use client';
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, LIGHTING_PRESETS, QUALITY_LEVELS, type SceneNode, type SceneSettings, type VisualState } from '@opsorama/core';
import type { EditorProblem, EditorSession, EditorSnapshot } from '@opsorama/editor';
import { assetDescriptors } from '@opsorama/objects';
import { StatusBadge } from '@opsorama/react/ui';
import { BuilderNodePreview } from './hud';

const STATES: readonly VisualState[] = ['normal', 'busy', 'warning', 'critical', 'inactive'];
const DEGREES = 180 / Math.PI;
const round = (value: number, digits = 4) => Number(value.toFixed(digits)) || 0;
const shown = (value: unknown) => value === undefined ? '' : JSON.stringify(value);
type Fields = Record<string, unknown>;

/** A text input that edits a copy and commits it on Enter or when it loses focus; Escape restores the value. */
function CommitInput({ value, onCommit, label, type = 'text', step, multiline, placeholder, suffix }: { value: string; onCommit: (value: string) => void; label: string; type?: 'text' | 'number'; step?: number; multiline?: boolean; placeholder?: string; suffix?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  const key = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); setDraft(value); (event.target as HTMLElement).blur(); }
    if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) { event.preventDefault(); commit(); }
  };
  const props = { 'aria-label': label, value: draft, placeholder, onChange: (event: { target: { value: string } }) => setDraft(event.target.value), onBlur: commit, onKeyDown: key };
  if (multiline) return <textarea {...props} rows={9} spellCheck={false} />;
  return <span className="editor-input" data-suffix={suffix}><input {...props} type={type} step={step} />{suffix && <i aria-hidden="true">{suffix}</i>}</span>;
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <div className="editor-field" data-wide={wide || undefined}><span>{label}</span><div>{children}</div></div>;
}

function Section({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return <details className="editor-section" open={open}><summary>{title}</summary><div className="editor-section-body">{children}</div></details>;
}

/** Number inputs for a vector field, one per shown axis (default x, y and z); `scale` converts between the stored value and the shown one. */
function VectorField({ label, value, fallback, step, scale = 1, suffix, axes = [0, 1, 2], onCommit }: { label: string; value: readonly number[] | undefined; fallback: number; step: number; scale?: number; suffix?: string; axes?: readonly number[]; onCommit: (value: [number, number, number]) => void }) {
  const current = [0, 1, 2].map(index => value?.[index] ?? fallback);
  return <Field label={label}>{axes.map(index => [['x', 'y', 'z'][index], index] as const).map(([axis, index]) => <span key={axis} className="editor-axis" data-axis={axis}><CommitInput type="number" step={step} label={`${label} ${axis}`} suffix={suffix} value={String(round(current[index] * scale))} onCommit={text => {
    const number = Number(text);
    if (text.trim() === '' || !Number.isFinite(number)) return;
    const next = [...current] as [number, number, number]; next[index] = round(number / scale, 6); onCommit(next);
  }} /></span>)}</Field>;
}

export interface InspectorProps {
  session: EditorSession;
  snapshot: EditorSnapshot;
  /** Step of position inputs in metres. */
  step: number;
  /** Shows the problems of a refused change. */
  onRefused: (problems: readonly EditorProblem[]) => void;
}

/** The inspector of the primary selection, a summary of a multiple selection, or the scene settings when nothing is selected. */
export function Inspector(props: InspectorProps) {
  const { snapshot } = props;
  const primary = snapshot.selection.at(-1);
  const node = primary ? snapshot.document.definition.nodes.find(item => item.id === primary) : undefined;
  if (snapshot.selection.length > 1) return <MultiSelection snapshot={snapshot} />;
  if (!node) return <SettingsInspector {...props} />;
  return <NodeInspector key={node.id} node={node} {...props} />;
}

function MultiSelection({ snapshot }: { snapshot: EditorSnapshot }) {
  const nodes = snapshot.selection.map(id => snapshot.document.definition.nodes.find(node => node.id === id)).filter((node): node is SceneNode => !!node);
  return <div className="editor-inspector">
    <header className="editor-inspector-head"><span className="sb-eyebrow">SELECTION</span><h2>{nodes.length} nodes</h2></header>
    <ul className="editor-chip-list">{nodes.map(node => <li key={node.id}>{node.id}</li>)}</ul>
    <p className="editor-hint">Drag any selected node to move them together. Arrange in the toolbar aligns, distributes and groups them; R rotates each, Ctrl+D duplicates, Delete removes.</p>
  </div>;
}

function NodeInspector({ node, session, snapshot, step, onRefused }: { node: SceneNode } & InspectorProps) {
  const fields = node as unknown as Fields;
  const update = (label: string, set: Fields, unset: string[] = []) => {
    const result = session.apply({ label, operations: [{ op: 'update', id: node.id, set, unset }] });
    if (!result.ok) onRefused(result.problems);
  };
  const text = (field: string, label: string, placeholder?: string) => <Field label={label}><CommitInput label={label} placeholder={placeholder} value={typeof fields[field] === 'string' ? fields[field] as string : ''} onCommit={value => value.trim() ? update(`Set ${label.toLowerCase()} of ${node.id}`, { [field]: value }) : update(`Clear ${label.toLowerCase()} of ${node.id}`, {}, [field])} /></Field>;
  const invalidJson = (path: string, what: string, fix: string) => onRefused([{ path, rule: 'json-value', severity: 'error', message: `${what} is not valid JSON.`, fix }]);
  const descriptor = node.kind === 'asset' ? assetDescriptors[node.asset] : undefined;
  const problems = snapshot.problems.filter(problem => problem.nodeId === node.id);
  const containers = snapshot.document.definition.nodes.filter(item => (item.kind === 'group' || item.kind === 'asset') && item.id !== node.id);
  const options = (node.kind === 'asset' ? node.options ?? {} : {}) as Fields;
  const errors = problems.filter(problem => problem.severity === 'error').length;

  return <div className="editor-inspector">
    <BuilderNodePreview nodeId={errors ? null : node.id} />
    <header className="editor-inspector-head">
      <span className="sb-eyebrow">{node.kind === 'asset' ? `ASSET · ${node.asset}` : node.kind.toUpperCase()}</span>
      <h2>{node.label ?? descriptor?.name ?? node.id}</h2>
      <div className="editor-badges">
        <StatusBadge label={errors ? `${errors} error${errors === 1 ? '' : 's'}` : 'Valid'} tone={errors ? 'critical' : 'success'} />
        {node.parentId && <StatusBadge label={`In ${node.parentId}`} tone="neutral" />}
        {node.attachment && <StatusBadge label={`On ${node.attachment.nodeId}`} tone="info" />}
      </div>
      {descriptor && <p className="editor-hint">{descriptor.purpose}</p>}
    </header>
    {problems.length > 0 && <ul className="editor-node-problems">{problems.map((problem, index) => <li key={index} data-severity={problem.severity}><strong>{problem.message}</strong> {problem.fix}</li>)}</ul>}

    <Section title="Identity">
      <Field label="ID"><CommitInput label="ID" value={node.id} onCommit={newId => {
        const result = session.apply({ label: `Rename ${node.id}`, operations: [{ op: 'rename', id: node.id, newId: newId.trim() }] });
        if (!result.ok) onRefused(result.problems);
      }} /></Field>
      {text('label', 'Label', 'Shown over the node')}
      {text('entityId', 'Entity ID', 'Host record ID')}
    </Section>

    <Section title="Transform">
      {/* Nodes stand on the floor: the height is shown only for carried nodes, whose position is an offset from an anchor. */}
      <VectorField label="Position" value={node.position} fallback={0} step={step || 0.1} suffix="m" axes={node.attachment ? [0, 1, 2] : [0, 2]} onCommit={position => update(`Move ${node.id}`, { position })} />
      {!node.attachment && (node.position?.[1] ?? 0) !== 0 && <p className="editor-floor-note">{round(node.position![1])} m above the floor, as the opened file placed it. <button type="button" onClick={() => update(`Put ${node.id} on the floor`, { position: [node.position![0], 0, node.position![2]] })}>Put on the floor</button></p>}
      <VectorField label="Rotation" value={node.rotation} fallback={0} step={15} scale={DEGREES} suffix="°" onCommit={rotation => update(`Rotate ${node.id}`, { rotation })} />
      {(node.kind === 'shape' || node.kind === 'line') && <VectorField label="Scale" value={node.scale} fallback={1} step={0.1} onCommit={scale => update(`Scale ${node.id}`, { scale })} />}
      {!node.attachment && <Field label="Parent"><select aria-label="Parent" value={node.parentId ?? ''} onChange={event => event.target.value ? update(`Move ${node.id} into ${event.target.value}`, { parentId: event.target.value }) : update(`Move ${node.id} to the scene`, {}, ['parentId'])}>
        <option value="">Scene (no parent)</option>{containers.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select></Field>}
    </Section>

    <Section title="Appearance">
      <Field label="State"><select aria-label="State" value={node.state ?? 'normal'} onChange={event => event.target.value === 'normal' ? update(`Clear state of ${node.id}`, {}, ['state']) : update(`Set state of ${node.id}`, { state: event.target.value })}>{STATES.map(state => <option key={state}>{state}</option>)}</select></Field>
      {(node.kind === 'ground' || node.kind === 'zone') && <Field label="Size">{[0, 1].map(index => <CommitInput key={index} type="number" step={0.5} suffix="m" label={`Size ${index ? 'depth' : 'width'}`} value={String(node.size[index])} onCommit={value => { const size = [...node.size]; size[index] = Number(value); update(`Resize ${node.id}`, { size }); }} />)}</Field>}
      {node.kind === 'text' && <Field label="Text"><CommitInput label="Text" value={node.text} onCommit={value => update(`Edit text of ${node.id}`, { text: value })} /></Field>}
      {(node.kind === 'shape' || node.kind === 'zone' || node.kind === 'text') && <Field label="Color"><span className="editor-color"><input type="color" aria-label="Pick a color" value={/^#[0-9a-f]{6}$/i.test(String(fields.color ?? '')) ? String(fields.color) : '#7f9cc4'} onChange={event => update(`Color ${node.id}`, { color: event.target.value })} /><CommitInput label="Color" placeholder="Palette color" value={typeof fields.color === 'string' ? fields.color : ''} onCommit={value => value.trim() ? update(`Color ${node.id}`, { color: value.trim() }) : update(`Clear color of ${node.id}`, {}, ['color'])} /></span></Field>}
      {node.kind === 'shape' && <Field label="Geometry"><CommitInput label="Geometry" value={JSON.stringify(node.shape)} onCommit={value => { try { update(`Edit geometry of ${node.id}`, { shape: JSON.parse(value) }); } catch { invalidJson('/shape', 'The geometry', 'Write it as JSON, such as {"type":"box","size":[1,1,1]}.'); } }} /></Field>}
      {(node.kind !== 'asset' || !descriptor) && <p className="editor-hint">Shapes take a CSS color; assets inherit the scene palette.</p>}
    </Section>

    {descriptor && descriptor.customization.length > 0 && <Section title={`Model options · ${descriptor.customization.length}`}>
      {descriptor.customization.map(option => {
        const optionName = option.field.startsWith('options.') ? option.field.slice('options.'.length) : null;
        const value = optionName ? options[optionName] : fields[option.field];
        return <div key={option.field} className="editor-option">
          <label><code>{option.field}</code><small title={option.type}>{option.type}</small></label>
          <CommitInput label={option.field} value={shown(value)} placeholder={`default ${option.default}`} onCommit={raw => {
            let parsed: unknown;
            if (raw.trim() !== '') { try { parsed = JSON.parse(raw); } catch { invalidJson(`/${option.field.replace('.', '/')}`, option.field, 'Write a JSON value: a number, true or false, a quoted string, an array or an object. Leave it empty for the default.'); return; } }
            if (!optionName) { if (parsed === undefined) update(`Reset ${option.field} of ${node.id}`, {}, [option.field]); else update(`Set ${option.field} of ${node.id}`, { [option.field]: parsed }); return; }
            const next = { ...options }; if (parsed === undefined) delete next[optionName]; else next[optionName] = parsed;
            if (Object.keys(next).length) update(`Set ${option.field} of ${node.id}`, { options: next }); else update(`Reset options of ${node.id}`, {}, ['options']);
          }} />
          <p>{option.description}</p>
        </div>;
      })}
    </Section>}

    <Section title="Node JSON" open={false}>
      <CommitInput multiline label="Node JSON" value={JSON.stringify(node, null, 2)} onCommit={raw => {
        let parsed: Fields;
        try { parsed = JSON.parse(raw); } catch { invalidJson('', 'The node', 'Correct the JSON, or press Escape to restore it.'); return; }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) { onRefused([{ path: '', rule: 'operation-object', severity: 'error', message: 'A node is a JSON object.', fix: 'Write an object such as {"id":"box-1","kind":"shape",...}.' }]); return; }
        if (parsed.id !== node.id) { onRefused([{ path: '/id', rule: 'immutable-field', severity: 'error', message: 'The JSON editor keeps the ID.', fix: 'Change the ID in Identity above, which also updates references.' }]); return; }
        const { id: _id, ...set } = parsed; void _id;
        update(`Edit ${node.id} as JSON`, set, Object.keys(fields).filter(key => key !== 'id' && !(key in parsed)));
      }} />
      <p className="editor-hint">Ctrl+Enter or leaving the field applies the JSON; Escape restores it.</p>
    </Section>
  </div>;
}

const SETTING_SWITCHES = [['labels', 'Labels'], ['shadows', 'Shadows'], ['grid', 'Grid'], ['sky', 'Sky'], ['fog', 'Fog']] as const satisfies readonly (readonly [keyof SceneSettings, string])[];

function SettingsInspector({ session, snapshot, onRefused }: InspectorProps) {
  const settings = snapshot.settings;
  const change = (label: string, key: keyof SceneSettings, value: unknown) => {
    // A setting equal to its default is removed from the document, so the saved settings list only real choices.
    const operation = value === DEFAULT_SETTINGS[key] ? { op: 'settings' as const, unset: [key] } : { op: 'settings' as const, set: { [key]: value } };
    const result = session.apply({ label, operations: [operation] });
    if (!result.ok) onRefused(result.problems);
  };
  const saved = Object.keys(snapshot.document.settings);
  return <div className="editor-inspector">
    <header className="editor-inspector-head"><span className="sb-eyebrow">SCENE</span><h2>Scene settings</h2>
      <p className="editor-hint">Nothing is selected. These settings are saved with the scene. The editor shows the grid while snapping and keeps motion off unless Preview motion is on.</p></header>
    <Section title="Look">
      <Field label="Theme"><select aria-label="Theme" value={settings.theme} onChange={event => change('Change theme', 'theme', event.target.value)}><option>light</option><option>midnight</option></select></Field>
      <Field label="Lighting"><select aria-label="Lighting" value={settings.lighting} onChange={event => change('Change lighting', 'lighting', event.target.value)}>{LIGHTING_PRESETS.map(preset => <option key={preset}>{preset}</option>)}</select></Field>
      <Field label="Quality"><select aria-label="Quality" value={settings.quality} onChange={event => change('Change quality', 'quality', event.target.value)}>{QUALITY_LEVELS.map(level => <option key={level}>{level}</option>)}</select></Field>
      <div className="editor-toggles">{SETTING_SWITCHES.map(([key, label]) => <label key={key} className="editor-toggle"><input type="checkbox" checked={settings[key]} onChange={event => change(`${event.target.checked ? 'Turn on' : 'Turn off'} ${label.toLowerCase()}`, key, event.target.checked)} /><span>{label}</span></label>)}</div>
    </Section>
    <p className="editor-hint">{saved.length ? <>Saved settings: <code>{saved.join(', ')}</code></> : 'All settings use their defaults.'}</p>
  </div>;
}
