'use client';
import { useEffect, useState, type DragEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import Image from 'next/image';
import { AlignHorizontalDistributeCenter, AlignHorizontalJustifyCenter, AlignVerticalDistributeCenter, AlignVerticalJustifyCenter, Box, ChevronRight, CornerLeftUp, Group, LayoutGrid, Search, Ungroup } from 'lucide-react';
import type { SceneNode } from '@opsorama/core';
import { MAX_ARRAY_COPIES, type EditorSnapshot } from '@opsorama/editor';
import { CATALOG_KITS, type CatalogKit } from '@opsorama/objects';
import { catalogObjects } from '@/features/docs/objects';
import { editorPrimitives, kitName, searchCatalog, type NodeTemplate } from './catalog';

/** MIME type of node IDs dragged inside the outliner. */
const NODE_DRAG_TYPE = 'application/x-opsorama-nodes';

/** The node tree. Containers list the nodes whose `parentId` or `attachment` names them; rows drop onto groups and assets. */
export function Outliner({ snapshot, onSelect, onReparent }: { snapshot: EditorSnapshot; onSelect: (id: string, extend: boolean) => void; onReparent: (ids: readonly string[], parentId: string | null) => void }) {
  const nodes = snapshot.document.definition.nodes;
  const ids = new Set(nodes.map(node => node.id));
  const holder = (node: SceneNode) => { const id = node.parentId ?? node.attachment?.nodeId; return id && ids.has(id) ? id : null; };
  const errors = new Set(snapshot.problems.filter(problem => problem.severity === 'error').map(problem => problem.nodeId));
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [over, setOver] = useState<string | null>(null);
  const dragged = (event: DragEvent) => { try { return JSON.parse(event.dataTransfer.getData(NODE_DRAG_TYPE)) as string[]; } catch { return []; } };
  const start = (event: DragEvent, node: SceneNode) => {
    const moving = snapshot.selection.includes(node.id) ? snapshot.selection : [node.id];
    event.dataTransfer.setData(NODE_DRAG_TYPE, JSON.stringify(moving)); event.dataTransfer.effectAllowed = 'move';
  };
  const target = (id: string | null) => ({
    onDragOver: (event: DragEvent) => { if (event.dataTransfer.types.includes(NODE_DRAG_TYPE)) { event.preventDefault(); setOver(id ?? '#scene'); } },
    onDragLeave: () => setOver(null),
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(null); const moving = dragged(event).filter(item => item !== id); if (moving.length) onReparent(moving, id); },
  });
  const row = (node: SceneNode, depth: number): ReactNode => {
    const children = nodes.filter(child => holder(child) === node.id), open = !collapsed.has(node.id), container = node.kind === 'group' || node.kind === 'asset';
    return <li key={node.id}>
      <div className="editor-tree-row" data-selected={snapshot.selection.includes(node.id) || undefined} data-drop={over === node.id || undefined} style={{ paddingLeft: 6 + depth * 14 }} {...(container ? target(node.id) : {})}>
        {children.length ? <button type="button" className="editor-tree-toggle" aria-label={open ? `Collapse ${node.id}` : `Expand ${node.id}`} aria-expanded={open} onClick={() => setCollapsed(previous => { const next = new Set(previous); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })}><ChevronRight size={13} /></button> : <span className="editor-tree-toggle" />}
        <button type="button" className="editor-tree-node" draggable={!node.attachment} onDragStart={event => start(event, node)} aria-pressed={snapshot.selection.includes(node.id)} onClick={(event: ReactMouseEvent) => onSelect(node.id, event.shiftKey || event.ctrlKey || event.metaKey)}>
          <span className="editor-kind" data-kind={node.kind}>{node.kind === 'asset' ? node.asset : node.kind}</span>
          <span className="editor-name">{node.id}{node.label ? <small> · {node.label}</small> : null}</span>
          {errors.has(node.id) && <span className="editor-error-dot" role="img" aria-label="has errors" />}
        </button>
      </div>
      {children.length > 0 && open && <ul>{children.map(child => row(child, depth + 1))}</ul>}
    </li>;
  };
  return <div className="editor-outliner">
    <div className="editor-tree-root" data-drop={over === '#scene' || undefined} {...target(null)}><CornerLeftUp size={13} />Drop here to move to the scene</div>
    <ul aria-label="Scene nodes">{nodes.filter(node => !holder(node)).map(node => row(node, 0))}</ul>
    <p className="editor-hint">Drag rows onto a group or an asset to put them inside; they keep their place in the world.</p>
  </div>;
}

/** Live catalog thumbnails, rendered once per model in one temporary WebGL context and cached. */
function useThumbnails(assets: readonly string[]) {
  const [images, setImages] = useState<Record<string, string>>({});
  const key = assets.join('|');
  useEffect(() => {
    const abort = new AbortController();
    const items = assets.map(asset => catalogObjects.find(item => item.asset === asset && item.slug === asset)).filter(item => !!item);
    void import('@/features/docs/object-rendering').then(({ renderThumbnails }) => abort.signal.aborted ? undefined : renderThumbnails(items, (slug, image) => setImages(previous => previous[slug] === image ? previous : { ...previous, [slug]: image }), abort.signal)).catch(() => {});
    return () => abort.abort();
    // `key` stands for the asset list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return images;
}

const VISIBLE_THUMBNAILS = 24;

/** Catalog search by name, key, kit and purpose, plus primitive nodes. */
export function AddPanel({ onAdd }: { onAdd: (base: string, template: NodeTemplate) => void }) {
  const [query, setQuery] = useState('');
  const [kit, setKit] = useState<CatalogKit | 'all'>('all');
  const results = searchCatalog(query, kit);
  const images = useThumbnails(results.slice(0, VISIBLE_THUMBNAILS).map(entry => entry.asset));
  return <div className="editor-add">
    <div className="editor-search"><Search size={14} aria-hidden="true" /><input type="search" aria-label="Search the catalog" placeholder="Search 160+ models" value={query} onChange={event => setQuery(event.target.value)} /></div>
    <select aria-label="Kit" value={kit} onChange={event => setKit(event.target.value as CatalogKit | 'all')}><option value="all">All kits</option>{CATALOG_KITS.map(item => <option key={item} value={item}>{kitName(item)}</option>)}</select>
    <h3>Primitives</h3>
    <div className="editor-primitives">{editorPrimitives.map(primitive => <button type="button" key={primitive.key} onClick={() => onAdd(primitive.key, primitive.node as NodeTemplate)}>{primitive.name}</button>)}</div>
    <h3>Catalog · {results.length}</h3>
    <ul className="editor-catalog">{results.map((entry, index) => <li key={entry.asset}><button type="button" onClick={() => onAdd(entry.asset, { kind: 'asset', asset: entry.asset })} title={entry.purpose}>
      <span className="editor-thumb">{images[entry.asset] && index < VISIBLE_THUMBNAILS ? <Image unoptimized src={images[entry.asset]} alt="" width={120} height={85} /> : <Box size={20} strokeWidth={1.3} aria-hidden="true" />}</span>
      <strong>{entry.name}</strong><small>{kitName(entry.kit)}</small></button></li>)}</ul>
    <p className="editor-hint">A new node lands at the centre of the view, snapped to the grid. Thumbnails show the first {VISIBLE_THUMBNAILS} results.</p>
  </div>;
}

export interface ArrangeActions {
  align: (axis: 'x' | 'z') => void;
  distribute: (axis: 'x' | 'z') => void;
  group: () => void;
  ungroup: () => void;
  array: (columns: number, rows: number, spacing: [number, number]) => void;
}

/** Align, distribute, group and array tools for the selection. */
export function ArrangePanel({ snapshot, actions }: { snapshot: EditorSnapshot; actions: ArrangeActions }) {
  const count = snapshot.selection.length;
  const primary = snapshot.document.definition.nodes.find(node => node.id === snapshot.selection.at(-1));
  const [columns, setColumns] = useState(4), [rows, setRows] = useState(1), [dx, setDx] = useState(2.8), [dz, setDz] = useState(3);
  const copies = columns * rows - 1;
  return <div className="editor-arrange">
    <section><h3>Align and distribute <small>{count} selected</small></h3>
      <div className="editor-tool-grid">
        <button type="button" disabled={count < 2} onClick={() => actions.align('x')}><AlignHorizontalJustifyCenter size={16} />Centre on x</button>
        <button type="button" disabled={count < 2} onClick={() => actions.align('z')}><AlignVerticalJustifyCenter size={16} />Centre on z</button>
        <button type="button" disabled={count < 3} onClick={() => actions.distribute('x')}><AlignHorizontalDistributeCenter size={16} />Space along x</button>
        <button type="button" disabled={count < 3} onClick={() => actions.distribute('z')}><AlignVerticalDistributeCenter size={16} />Space along z</button>
      </div>
    </section>
    <section><h3>Group</h3>
      <div className="editor-tool-grid">
        <button type="button" disabled={!count} onClick={actions.group}><Group size={16} />Group selection</button>
        <button type="button" disabled={primary?.kind !== 'group'} onClick={actions.ungroup}><Ungroup size={16} />Ungroup</button>
      </div>
    </section>
    <section><h3>Array <small>{primary ? `of ${primary.id}` : 'select a node'}</small></h3>
      <div className="editor-array">
        <label>Columns<input type="number" min={1} value={columns} onChange={event => setColumns(Math.max(1, Math.floor(Number(event.target.value) || 1)))} /></label>
        <label>Rows<input type="number" min={1} value={rows} onChange={event => setRows(Math.max(1, Math.floor(Number(event.target.value) || 1)))} /></label>
        <label>Spacing x<input type="number" step={0.1} value={dx} onChange={event => setDx(Number(event.target.value))} /></label>
        <label>Spacing z<input type="number" step={0.1} value={dz} onChange={event => setDz(Number(event.target.value))} /></label>
      </div>
      <button type="button" className="editor-primary-button" disabled={!primary || copies < 1 || copies > MAX_ARRAY_COPIES} onClick={() => actions.array(columns, rows, [dx, dz])}><LayoutGrid size={16} />Add {Math.max(0, copies)} cop{copies === 1 ? 'y' : 'ies'}</button>
      <p className="editor-hint">Copies follow the node&apos;s own axes, so a turned rack repeats along its aisle. Undo removes them in one step.</p>
    </section>
  </div>;
}

/** Problems, history and the scene JSON. */
export function ReviewPanel({ view, snapshot, onSelect }: { view: 'problems' | 'history' | 'json'; snapshot: EditorSnapshot; onSelect: (id: string) => void }) {
  const present = new Set(snapshot.document.definition.nodes.map(node => node.id));
  if (view === 'problems') return snapshot.problems.length
    ? <ul className="editor-problems">{snapshot.problems.map((problem, index) => <li key={index} data-severity={problem.severity}><button type="button" disabled={!problem.nodeId || !present.has(problem.nodeId)} onClick={() => problem.nodeId && onSelect(problem.nodeId)}>
      <span className="editor-problem-node">{problem.nodeId ?? 'scene'}</span><span><strong>{problem.message}</strong> {problem.fix}<code>{problem.rule} · {problem.path}</code></span></button></li>)}</ul>
    : <p className="editor-empty">No problems. The scene passes <code>validateScene</code> with the catalog rules.</p>;
  if (view === 'history') return snapshot.undo.length || snapshot.redo.length
    ? <ol className="editor-history">{snapshot.undo.map((entry, index) => <li key={index} data-origin={entry.origin}>{entry.label}<small>{entry.origin}</small></li>)}{snapshot.redo.slice().reverse().map((entry, index) => <li key={`redo-${index}`} data-redo="true">{entry.label}<small>undone</small></li>)}</ol>
    : <p className="editor-empty">No changes yet. Every change appears here and can be undone.</p>;
  return <pre className="editor-json" tabIndex={0}>{JSON.stringify(snapshot.document.definition, null, 2)}</pre>;
}
