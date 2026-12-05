import type { SceneNode, Vec3 } from '@opsorama/core';
import type { SceneOperation } from './operations';

/**
 * Layout helpers that turn an editing intent (group, array, align) into `SceneOperation` lists for `EditorSession.apply`.
 * They read the node list and never change it. Positions are node origins (pivots); bounds are not used.
 *
 * Limits: world poses are composed from `position` and the y rotation (`rotation[1]`) of each `parentId` container. Rotations
 * about x or z and `scale` of containers are not part of the conversion, so keep containers level and unscaled when you
 * reparent, group or ungroup with these helpers. Nodes with an `attachment` follow their carrier and are refused.
 */

/** A pose on the ground plane: position in metres and heading (y rotation) in radians. */
export interface GroundPose { position: Vec3; yaw: number }

const fixed = (value: number) => Number(value.toFixed(6)) || 0;
const vec = (value: Vec3): Vec3 => [fixed(value[0]), fixed(value[1]), fixed(value[2])];
/** Rotates (x, z) by `yaw` about +y, as Three.js does: +x turns toward -z. */
const turn = ([x, y, z]: Vec3, yaw: number): Vec3 => [x * Math.cos(yaw) + z * Math.sin(yaw), y, -x * Math.sin(yaw) + z * Math.cos(yaw)];
const normalize = (yaw: number) => fixed(Math.atan2(Math.sin(yaw), Math.cos(yaw)));

function byId(nodes: readonly SceneNode[]) { return new Map(nodes.map(node => [node.id, node])); }
function need(map: Map<string, SceneNode>, id: string): SceneNode {
  const node = map.get(id);
  if (!node) throw new Error(`No node ${id} exists. Use the ID of a node in the document.`);
  return node;
}
function free(node: SceneNode) {
  if (node.attachment) throw new Error(`Node ${node.id} is attached to ${node.attachment.nodeId} and follows it. Remove its attachment first, or arrange its carrier instead.`);
  return node;
}

/** World pose of a node from its `parentId` chain (see the limits above). Missing parents end the chain. */
export function worldPose(nodes: readonly SceneNode[], id: string): GroundPose {
  const map = byId(nodes), chain: SceneNode[] = [];
  for (let node: SceneNode | undefined = need(map, id), seen = new Set<string>(); node && !seen.has(node.id); node = node.parentId ? map.get(node.parentId) : undefined) { seen.add(node.id); chain.unshift(node); }
  let pose: GroundPose = { position: [0, 0, 0], yaw: 0 };
  for (const node of chain) {
    const local = node.position ?? [0, 0, 0], offset = turn(local as Vec3, pose.yaw);
    pose = { position: [pose.position[0] + offset[0], pose.position[1] + offset[1], pose.position[2] + offset[2]], yaw: pose.yaw + (node.rotation?.[1] ?? 0) };
  }
  return { position: vec(pose.position), yaw: normalize(pose.yaw) };
}

/** The local pose under `parentId` (or the scene, for null) that keeps the world pose `world`. */
function localPose(nodes: readonly SceneNode[], world: GroundPose, parentId: string | null): GroundPose {
  if (!parentId) return world;
  const parent = worldPose(nodes, parentId);
  const offset: Vec3 = [world.position[0] - parent.position[0], world.position[1] - parent.position[1], world.position[2] - parent.position[2]];
  return { position: vec(turn(offset, -parent.yaw)), yaw: normalize(world.yaw - parent.yaw) };
}

function placed(node: SceneNode, pose: GroundPose): Record<string, unknown> {
  const [x, , z] = node.rotation ?? [0, 0, 0];
  return { position: pose.position, rotation: [x, pose.yaw, z] };
}

/** IDs of `id` and every node inside it through `parentId`. */
function subtree(nodes: readonly SceneNode[], id: string): Set<string> {
  const found = new Set([id]);
  for (let grown = true; grown;) { grown = false; for (const node of nodes) if (node.parentId && found.has(node.parentId) && !found.has(node.id)) { found.add(node.id); grown = true; } }
  return found;
}

/**
 * Moves nodes into `parentId` (an asset or group), or to the scene with null, keeping where they stand in the world.
 * Throws when a node is attached, when the parent is not an asset or group, or when a node would contain itself.
 */
export function reparentOperations(nodes: readonly SceneNode[], ids: readonly string[], parentId: string | null): SceneOperation[] {
  const map = byId(nodes);
  if (parentId !== null) {
    const parent = need(map, parentId);
    if (parent.kind !== 'group' && parent.kind !== 'asset') throw new Error(`${parentId} is a ${parent.kind}; only groups and assets can contain nodes. Choose a group or an asset as the parent.`);
  }
  return ids.map(id => {
    const node = free(need(map, id));
    if (parentId !== null && subtree(nodes, id).has(parentId)) throw new Error(`${parentId} is inside ${id}, so ${id} cannot move into it. Choose a parent outside ${id}.`);
    const set = placed(node, localPose(nodes, worldPose(nodes, id), parentId));
    return parentId === null ? { op: 'update', id, set, unset: ['parentId'] } : { op: 'update', id, set: { ...set, parentId } };
  });
}

/** The first free ID of the form `<base>-<n>`, counting from 1; `base` is reduced to letters, digits, `-` and `_`. */
export function uniqueNodeId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken), stem = base.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'node';
  for (let index = 1; ; index += 1) if (!used.has(`${stem}-${index}`)) return `${stem}-${index}`;
}

/** The common container of nodes, or throws: alignment and grouping work in one coordinate space. */
function sharedParent(map: Map<string, SceneNode>, ids: readonly string[], action: string): string | undefined {
  const parents = new Set(ids.map(id => free(need(map, id)).parentId));
  if (parents.size > 1) throw new Error(`To ${action}, every node needs the same parent; these nodes are in ${[...parents].map(parent => parent ?? 'the scene').join(' and ')}. Move them into one container first.`);
  return ids.length ? need(map, ids[0]).parentId : undefined;
}

/**
 * Puts nodes that share a parent into a new group at their centre (on the floor, y 0), keeping their world poses. The group
 * takes the shared parent and stands in the node list before the first grouped node.
 */
export function groupOperations(nodes: readonly SceneNode[], ids: readonly string[], groupId: string): SceneOperation[] {
  if (!ids.length) throw new Error('Select at least one node to group.');
  const map = byId(nodes), parentId = sharedParent(map, ids, 'group nodes');
  if (map.has(groupId)) throw new Error(`A node ${groupId} already exists. Choose an unused group ID, for example with uniqueNodeId.`);
  const positions = ids.map(id => (need(map, id).position ?? [0, 0, 0]) as Vec3);
  const centre: Vec3 = vec([positions.reduce((sum, p) => sum + p[0], 0) / ids.length, 0, positions.reduce((sum, p) => sum + p[2], 0) / ids.length]);
  const index = Math.min(...ids.map(id => nodes.findIndex(node => node.id === id)));
  return [
    { op: 'add', index, node: { id: groupId, kind: 'group', position: centre, ...(parentId ? { parentId } : {}) } },
    ...ids.map((id, at): SceneOperation => ({ op: 'update', id, set: { parentId: groupId, position: vec([positions[at][0] - centre[0], positions[at][1], positions[at][2] - centre[2]]) } })),
  ];
}

/** Moves the direct contents of a group to the group's own parent, keeping their world poses, and removes the group. */
export function ungroupOperations(nodes: readonly SceneNode[], groupId: string): SceneOperation[] {
  const map = byId(nodes), group = need(map, groupId);
  if (group.kind !== 'group') throw new Error(`${groupId} is a ${group.kind}, not a group. Ungroup works on group nodes.`);
  const children = nodes.filter(node => node.parentId === groupId).map(node => node.id);
  return [...reparentOperations(nodes, children, group.parentId ?? null), { op: 'remove', id: groupId }];
}

/** Rows and columns of copies for `arrayOperations`. */
export interface ArrayLayout {
  /** Copies along the node's own x axis, the original included. Integer of at least 1. */
  columns: number;
  /** Copies along the node's own z axis, the original included. Integer of at least 1. */
  rows: number;
  /** Distance between neighbours in metres along x (columns) and z (rows) of the node, turned with its heading. */
  spacing: readonly [x: number, z: number];
}

/** Most nodes one array may create, so a typo cannot freeze the page. */
export const MAX_ARRAY_COPIES = 400;

/**
 * Adds copies of a node in rows and columns along its own axes, so a turned rack repeats along its aisle. The copies are
 * the node alone (not the nodes it contains) with IDs from `uniqueNodeId(<id without a trailing number>, ...)`.
 */
export function arrayOperations(nodes: readonly SceneNode[], id: string, layout: ArrayLayout): SceneOperation[] {
  const node = free(need(byId(nodes), id));
  const { columns, rows, spacing } = layout;
  if (![columns, rows].every(count => Number.isInteger(count) && count >= 1)) throw new Error(`columns and rows must be integers of at least 1; received ${columns} × ${rows}.`);
  if (columns * rows - 1 > MAX_ARRAY_COPIES) throw new Error(`${columns} × ${rows} makes ${columns * rows - 1} copies; at most ${MAX_ARRAY_COPIES} are allowed. Use fewer rows or columns.`);
  if (!spacing.every(Number.isFinite)) throw new Error('spacing must be two finite numbers of metres, such as [2.8, 3].');
  const start = (node.position ?? [0, 0, 0]) as Vec3, yaw = node.rotation?.[1] ?? 0, taken = nodes.map(item => item.id), base = id.replace(/-\d+$/, '');
  const operations: SceneOperation[] = [];
  for (let row = 0; row < rows; row += 1) for (let column = 0; column < columns; column += 1) {
    if (!row && !column) continue;
    const offset = turn([column * spacing[0], 0, row * spacing[1]], yaw), copy = uniqueNodeId(base, taken);
    taken.push(copy);
    operations.push({ op: 'add', node: { ...node, id: copy, position: vec([start[0] + offset[0], start[1], start[2] + offset[2]]) } as SceneNode });
  }
  return operations;
}

/** Ground axis of an alignment or distribution, in the shared parent's space. */
export type GroundAxis = 'x' | 'z';

/** Aligns node origins on one axis to the smallest, middle or largest value among them. Nodes must share a parent. */
export function alignOperations(nodes: readonly SceneNode[], ids: readonly string[], axis: GroundAxis, to: 'min' | 'center' | 'max'): SceneOperation[] {
  const map = byId(nodes); sharedParent(map, ids, 'align nodes');
  if (ids.length < 2) throw new Error('Select at least two nodes to align.');
  const index = axis === 'x' ? 0 : 2, values = ids.map(id => need(map, id).position?.[index] ?? 0);
  const target = fixed(to === 'min' ? Math.min(...values) : to === 'max' ? Math.max(...values) : (Math.min(...values) + Math.max(...values)) / 2);
  return ids.map(id => { const position = [...(need(map, id).position ?? [0, 0, 0])] as [number, number, number]; position[index] = target; return { op: 'update', id, set: { position } }; });
}

/** Spaces node origins evenly on one axis between the two outermost nodes, which stay. Needs three or more nodes with one parent. */
export function distributeOperations(nodes: readonly SceneNode[], ids: readonly string[], axis: GroundAxis): SceneOperation[] {
  const map = byId(nodes); sharedParent(map, ids, 'distribute nodes');
  if (ids.length < 3) throw new Error('Select at least three nodes to distribute; the outermost two stay where they are.');
  const index = axis === 'x' ? 0 : 2;
  const sorted = [...ids].sort((a, b) => (need(map, a).position?.[index] ?? 0) - (need(map, b).position?.[index] ?? 0));
  const first = need(map, sorted[0]).position?.[index] ?? 0, last = need(map, sorted.at(-1)!).position?.[index] ?? 0, gap = (last - first) / (sorted.length - 1);
  return sorted.slice(1, -1).map((id, at) => { const position = [...(need(map, id).position ?? [0, 0, 0])] as [number, number, number]; position[index] = fixed(first + gap * (at + 1)); return { op: 'update', id, set: { position } }; });
}

/** Result of `placeOnFloor`. */
export interface FloorPlacement {
  /** The operations with every floor-standing position at height 0. Operations that needed no change are the same objects. */
  operations: SceneOperation[];
  /** IDs of the nodes whose position height was set to 0, in operation order. */
  placed: string[];
}

/**
 * Keeps nodes on the floor: in `add` and `update` operations, sets the height (`position[1]`) to 0 for every node that is not
 * carried by another node (`attachment`), whose position is an offset from an anchor. A node inside a container
 * (`parentId`) stands on its container's floor. `nodes` is the current document, used to tell whether an updated node is
 * carried. The scene builder applies this to every change, so people and agents only place nodes on the ground plane.
 * Operations that are not objects pass through unchanged; the editor reports them when it applies the list.
 */
export function placeOnFloor(operations: readonly unknown[], nodes: readonly SceneNode[]): FloorPlacement {
  const carried = new Set(nodes.filter(node => node.attachment).map(node => node.id)), placed: string[] = [];
  const grounded = (position: unknown, id: string) => {
    if (!Array.isArray(position) || position.length !== 3 || position[1] === 0 || typeof position[1] !== 'number') return position;
    placed.push(id);
    return [position[0], 0, position[2]];
  };
  const result = operations.map(operation => {
    if (!operation || typeof operation !== 'object') return operation;
    const item = operation as Record<string, unknown>;
    if (item.op === 'add' && item.node && typeof item.node === 'object') {
      const node = item.node as SceneNode;
      if (node.attachment) { carried.add(node.id); return operation; }
      const position = grounded(node.position, node.id);
      return position === node.position ? operation : { ...item, node: { ...node, position } };
    }
    if (item.op === 'update' && typeof item.id === 'string' && item.set && typeof item.set === 'object') {
      const set = item.set as Record<string, unknown>;
      if ('attachment' in set ? set.attachment !== undefined : carried.has(item.id)) return operation;
      const position = grounded(set.position, item.id);
      return position === set.position ? operation : { ...item, set: { ...set, position } };
    }
    if (item.op === 'rename' && typeof item.id === 'string' && typeof item.newId === 'string' && carried.has(item.id)) carried.add(item.newId);
    return operation;
  });
  return { operations: result as SceneOperation[], placed };
}
