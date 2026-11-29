import type { SceneNode, Vec3 } from '@opsorama/core';
import type { EditorSnapshot } from './session';

/**
 * The nodes an editor viewport draws for a snapshot: the preview's nodes while a preview exists, otherwise the document's.
 * Nodes with a scene error, and every node they contain or carry, are left out, so a document with errors still renders
 * (its problems list shows what is missing). Every node except grounds is made selectable (`selectable: true`), so a click
 * selects any part of the scene; grounds stay unselectable, so a click on the floor clears the selection.
 * The result is for drawing only: never save it as the document.
 */
export function editorViewNodes(snapshot: EditorSnapshot): readonly SceneNode[] {
  const nodes = snapshot.preview?.nodes ?? snapshot.document.definition.nodes;
  const problems = [...snapshot.problems, ...(snapshot.preview?.problems ?? [])];
  const hidden = new Set(problems.filter(problem => problem.severity === 'error' && problem.nodeId !== undefined).map(problem => problem.nodeId!));
  for (let grown = hidden.size > 0; grown;) {
    grown = false;
    for (const node of nodes) {
      const holder = node.parentId ?? node.attachment?.nodeId;
      if (holder !== undefined && hidden.has(holder) && !hidden.has(node.id)) { hidden.add(node.id); grown = true; }
    }
  }
  return Object.freeze(nodes.filter(node => !hidden.has(node.id)).map(node => {
    const selectable = node.kind !== 'ground';
    return node.selectable === selectable ? node : Object.freeze({ ...node, selectable });
  }));
}

/** One node being dragged: where it started and how displacements convert between world space and its parent space. */
export interface DragItem {
  id: string;
  /** `position` of the node when the drag started, in its parent space (world space for a top-level node). */
  start: Vec3;
  /** Converts a world-space displacement from the drag start into the node's parent space. Identity for a top-level node. */
  toLocal(delta: Vec3): Vec3;
  /** Converts a parent-space displacement from the drag start into world space. Identity for a top-level node. */
  toWorld(delta: Vec3): Vec3;
}

/** A new position for one dragged node, in its parent space. */
export interface EditorDragMove { id: string; position: Vec3 }

const round = (value: number, step: number) => Number((Math.round(value / step) * step).toFixed(6)) || 0;

/**
 * New positions for a horizontal drag. The primary node (the one under the pointer) moves by `worldDelta` in x and z and, with
 * a `gridStep` greater than 0 (metres), snaps its x and z to that grid in its parent space; every other node moves by the same
 * world displacement as the primary, so the selection keeps its arrangement. Heights (y) never change.
 */
export function dragMoves(items: readonly DragItem[], primaryId: string, worldDelta: Vec3, gridStep: number): EditorDragMove[] {
  const primary = items.find(item => item.id === primaryId);
  if (!primary) throw new Error(`dragMoves: the primary node ${primaryId} is not among the dragged items. Pass the node under the pointer as primaryId.`);
  if (!Number.isFinite(gridStep) || gridStep < 0) throw new Error(`dragMoves: gridStep must be 0 (no snapping) or a positive number of metres; received ${gridStep}.`);
  let delta: Vec3 = [worldDelta[0], 0, worldDelta[2]];
  if (gridStep > 0) {
    const local = primary.toLocal(delta);
    const snapped: Vec3 = [round(primary.start[0] + local[0], gridStep) - primary.start[0], local[1], round(primary.start[2] + local[2], gridStep) - primary.start[2]];
    const world = primary.toWorld(snapped);
    delta = [world[0], 0, world[2]];
  }
  return items.map(item => {
    const local = item.toLocal(delta);
    const position: Vec3 = item.id === primaryId && gridStep > 0
      ? [round(item.start[0] + local[0], gridStep), item.start[1], round(item.start[2] + local[2], gridStep)]
      : [Number((item.start[0] + local[0]).toFixed(6)), item.start[1], Number((item.start[2] + local[2]).toFixed(6))];
    return { id: item.id, position };
  });
}
