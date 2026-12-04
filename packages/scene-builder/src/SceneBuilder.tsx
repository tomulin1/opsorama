import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent, type ReactNode } from 'react';
import { AlertTriangle, Anchor, Bot, Braces, Copy, FilePlus2, FolderOpen, History, LayoutGrid, Layers, PenTool, Plus, Redo2, RotateCw, Save, Trash2, Undo2, X } from 'lucide-react';
import { createSceneStore, type SceneDefinition, type SceneNode, type SceneSettingsPatch, type SceneStore, type Selection, type Vec3 } from '@opsorama/core';
import { alignOperations, arrayOperations, createEditorSession, placeOnFloor, distributeOperations, editorViewNodes, groupOperations, reparentOperations, ungroupOperations, uniqueNodeId, type EditorProblem, type EditorSession, type EditorSnapshot, type SceneOperation } from '@opsorama/editor';
import { createEditorCapturePlugin, createEditorDragPlugin, createEditorRotateHandlePlugin, type EditorSnapTarget } from '@opsorama/editor/three';
import type { BridgeReply, BridgeRequest } from '@opsorama/editor';
import { describeSnapshotChange, type BridgeStatus, type EditorBridgeLink } from './bridge-client';
import { assetValidator, type ScenePointerEvent, type SceneRenderer } from '@opsorama/three';
import { assetDescriptors, catalogAssets } from '@opsorama/objects';
import { DashboardProvider, SceneCanvas } from '@opsorama/react';
import { DataPanel, StatusBadge } from '@opsorama/react/ui';
import { BuilderZoom } from './hud';
import { snapToGrid, starterScene, type NodeTemplate } from './catalog';
import { Inspector } from './Inspector';
import { AgentGuide } from './AgentGuide';
import { settingsChange, viewSettings } from './view-settings';
import { AddPanel, ArrangePanel, Outliner, ReviewPanel } from './panels';

const validateAsset = assetValidator(catalogAssets);
/** Grid steps offered for snapping, in metres; 0 turns snapping off. */
const GRID_STEPS = [0, 0.1, 0.25, 0.5, 1] as const;
const ROTATE_STEP = Math.PI / 12;
/** Browser storage key of the autosaved document; the editor works without it. */
const AUTOSAVE_KEY = 'opsorama-editor:document:v1';
const DEFAULT_ZOOM = 1;

type FloatingPanel = 'arrange' | 'problems' | 'history' | 'json';
const FLOATING: Record<FloatingPanel, { title: string; icon: ReactNode }> = {
  arrange: { title: 'Arrange', icon: <LayoutGrid size={16} /> },
  problems: { title: 'Problems', icon: <AlertTriangle size={16} /> },
  history: { title: 'History', icon: <History size={16} /> },
  json: { title: 'Scene JSON', icon: <Braces size={16} /> },
};

const findNode = (snapshot: EditorSnapshot, id: string) => snapshot.document.definition.nodes.find(node => node.id === id);
const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);
/** The first problem worth showing: a located problem before the summary rule `new-error`. */
const describe = (problems: readonly EditorProblem[]) => { const problem = problems.find(item => item.rule !== 'new-error') ?? problems[0]; return problem ? `${problem.nodeId ? `${problem.nodeId}: ` : ''}${problem.message} ${problem.fix}` : 'The change was refused.'; };
const normalizeAngle = (angle: number) => Number(Math.atan2(Math.sin(angle), Math.cos(angle)).toFixed(6)) || 0;


/**
 * The builder keeps nodes on the floor: every transaction, from the person or an agent, goes through `placeOnFloor`, so a
 * position's height is 0 unless the node is carried by another one. Opened files keep their heights; the inspector offers to
 * put a raised node on the floor.
 */
function onTheFloor(session: EditorSession): EditorSession {
  return { ...session, apply: transaction => session.apply({ ...transaction, operations: placeOnFloor(transaction.operations ?? [], session.getSnapshot().document.definition.nodes).operations }) };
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

/**
 * Commits a stream of changes from one pointer gesture (a drag or a handle) as transactions of one group, so the gesture is
 * one undo step, and undoes the group when the gesture is cancelled.
 */
function gestureCommitter(session: EditorSession, refuse: (problems: readonly EditorProblem[]) => void, prefix: string) {
  let group: string | null = null, applied = false, count = 0;
  return (phase: 'move' | 'end' | 'cancel', label: string, operations: SceneOperation[]) => {
    if (phase === 'cancel') { if (applied) session.undo(); group = null; applied = false; return; }
    group ??= `${prefix}-${++count}`;
    if (operations.length) { const result = session.apply({ label, group, operations }); if (result.ok) applied = true; else refuse(result.problems); }
    if (phase === 'end') { group = null; applied = false; }
  };
}

const BRIDGE_STATUS: Record<BridgeStatus, { label: string; tone: 'success' | 'warning' | 'critical' }> = {
  live: { label: 'Live', tone: 'success' }, reconnecting: { label: 'Reconnecting', tone: 'warning' }, replaced: { label: 'Open in another tab', tone: 'critical' }, closed: { label: 'Disconnected', tone: 'critical' },
};

export interface SceneBuilderProps {
  /**
   * The local bridge of `opsorama edit`. With it the editor opens the bridge's scene file, applies the requests of coding
   * agents and changes on disk as undoable steps, reports every edit so the file stays in sync, and keeps no browser copy.
   */
  bridge?: EditorBridgeLink;
}

/** The scene builder: a full-size scene with docked bars and floating panels. Mounted by `mountSceneBuilder`. */
export function SceneBuilder({ bridge }: SceneBuilderProps = {}) {
  const [session] = useState(() => onTheFloor(createEditorSession(bridge ? { definition: bridge.initial.document.definition, settings: bridge.initial.document.settings, validateAsset } : { definition: starterScene, validateAsset })));
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const [store, setStore] = useState<SceneStore | null>(null);
  const [renderer, setRenderer] = useState<SceneRenderer | null>(null);
  const rendererRef = useRef<SceneRenderer | null>(null);
  const [gridStep, setGridStep] = useState<number>(0.5);
  const [anchorSnap, setAnchorSnap] = useState(true);
  const [motion, setMotion] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [snapLabel, setSnapLabel] = useState<string | null>(null);
  const [tab, setTab] = useState<'scene' | 'add'>('scene');
  const [floating, setFloating] = useState<FloatingPanel | null>(null);
  const [guide, setGuide] = useState(false);
  const [fileName, setFileName] = useState(() => bridge ? bridge.initial.file.split(/[\\/]/).pop()! : 'Starter warehouse');
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus | null>(bridge ? 'live' : null);
  const [capture] = useState(() => createEditorCapturePlugin());
  const latest = useRef({ snapshot, gridStep, anchorSnap }); latest.current = { snapshot, gridStep, anchorSnap };
  const fileInput = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLElement>(null);
  // The docked bars wrap on narrow screens: publish their real heights so the side panels stay between them.
  const hasStore = store !== null;
  useEffect(() => {
    const viewport = viewportRef.current;
    const bars = ([['.editor-topbar', '--editor-top-bar'], ['.editor-bottombar', '--editor-bottom-bar']] as const).map(([selector, variable]) => [viewport?.querySelector<HTMLElement>(selector), variable] as const);
    if (!viewport || bars.some(([bar]) => !bar)) return;
    const measure = () => { for (const [bar, variable] of bars) viewport.style.setProperty(variable, `${Math.ceil(bar!.getBoundingClientRect().height)}px`); };
    const observer = new ResizeObserver(measure);
    for (const [bar] of bars) observer.observe(bar!);
    measure();
    return () => { observer.disconnect(); for (const [, variable] of bars) viewport.style.removeProperty(variable); };
  }, [hasStore]);

  const refuse = useCallback((problems: readonly EditorProblem[]) => setNotice({ tone: 'error', text: describe(problems) }), []);
  const fail = useCallback((error: unknown) => setNotice({ tone: 'error', text: (error as Error).message }), []);
  const apply = useCallback((label: string, operations: SceneOperation[], select?: readonly string[]) => {
    const result = session.apply({ label, operations });
    if (!result.ok) { refuse(result.problems); return false; }
    setNotice(null);
    if (select) session.select(select);
    return true;
  }, [session, refuse]);

  // Restore the last document from this browser once, as an undoable step; a missing or unreadable copy is ignored. With
  // the bridge the file on disk is the copy.
  useEffect(() => {
    if (bridge) return;
    let saved: string | null = null;
    try { saved = window.localStorage.getItem(AUTOSAVE_KEY); } catch { /* storage unavailable */ }
    if (!saved) return;
    try { const result = session.load(readSceneFile(JSON.parse(saved)), { label: 'Restore last session', origin: 'file' }); if (result.ok) { setFileName('Last session'); setNotice({ tone: 'info', text: 'Restored the scene from your last visit. Undo returns to the starter scene.' }); } }
    catch { /* not JSON: keep the starter scene */ }
  }, [bridge, session]);
  useEffect(() => {
    if (bridge) return;
    const timer = setTimeout(() => { try { window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(snapshot.document)); } catch { /* storage unavailable */ } }, 500);
    return () => clearTimeout(timer);
  }, [bridge, snapshot.document]);

  // The bridge: report each change of the document or selection, and handle the bridge's requests as undoable steps.
  const reported = useRef(session.getSnapshot());
  useEffect(() => {
    if (!bridge) return;
    // A request's own change goes back in its reply, not as a separate report.
    let handling = false;
    const report = () => {
      if (handling) return;
      const before = reported.current, after = session.getSnapshot();
      if (before.revision === after.revision && before.selection === after.selection) return;
      reported.current = after;
      const { label, origin } = before.revision === after.revision ? { label: 'Select', origin: 'user' as const } : describeSnapshotChange(before, after);
      bridge.report(() => ({ document: after.revision === before.revision ? undefined : after.document, selection: after.selection, label, origin }));
    };
    const unsubscribe = session.subscribe(report);
    const stop = bridge.onStatus((status, problem) => { setBridgeStatus(status); if (problem) setNotice({ tone: 'error', text: `${problem.message} ${problem.fix}` }); });
    const answer = (label: string, origin: 'ai' | 'file', extra: { image?: string } = {}): BridgeReply => {
      const current = session.getSnapshot(); reported.current = current;
      return { ok: true, document: current.document, selection: current.selection, label, origin, ...extra };
    };
    bridge.setRequestHandler(async (request: BridgeRequest): Promise<BridgeReply> => {
      if (request.kind === 'apply') {
        handling = true;
        let result; try { result = session.apply({ operations: request.operations as SceneOperation[], label: request.label, origin: 'ai', group: request.group }); } finally { handling = false; }
        if (!result.ok) return result;
        setNotice({ tone: 'info', text: `Agent: ${request.label}. Undo reverts it.` });
        return answer(request.label, 'ai');
      }
      if (request.kind === 'load') {
        handling = true;
        let result; try { result = session.load(request.document, { label: request.label, origin: 'file' }); } finally { handling = false; }
        if (!result.ok) return result;
        setNotice({ tone: 'info', text: `${request.label}. Undo reverts it.` });
        return answer(request.label, 'file');
      }
      try {
        const view = rendererRef.current;
        if (request.node !== undefined) {
          if (!view) throw new Error('The view is still loading.');
          if (!session.getSnapshot().document.definition.nodes.some(node => node.id === request.node)) return { ok: false, problems: [{ path: '/node', rule: 'unknown-node', severity: 'error', nodeId: request.node, message: `There is no node ${request.node}.`, fix: 'Use a node ID from opsorama editor state.' }] };
          // Centre the node for the image only (the zoom stays), then return to the person's view.
          const previous = view.getCameraView();
          await view.frame(request.node);
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const image = capture.capture();
          void view.setCameraView(previous);
          return answer('Capture', 'ai', { image });
        }
        return answer('Capture', 'ai', { image: capture.capture() });
      } catch (error) {
        return { ok: false, problems: [{ path: '', rule: 'transaction-object', severity: 'error', message: (error as Error).message, fix: 'Wait until the editor page shows the scene, then capture again.' }] };
      }
    });
    return () => { unsubscribe(); stop(); };
  }, [bridge, session, capture]);

  // The viewport draws its own store, fed from the editor snapshot.
  useEffect(() => {
    const created = createSceneStore({ schemaVersion: 1, nodes: [] }, viewSettings(latest.current.snapshot.document.settings, false), { validateAsset });
    setStore(created);
    return () => created.dispose();
  }, []);
  useEffect(() => {
    if (!store) return;
    try { store.replace(editorViewNodes(snapshot)); }
    catch (error) { setNotice({ tone: 'error', text: `The viewport keeps the last drawable scene: ${(error as Error).message}` }); }
  }, [store, snapshot]);
  const configured = useRef<SceneSettingsPatch>({});
  useEffect(() => {
    if (!store) return;
    const next = viewSettings(snapshot.document.settings, motion);
    store.configure(settingsChange(configured.current, next));
    configured.current = next;
  }, [store, snapshot.document.settings, motion]);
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
  const onReady = useCallback((ready: SceneRenderer) => { rendererRef.current = ready; setRenderer(ready); }, []);

  // In-scene tools: handles on the primary selection (listed first, so they take the press) and dragging of the selection.
  const plugins = useMemo(() => {
    const drag = gestureCommitter(session, refuse, 'drag'), handle = gestureCommitter(session, refuse, 'handle');
    /** Declared anchors of the models that are not being dragged, as snap targets in world space. */
    const anchorTargets = (): EditorSnapTarget[] => {
      const { snapshot: current, anchorSnap: enabled } = latest.current, view = rendererRef.current;
      if (!enabled || !view) return [];
      const moving = new Set(current.selection), targets: EditorSnapTarget[] = [];
      for (const node of current.document.definition.nodes) {
        if (moving.has(node.id) || node.kind !== 'asset') continue;
        for (const anchor of assetDescriptors[node.asset]?.interaction.anchors ?? []) {
          const pose = view.getAnchor(node.id, anchor.name);
          if (pose) targets.push({ point: pose.position as Vec3, label: `${node.id} · ${anchor.name}` });
        }
      }
      return targets;
    };
    return [
      capture.plugin,
      createEditorRotateHandlePlugin({
        target: () => { const { snapshot: current } = latest.current; const node = current.selection.length === 1 ? findNode(current, current.selection[0]) : undefined; return node && !node.attachment && node.kind !== 'ground' ? node.id : null; },
        node: id => findNode(latest.current.snapshot, id),
        onChange: event => handle(event.phase, `Rotate ${event.id}`, event.rotation ? [{ op: 'update', id: event.id, set: { rotation: event.rotation } }] : []),
      }),
      createEditorDragPlugin({
        draggable: () => latest.current.snapshot.selection,
        node: id => findNode(latest.current.snapshot, id),
        gridStep: () => latest.current.gridStep,
        snapTargets: anchorTargets,
        onDrag: event => {
          setSnapLabel(event.phase === 'move' ? event.snappedTo ?? null : null);
          drag(event.phase, event.moves.length === 1 ? `Move ${event.primaryId}` : `Move ${event.moves.length} nodes`, event.moves.map(move => ({ op: 'update', id: move.id, set: { position: move.position } })));
        },
      }),
    ];
  }, [session, refuse, capture]);

  const placeAt = useCallback((): Vec3 => { const [x, , z] = snapToGrid((renderer?.getCameraView().target ?? [0, 0, 0]) as Vec3, latest.current.gridStep); return [x, 0, z]; }, [renderer]);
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
  /** Runs a layout helper; it throws an actionable error for a selection it cannot handle. */
  const arrange = useCallback((label: string, build: (nodes: readonly SceneNode[], selection: readonly string[]) => SceneOperation[], select?: (operations: SceneOperation[]) => readonly string[]) => {
    const current = session.getSnapshot();
    try { const operations = build(current.document.definition.nodes, current.selection); if (operations.length) apply(label, operations, select?.(operations)); }
    catch (error) { fail(error); }
  }, [session, apply, fail]);
  const arrangeActions = useMemo(() => ({
    align: (axis: 'x' | 'z') => arrange(`Centre on ${axis}`, (nodes, ids) => alignOperations(nodes, ids, axis, 'center')),
    distribute: (axis: 'x' | 'z') => arrange(`Space along ${axis}`, (nodes, ids) => distributeOperations(nodes, ids, axis)),
    group: () => { const id = uniqueNodeId('group', session.getSnapshot().document.definition.nodes.map(node => node.id)); arrange(`Group as ${id}`, (nodes, ids) => groupOperations(nodes, ids, id), () => [id]); },
    ungroup: () => arrange('Ungroup', (nodes, ids) => { if (!ids.length) throw new Error('Select a group to ungroup.'); return ungroupOperations(nodes, ids.at(-1)!); }, operations => operations.flatMap(operation => operation.op === 'update' ? [operation.id] : [])),
    array: (columns: number, rows: number, spacing: [number, number]) => arrange(`Array ${columns} × ${rows}`, (nodes, ids) => { if (!ids.length) throw new Error('Select a node to repeat.'); return arrayOperations(nodes, ids.at(-1)!, { columns, rows, spacing }); }),
  }), [arrange, session]);
  const reparent = useCallback((ids: readonly string[], parentId: string | null) => arrange(parentId ? `Move into ${parentId}` : 'Move to the scene', nodes => reparentOperations(nodes, ids, parentId)), [arrange]);

  const newScene = () => { const result = session.load({ definition: { schemaVersion: 1, nodes: [{ id: 'floor', kind: 'ground', size: [24, 16] }] } }, { label: 'New scene', origin: 'user' }); if (result.ok) { setFileName('Untitled scene'); setNotice({ tone: 'info', text: 'Started a new scene. Undo brings the previous one back.' }); } };
  const openFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    let parsed: unknown;
    try { parsed = JSON.parse(await file.text()); } catch { setNotice({ tone: 'error', text: `${file.name} is not JSON. Open a scene definition such as { "schemaVersion": 1, "nodes": [] }.` }); return; }
    const result = session.load(readSceneFile(parsed), { label: `Open ${file.name}`, origin: 'file' });
    if (!result.ok) { refuse(result.problems); return; }
    setFileName(file.name);
    const errors = session.getSnapshot().problems.filter(problem => problem.severity === 'error').length;
    setNotice({ tone: errors ? 'error' : 'info', text: errors ? `Opened ${file.name} with ${errors} error${errors === 1 ? '' : 's'}; nodes with errors are not drawn until fixed (see Problems).` : `Opened ${file.name}.` });
    if (errors) setFloating('problems');
  };
  const saveScene = () => download(fileName.endsWith('.json') ? fileName : 'scene.json', `${JSON.stringify(snapshot.document.definition, null, 2)}\n`);

  // Keyboard shortcuts, except while typing in a field or while a gesture handles the key.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      // Shortcuts act on the scene, not while typing or while a dialog (the agent guide) is open.
      if (event.defaultPrevented || isTyping(event.target) || (event.target instanceof Element && event.target.closest('dialog'))) return;
      const command = event.ctrlKey || event.metaKey, step = latest.current.gridStep || 0.1;
      const actions: Record<string, () => void> = {
        z: () => command && (event.shiftKey ? session.redo() : session.undo()),
        y: () => command && session.redo(),
        d: () => command && duplicateSelection(),
        g: () => command && (event.shiftKey ? arrangeActions.ungroup() : arrangeActions.group()),
        r: () => !command && rotateSelection(event.shiftKey ? -1 : 1),
        Delete: removeSelection, Backspace: removeSelection,
        Escape: () => session.select([]),
        ArrowLeft: () => nudgeSelection(-step, 0), ArrowRight: () => nudgeSelection(step, 0),
        ArrowUp: () => nudgeSelection(0, -step), ArrowDown: () => nudgeSelection(0, step),
      };
      const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!action || (event.key.startsWith('Arrow') && !session.getSnapshot().selection.length)) return;
      if (['z', 'y', 'd', 'g'].includes(event.key.toLowerCase()) && !command) return;
      event.preventDefault(); action();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [session, duplicateSelection, rotateSelection, removeSelection, nudgeSelection, arrangeActions]);

  const errors = snapshot.problems.filter(problem => problem.severity === 'error').length, warnings = snapshot.problems.length - errors;
  const hasSelection = snapshot.selection.length > 0;
  const toggle = (panel: FloatingPanel) => setFloating(current => current === panel ? null : panel);
  const status = errors ? { label: `${errors} error${errors === 1 ? '' : 's'}`, tone: 'critical' as const } : warnings ? { label: `${warnings} warning${warnings === 1 ? '' : 's'}`, tone: 'warning' as const } : { label: 'Valid', tone: 'success' as const };

  return <div className="sb-page scene-builder">
    <section ref={viewportRef} className="sb-viewport editor-viewport" aria-label="Scene editor" data-floating={floating ?? 'none'} data-left-panel={hasSelection ? 'none' : 'browser'}>
      {store ? <DashboardProvider store={store}>
        <div className="sb-scene-surface"><SceneCanvas assets={catalogAssets} className="sb-canvas" wheelZoom plugins={plugins} onReady={onReady} onSelect={onSelect} onPointer={onPointer} /></div>

        <DataPanel className="editor-bar editor-topbar editor-navigation" label="Document" density="compact">
          <div className="editor-document"><span className="sb-symbol dp-tone" data-tone="info"><PenTool size={16} /></span><div className="editor-document-title"><span className="sb-eyebrow">SCENE EDITOR</span><h1 title={fileName}>{fileName}</h1></div></div>
          <div className="editor-file-actions">
            <button type="button" onClick={newScene}><FilePlus2 size={14} />New</button>
            <button type="button" onClick={() => fileInput.current?.click()}><FolderOpen size={14} />Open</button>
            {bridge && bridgeStatus
              ? <button type="button" className="editor-bridge" onClick={() => setGuide(true)} title={`Every change is saved to ${bridge.initial.file}. Shows how to work with a coding agent.`}><Bot size={14} aria-hidden="true" />Agent bridge<StatusBadge label={BRIDGE_STATUS[bridgeStatus].label} tone={BRIDGE_STATUS[bridgeStatus].tone} /></button>
              : <>
                <button type="button" onClick={saveScene}><Save size={14} />Save</button>
                <button type="button" onClick={() => setGuide(true)} title="Build the scene with a coding agent"><Bot size={14} />Agent</button>
              </>}
            <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={openFile} />
            <button type="button" className="editor-status" onClick={() => setFloating('problems')} aria-label={`${status.label}. Show problems`}><StatusBadge label={status.label} tone={status.tone} /></button>
          </div>
        </DataPanel>
        <AgentGuide open={guide} onClose={() => setGuide(false)} file={bridge?.initial.file} />

        <div className="editor-left">
          <DataPanel className="editor-browser" label="Scene and catalog" density="compact" slots={{ header: <div className="sb-side-tabs" role="group" aria-label="Left panel">
            <button type="button" aria-pressed={tab === 'scene'} onClick={() => setTab('scene')}><Layers size={14} />Scene<small>{snapshot.document.definition.nodes.length}</small></button>
            <button type="button" aria-pressed={tab === 'add'} onClick={() => setTab('add')}><Plus size={14} />Add</button>
          </div> }}>
            {tab === 'scene' ? <Outliner snapshot={snapshot} onReparent={reparent} onSelect={(id, extend) => session.select(extend ? (snapshot.selection.includes(id) ? snapshot.selection.filter(item => item !== id) : [...snapshot.selection, id]) : [id])} /> : <AddPanel onAdd={addNode} />}
          </DataPanel>
        </div>

        <DataPanel className="sb-side-panel editor-inspector-panel" label="Inspector" density="compact">
          <Inspector session={session} snapshot={snapshot} step={gridStep} onRefused={refuse} />
        </DataPanel>

        {floating && <DataPanel className="editor-floating" title={FLOATING[floating].title} label={FLOATING[floating].title} density="compact" slots={{ icon: FLOATING[floating].icon, actions: <button type="button" className="sb-icon-button" aria-label={`Close ${FLOATING[floating].title.toLowerCase()}`} onClick={() => setFloating(null)}><X size={16} /></button> }}>
          {floating === 'arrange' ? <ArrangePanel snapshot={snapshot} actions={arrangeActions} /> : <ReviewPanel view={floating} snapshot={snapshot} onSelect={id => session.select([id])} />}
        </DataPanel>}

        {(notice || snapLabel) && <div className="editor-notice" role={notice?.tone === 'error' && !snapLabel ? 'alert' : 'status'} data-tone={snapLabel ? 'snap' : notice?.tone}>
          {snapLabel ? <><Anchor size={14} aria-hidden="true" /><span>Snapped to {snapLabel}</span></> : <><span>{notice!.text}</span><button type="button" className="sb-icon-button" aria-label="Dismiss" onClick={() => setNotice(null)}><X size={14} /></button></>}
        </div>}

        <DataPanel className="editor-bar editor-bottombar sb-viewport-toolbar editor-toolbar" label="Editor tools" density="compact">
          <div className="sb-toolbar-group" role="group" aria-label="History">
            <button type="button" onClick={() => session.undo()} disabled={!snapshot.undo.length} title={snapshot.undo.at(-1) ? `Undo ${snapshot.undo.at(-1)!.label} (Ctrl+Z)` : 'Nothing to undo'}><Undo2 size={14} />Undo</button>
            <button type="button" onClick={() => session.redo()} disabled={!snapshot.redo.length} title={snapshot.redo.at(-1) ? `Redo ${snapshot.redo.at(-1)!.label} (Ctrl+Shift+Z)` : 'Nothing to redo'}><Redo2 size={14} />Redo</button>
          </div>
          <div className="sb-toolbar-group editor-tool-divider" role="group" aria-label="Selection">
            <button type="button" onClick={() => rotateSelection(1)} disabled={!hasSelection} title="Rotate 15° (R, Shift+R back)"><RotateCw size={14} />Rotate</button>
            <button type="button" onClick={duplicateSelection} disabled={!hasSelection} title="Duplicate (Ctrl+D)"><Copy size={14} />Duplicate</button>
            <button type="button" onClick={removeSelection} disabled={!hasSelection} title="Remove (Delete)"><Trash2 size={14} />Remove</button>
            <button type="button" aria-pressed={floating === 'arrange'} onClick={() => toggle('arrange')} title="Align, distribute, group and array"><LayoutGrid size={14} />Arrange</button>
          </div>
          <div className="sb-toolbar-group editor-tool-divider" role="group" aria-label="Snapping">
            <label className="editor-snap"><span>Grid</span><select aria-label="Grid snapping" value={gridStep} onChange={event => setGridStep(Number(event.target.value))}>{GRID_STEPS.map(step => <option key={step} value={step}>{step ? `${step} m` : 'Off'}</option>)}</select></label>
            <button type="button" aria-pressed={anchorSnap} onClick={() => setAnchorSnap(value => !value)} title="Snap dragged nodes to the anchors of other models"><Anchor size={14} />Anchors</button>
          </div>
          <div className="sb-toolbar-group editor-tool-divider" role="group" aria-label="Review">
            <button type="button" aria-pressed={floating === 'problems'} onClick={() => toggle('problems')}><AlertTriangle size={14} />Problems{snapshot.problems.length ? <span className="editor-count" data-tone={errors ? 'critical' : 'warning'}>{snapshot.problems.length}</span> : null}</button>
            <button type="button" aria-pressed={floating === 'history'} onClick={() => toggle('history')}><History size={14} />History</button>
            <button type="button" aria-pressed={floating === 'json'} onClick={() => toggle('json')}><Braces size={14} />JSON</button>
          </div>
          <label className="sb-motion"><input type="checkbox" checked={motion} onChange={event => setMotion(event.target.checked)} />Preview motion</label>
          <span className="editor-shortcuts">Drag to move · ring turns · Shift+click adds</span>
          <BuilderZoom rendererRef={rendererRef} defaultZoom={DEFAULT_ZOOM} />
        </DataPanel>
      </DashboardProvider> : <div className="sb-scene-surface" />}
    </section>
  </div>;
}
