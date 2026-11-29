'use client';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createSceneStore, type SceneDefinition, type SceneNode, type SceneSettingsPatch, type SceneStore, type Selection, type Vec3 } from '@opsorama/core';
import { createEditorSession, editorViewNodes, type EditorProblem, type EditorSnapshot, type SceneOperation } from '@opsorama/editor';
import { createEditorDragPlugin, type EditorDragEvent } from '@opsorama/editor/three';
import { assetValidator, type ScenePointerEvent, type SceneRenderer } from '@opsorama/three';
import { CATALOG_KITS, catalogAssets, type CatalogKit } from '@opsorama/objects';
import { DashboardProvider, SceneCanvas } from '@opsorama/react';
import { SiteHeader } from '@/components/toolkit/SiteHeader';
import { editorPrimitives, kitName, searchCatalog, snapToGrid, starterScene, uniqueNodeId, type NodeTemplate } from './catalog';
import { Inspector } from './Inspector';

const validateAsset = assetValidator(catalogAssets);
/** Grid steps offered for snapping, in metres; 0 turns snapping off. */
const GRID_STEPS = [0, 0.1, 0.25, 0.5, 1] as const;
const ROTATE_STEP = Math.PI / 12;
/** Browser storage key of the autosaved document; the editor works without it. */
const AUTOSAVE_KEY = 'opsorama-editor:document:v1';

const findNode = (snapshot: EditorSnapshot, id: string) => snapshot.document.definition.nodes.find(node => node.id === id);
const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);
/** The first problem worth showing: a located problem before the summary rule `new-error`. */
const describe = (problems: readonly EditorProblem[]) => { const problem = problems.find(item => item.rule !== 'new-error') ?? problems[0]; return problem ? `${problem.nodeId ? `${problem.nodeId}: ` : ''}${problem.message} ${problem.fix}` : 'The change was refused.'; };
const normalizeAngle = (angle: number) => Number(Math.atan2(Math.sin(angle), Math.cos(angle)).toFixed(6)) || 0;

/** Settings the viewport draws with: the document's, plus the editor's view choices, which are never saved. */
function viewSettings(settings: SceneSettingsPatch, gridStep: number, motion: boolean): SceneSettingsPatch {
  return { ...settings, grid: settings.grid || gridStep > 0, motion, camera: { ...settings.camera, frameOnSelect: false } };
}

/** Reads a scene file: a scene definition, or `{ definition, settings }` as the editor's autosave writes it. */
function readSceneFile(value: unknown): { definition: SceneDefinition; settings?: SceneSettingsPatch } {
  if (value && typeof value === 'object' && 'definition' in value) return value as { definition: SceneDefinition; settings?: SceneSettingsPatch };
  return { definition: value as SceneDefinition };
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** The visual scene editor of the website: a full-viewport scene with a toolbar, an outliner and catalog, and an inspector. */
export function SceneEditor() {
  const [session] = useState(() => createEditorSession({ definition: starterScene, validateAsset }));
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const [store, setStore] = useState<SceneStore | null>(null);
  const [renderer, setRenderer] = useState<SceneRenderer | null>(null);
  const [gridStep, setGridStep] = useState<number>(0.5);
  const [motion, setMotion] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [tab, setTab] = useState<'scene' | 'add'>('scene');
  const [bottom, setBottom] = useState<'problems' | 'history' | 'json'>('problems');
  const latest = useRef({ snapshot, gridStep }); latest.current = { snapshot, gridStep };
  const fileInput = useRef<HTMLInputElement>(null);

  const refuse = useCallback((problems: readonly EditorProblem[]) => setNotice({ tone: 'error', text: describe(problems) }), []);
  const apply = useCallback((label: string, operations: SceneOperation[], select?: readonly string[]) => {
    const result = session.apply({ label, operations });
    if (!result.ok) { refuse(result.problems); return false; }
    setNotice(null);
    if (select) session.select(select);
    return true;
  }, [session, refuse]);

  // Restore the last document from this browser once, as an undoable step; a missing or unreadable copy is ignored.
  useEffect(() => {
    let saved: string | null = null;
    try { saved = window.localStorage.getItem(AUTOSAVE_KEY); } catch { /* storage unavailable */ }
    if (!saved) return;
    try { const result = session.load(readSceneFile(JSON.parse(saved)), { label: 'Restore last session', origin: 'file' }); if (result.ok) setNotice({ tone: 'info', text: 'Restored the scene from your last visit. Undo returns to the starter scene.' }); }
    catch { /* not JSON: keep the starter scene */ }
  }, [session]);

  // Autosave the document half a second after the last change.
  useEffect(() => {
    const timer = setTimeout(() => { try { window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(snapshot.document)); } catch { /* storage unavailable */ } }, 500);
    return () => clearTimeout(timer);
  }, [snapshot.document]);

  // The viewport draws its own store, fed from the editor snapshot.
  useEffect(() => {
    const created = createSceneStore({ schemaVersion: 1, nodes: [] }, viewSettings(latest.current.snapshot.document.settings, latest.current.gridStep, false), { validateAsset });
    setStore(created);
    return () => created.dispose();
  }, []);
  useEffect(() => {
    if (!store) return;
    try { store.replace(editorViewNodes(snapshot)); }
    catch (error) { setNotice({ tone: 'error', text: `The viewport keeps the last drawable scene: ${(error as Error).message}` }); }
  }, [store, snapshot]);
  useEffect(() => { store?.configure(viewSettings(snapshot.document.settings, gridStep, motion)); }, [store, snapshot.document.settings, gridStep, motion]);
  // The renderer marks the primary selection; other selected nodes are tinted.
  useEffect(() => {
    if (!store) return;
    const drawn = new Set(store.getSnapshot().nodes.map(node => node.id));
    const selected = snapshot.selection.filter(id => drawn.has(id));
    const primary = selected.at(-1) ?? null;
    if ((store.getSnapshot().selection?.nodeId ?? null) !== primary) store.select(primary, 'api');
    renderer?.setHighlights(selected.slice(0, -1).map(node => ({ node })));
  }, [store, renderer, snapshot]);

  const onSelect = useCallback((selection: Selection | null) => {
    const id = selection?.nodeId;
    session.select(id && findNode(session.getSnapshot(), id) ? [id] : []);
  }, [session]);
  const onPointer = useCallback((event: ScenePointerEvent) => {
    if (event.type !== 'click' || !event.shiftKey || !event.nodeId) return;
    const node = findNode(session.getSnapshot(), event.nodeId);
    if (!node || node.kind === 'ground') return;
    event.preventSelection();
    const selection = session.getSnapshot().selection;
    session.select(selection.includes(node.id) ? selection.filter(id => id !== node.id) : [...selection, node.id]);
  }, [session]);

  // Drags commit grouped transactions, so one drag is one undo step; Escape undoes it.
  const plugins = useMemo(() => {
    const drag = { group: null as string | null, applied: false, count: 0 };
    return [createEditorDragPlugin({
      draggable: () => latest.current.snapshot.selection,
      node: id => findNode(latest.current.snapshot, id),
      gridStep: () => latest.current.gridStep,
      onDrag: (event: EditorDragEvent) => {
        if (event.phase === 'cancel') { if (drag.applied) session.undo(); drag.group = null; drag.applied = false; return; }
        drag.group ??= `drag-${++drag.count}`;
        if (event.moves.length) {
          const label = event.moves.length === 1 ? `Move ${event.primaryId}` : `Move ${event.moves.length} nodes`;
          const result = session.apply({ label, group: drag.group, operations: event.moves.map(move => ({ op: 'update', id: move.id, set: { position: move.position } })) });
          if (result.ok) drag.applied = true; else refuse(result.problems);
        }
        if (event.phase === 'end') { drag.group = null; drag.applied = false; }
      },
    })];
  }, [session, refuse]);

  const placeAt = useCallback((): Vec3 => snapToGrid((renderer?.getCameraView().target ?? [0, 0, 0]) as Vec3, latest.current.gridStep), [renderer]);
  const addNode = useCallback((base: string, template: NodeTemplate) => {
    const id = uniqueNodeId(base, session.getSnapshot().document.definition.nodes.map(node => node.id));
    if (apply(`Add ${id}`, [{ op: 'add', node: { ...template, id, position: placeAt() } as SceneNode }], [id])) setTab('scene');
  }, [session, apply, placeAt]);

  const selectedNodes = useCallback(() => { const current = session.getSnapshot(); return current.selection.map(id => findNode(current, id)).filter((node): node is SceneNode => !!node); }, [session]);
  const removeSelection = useCallback(() => { const nodes = selectedNodes(); if (nodes.length) apply(nodes.length === 1 ? `Remove ${nodes[0].id}` : `Remove ${nodes.length} nodes`, nodes.map(node => ({ op: 'remove', id: node.id }))); }, [selectedNodes, apply]);
  const duplicateSelection = useCallback(() => {
    const nodes = selectedNodes(); if (!nodes.length) return;
    const taken = session.getSnapshot().document.definition.nodes.map(node => node.id), offset = Math.max(latest.current.gridStep, 1), ids: string[] = [];
    const operations: SceneOperation[] = nodes.map(node => {
      const id = uniqueNodeId(node.id.replace(/-\d+$/, ''), [...taken, ...ids]); ids.push(id);
      const [x, y, z] = node.position ?? [0, 0, 0];
      return { op: 'add', node: { ...node, id, position: [x + offset, y, z] } as SceneNode };
    });
    apply(nodes.length === 1 ? `Duplicate ${nodes[0].id}` : `Duplicate ${nodes.length} nodes`, operations, ids);
  }, [session, selectedNodes, apply]);
  const transformSelection = useCallback((label: string, change: (node: SceneNode) => Partial<SceneNode>) => {
    const nodes = selectedNodes(); if (nodes.length) apply(label, nodes.map(node => ({ op: 'update', id: node.id, set: change(node) })));
  }, [selectedNodes, apply]);
  const rotateSelection = useCallback((sign: 1 | -1) => transformSelection(sign > 0 ? 'Rotate left' : 'Rotate right', node => { const [x, y, z] = node.rotation ?? [0, 0, 0]; return { rotation: [x, normalizeAngle(y + sign * ROTATE_STEP), z] }; }), [transformSelection]);
  const nudgeSelection = useCallback((dx: number, dz: number) => transformSelection('Nudge', node => { const [x, y, z] = node.position ?? [0, 0, 0]; return { position: [Number((x + dx).toFixed(6)), y, Number((z + dz).toFixed(6))] }; }), [transformSelection]);

  const newScene = () => { const result = session.load({ definition: { schemaVersion: 1, nodes: [{ id: 'floor', kind: 'ground', size: [24, 16] }] } }, { label: 'New scene', origin: 'user' }); if (result.ok) setNotice({ tone: 'info', text: 'Started a new scene. Undo brings the previous one back.' }); };
  const openFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    let parsed: unknown;
    try { parsed = JSON.parse(await file.text()); } catch { setNotice({ tone: 'error', text: `${file.name} is not JSON. Open a scene definition such as { "schemaVersion": 1, "nodes": [] }.` }); return; }
    const result = session.load(readSceneFile(parsed), { label: `Open ${file.name}`, origin: 'file' });
    if (!result.ok) { refuse(result.problems); return; }
    const errors = session.getSnapshot().problems.filter(problem => problem.severity === 'error').length;
    setNotice({ tone: errors ? 'error' : 'info', text: errors ? `Opened ${file.name} with ${errors} error${errors === 1 ? '' : 's'}; nodes with errors are not drawn until fixed (see Problems).` : `Opened ${file.name}.` });
  };
  const saveScene = () => download('scene.json', `${JSON.stringify(snapshot.document.definition, null, 2)}\n`);

  // Keyboard shortcuts, except while typing in a field.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event.target)) return;
      const command = event.ctrlKey || event.metaKey, step = latest.current.gridStep || 0.1;
      const actions: Record<string, () => void> = {
        z: () => command && (event.shiftKey ? session.redo() : session.undo()),
        y: () => command && session.redo(),
        d: () => command && duplicateSelection(),
        r: () => !command && rotateSelection(event.shiftKey ? -1 : 1),
        Delete: removeSelection, Backspace: removeSelection,
        Escape: () => session.select([]),
        ArrowLeft: () => nudgeSelection(-step, 0), ArrowRight: () => nudgeSelection(step, 0),
        ArrowUp: () => nudgeSelection(0, -step), ArrowDown: () => nudgeSelection(0, step),
      };
      const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!action || (event.key.startsWith('Arrow') && !session.getSnapshot().selection.length)) return;
      if (['z', 'y', 'd'].includes(event.key.toLowerCase()) && !command) return;
      event.preventDefault(); action();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [session, duplicateSelection, rotateSelection, removeSelection, nudgeSelection]);

  const errors = snapshot.problems.filter(problem => problem.severity === 'error').length, warnings = snapshot.problems.length - errors;
  return <main className="hud-page editor-page">
    <SiteHeader active="editor" />
    <div className="editor-workspace">
      <div className="editor-toolbar" role="toolbar" aria-label="Editor">
        <button type="button" onClick={newScene}>New</button>
        <button type="button" onClick={() => fileInput.current?.click()}>Open…</button>
        <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={openFile} />
        <button type="button" onClick={saveScene}>Save scene.json</button>
        <span className="editor-separator" />
        <button type="button" onClick={() => session.undo()} disabled={!snapshot.undo.length} title={snapshot.undo.at(-1) ? `Undo ${snapshot.undo.at(-1)!.label} (Ctrl+Z)` : 'Nothing to undo'}>Undo</button>
        <button type="button" onClick={() => session.redo()} disabled={!snapshot.redo.length} title={snapshot.redo.at(-1) ? `Redo ${snapshot.redo.at(-1)!.label} (Ctrl+Shift+Z)` : 'Nothing to redo'}>Redo</button>
        <span className="editor-separator" />
        <button type="button" onClick={() => rotateSelection(1)} disabled={!snapshot.selection.length} title="Rotate 15° (R)">Rotate</button>
        <button type="button" onClick={duplicateSelection} disabled={!snapshot.selection.length} title="Duplicate (Ctrl+D)">Duplicate</button>
        <button type="button" onClick={removeSelection} disabled={!snapshot.selection.length} title="Remove (Delete)">Remove</button>
        <span className="editor-separator" />
        <label>Snap <select aria-label="Grid snapping" value={gridStep} onChange={event => setGridStep(Number(event.target.value))}>{GRID_STEPS.map(step => <option key={step} value={step}>{step ? `${step} m` : 'off'}</option>)}</select></label>
        <label className="editor-switch"><input type="checkbox" checked={motion} onChange={event => setMotion(event.target.checked)} /> Preview motion</label>
        <button type="button" className="editor-problem-count" data-errors={errors > 0} onClick={() => setBottom('problems')}>{errors} error{errors === 1 ? '' : 's'} · {warnings} warning{warnings === 1 ? '' : 's'}</button>
      </div>
      <div className="editor-body">
        <aside className="editor-panel editor-left" aria-label="Scene and catalog">
          <div className="editor-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'scene'} onClick={() => setTab('scene')}>Scene</button>
            <button type="button" role="tab" aria-selected={tab === 'add'} onClick={() => setTab('add')}>Add</button>
          </div>
          {tab === 'scene' ? <Outliner snapshot={snapshot} onSelect={(id, extend) => session.select(extend ? (snapshot.selection.includes(id) ? snapshot.selection.filter(item => item !== id) : [...snapshot.selection, id]) : [id])} /> : <AddPanel onAdd={addNode} />}
        </aside>
        <div className="editor-viewport">
          {store && <DashboardProvider store={store}><SceneCanvas assets={catalogAssets} className="editor-canvas" wheelZoom plugins={plugins} onReady={setRenderer} onSelect={onSelect} onPointer={onPointer} /></DashboardProvider>}
          {notice && <div className="editor-notice" role={notice.tone === 'error' ? 'alert' : 'status'} data-tone={notice.tone}><span>{notice.text}</span><button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}>×</button></div>}
          <p className="editor-help">Click to select · Shift+click to add · drag a selected node to move it · R rotates · arrows nudge · drag empty space to pan</p>
        </div>
        <aside className="editor-panel editor-right" aria-label="Inspector"><Inspector session={session} snapshot={snapshot} step={gridStep} onRefused={refuse} /></aside>
      </div>
      <div className="editor-bottom">
        <div className="editor-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={bottom === 'problems'} onClick={() => setBottom('problems')}>Problems ({snapshot.problems.length})</button>
          <button type="button" role="tab" aria-selected={bottom === 'history'} onClick={() => setBottom('history')}>History ({snapshot.undo.length})</button>
          <button type="button" role="tab" aria-selected={bottom === 'json'} onClick={() => setBottom('json')}>Scene JSON</button>
        </div>
        {bottom === 'problems' && (snapshot.problems.length ? <ul className="editor-problems">{snapshot.problems.map((problem, index) => <li key={index} data-severity={problem.severity}>
          <button type="button" disabled={!problem.nodeId || !findNode(snapshot, problem.nodeId)} onClick={() => problem.nodeId && session.select([problem.nodeId])}><strong>{problem.nodeId ?? 'scene'}</strong> <code>{problem.path}</code> {problem.message} <em>{problem.fix}</em></button></li>)}</ul>
          : <p className="editor-hint">No problems: the scene passes validateScene with the catalog rules.</p>)}
        {bottom === 'history' && <ol className="editor-history">{snapshot.undo.map((entry, index) => <li key={index} data-origin={entry.origin}>{entry.label}</li>)}{snapshot.redo.slice().reverse().map((entry, index) => <li key={`redo-${index}`} className="editor-redo">{entry.label}</li>)}</ol>}
        {bottom === 'json' && <pre className="editor-json" tabIndex={0}>{JSON.stringify(snapshot.document.definition, null, 2)}</pre>}
      </div>
    </div>
  </main>;
}

/** The node tree: containers list the nodes whose `parentId` or `attachment` names them. */
function Outliner({ snapshot, onSelect }: { snapshot: EditorSnapshot; onSelect: (id: string, extend: boolean) => void }) {
  const nodes = snapshot.document.definition.nodes;
  const ids = new Set(nodes.map(node => node.id));
  const holder = (node: SceneNode) => { const id = node.parentId ?? node.attachment?.nodeId; return id && ids.has(id) ? id : null; };
  const errors = new Set(snapshot.problems.filter(problem => problem.severity === 'error').map(problem => problem.nodeId));
  const row = (node: SceneNode, depth: number): ReactNode => <li key={node.id}>
    <button type="button" aria-pressed={snapshot.selection.includes(node.id)} style={{ paddingLeft: 8 + depth * 14 }} onClick={(event: ReactMouseEvent) => onSelect(node.id, event.shiftKey || event.ctrlKey || event.metaKey)}>
      <span className="editor-kind">{node.kind === 'asset' ? node.asset : node.kind}</span><span className="editor-name">{node.id}{node.label ? ` · ${node.label}` : ''}</span>{errors.has(node.id) && <span className="editor-error-dot" aria-label="has errors" />}
    </button>
    {nodes.some(child => holder(child) === node.id) && <ul>{nodes.filter(child => holder(child) === node.id).map(child => row(child, depth + 1))}</ul>}
  </li>;
  return <ul className="editor-outliner" aria-label="Scene nodes">{nodes.filter(node => !holder(node)).map(node => row(node, 0))}</ul>;
}

/** Catalog search by name, key, kit and purpose, plus primitive nodes. */
function AddPanel({ onAdd }: { onAdd: (base: string, template: NodeTemplate) => void }) {
  const [query, setQuery] = useState('');
  const [kit, setKit] = useState<CatalogKit | 'all'>('all');
  const results = searchCatalog(query, kit);
  return <div className="editor-add">
    <input type="search" aria-label="Search the catalog" placeholder="Search 160+ models, e.g. rack, forklift" value={query} onChange={event => setQuery(event.target.value)} />
    <select aria-label="Kit" value={kit} onChange={event => setKit(event.target.value as CatalogKit | 'all')}><option value="all">All kits</option>{CATALOG_KITS.map(item => <option key={item} value={item}>{kitName(item)}</option>)}</select>
    <h3>Primitives</h3>
    <div className="editor-primitives">{editorPrimitives.map(primitive => <button type="button" key={primitive.key} onClick={() => onAdd(primitive.key, primitive.node)}>{primitive.name}</button>)}</div>
    <h3>Catalog models ({results.length})</h3>
    <ul className="editor-catalog">{results.map(entry => <li key={entry.asset}><button type="button" onClick={() => onAdd(entry.asset, { kind: 'asset', asset: entry.asset })} title={entry.purpose}>
      <strong>{entry.name}</strong><small>{kitName(entry.kit)} · {entry.asset}</small></button></li>)}</ul>
    <p className="editor-hint">A new node is placed at the centre of the view, snapped to the grid.</p>
  </div>;
}
