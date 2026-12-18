import { routeDuration, type LightingPreset, type MarkerNode, type LineNode, type MarkerTone, type SceneNode, type Vec3, type TextNode } from '@opsorama/core';
import { DEPARTMENTS, GOODS_COLORS, cageOutlet, faceGoods, minutesOf, skuGoods, type DepartmentId, type EcommerceSnapshot, type LocationId } from '../ecommerce/model';
import { DOCK_WAITING_NOTE, type Move } from '../ecommerce/simulation';
import type { ActorView, BikeStatus, CarrierStatus, ChannelStatus, ShiftGame } from './rules';

/** The commanded machines, whose ring and path are amber; the people's are green. */
export const MACHINES: ReadonlySet<string> = new Set(['forklift', 'reach-truck']);

const palletNumber = (pallet: string) => pallet.split(':')[1];
const departmentLabel = (id: string) => DEPARTMENTS.find(item => item.id === id)?.label ?? id;
/** A command in words, for the menus and the messages. */
export function moveLabel(move: Move): string {
  switch (move.kind) {
    case 'unload': return `Unload the truck at ${move.dock}`;
    case 'put-away': return `Put pallet ${palletNumber(move.pallet)} away to ${move.rack}${move.level === undefined ? '' : ` level ${move.level + 1}`}`;
    case 'replenish': return `Bring pallet ${palletNumber(move.pallet)} behind its pick face`;
    case 'clear': return `Take the empty pallet from ${move.face} to the stack`;
    case 'decant': return `Fill ${move.face} from its pallet`;
    case 'restock': return move.source === 'transfer' ? `Take the shop transfer to ${departmentLabel(move.department)}` : `Restock ${departmentLabel(move.department)}`;
    case 'ship': { const outlet = cageOutlet(move.cage); return outlet ? `Take the parcels to the ${outlet.label.toLowerCase()}` : `Load ${move.cage} onto the truck`; }
  }
}

/** Time of day from the existing presets: studio light by day, dusk from 16:00. */
export function lightingAt(clock: string): LightingPreset {
  return minutesOf(clock) >= DUSK ? 'dusk' : 'studio';
}
const DUSK = 16 * 60;

/** What the markers read from the game. */
export interface ProblemState { snapshot: EcommerceSnapshot; channels: readonly ChannelStatus[]; carriers: readonly CarrierStatus[]; bike: BikeStatus; actors: readonly ActorView[]; }
/** Height above the carrying node's origin where a marker or floating text starts, in metres. */
const MARKER_HEIGHT = 2.6, FLOAT_HEIGHT = 2, FLOAT_RISE = .9;
/** Minutes before a cut-off, or before the bike leaves, when the parcels still in their cage get a marker. */
const CUTOFF_WARNING = 30, BIKE_WARNING = 15;
const parcels = (count: number) => `${count} ${count === 1 ? 'parcel' : 'parcels'}`;

/**
 * Scene markers for what is about to lose sales, attached to the object it concerns: an empty shop department, an outlet with
 * nothing to hand over while its parcels wait in their cage, the bike or a truck about to leave without parcels still in their
 * cages, trucks waiting to unload and actors waiting with a command. One marker per object, the most urgent first.
 */
export function problemMarkers(state: ProblemState, present: ReadonlySet<string>): MarkerNode[] {
  const markers = new Map<string, MarkerNode>();
  const add = (nodeId: string, tone: MarkerTone, eyebrow: string, label: string, detail?: string) => {
    if (!present.has(nodeId) || markers.has(nodeId)) return;
    markers.set(nodeId, { id: `marker:${nodeId}`, kind: 'marker', attachment: { nodeId }, position: [0, MARKER_HEIGHT, 0], tone, eyebrow, label, ...(detail ? { detail } : {}) });
  };
  const { snapshot } = state;
  for (const department of DEPARTMENTS) if (snapshot.shop.facings[department.id] === 0) add(`gondola:${department.id}:0`, 'critical', 'SHELVES', `${department.label} is empty`, 'Shoppers leave without its goods');
  const truck = state.carriers.find(item => item.loading && item.remaining !== null && item.remaining <= CUTOFF_WARNING);
  const truckCage = state.channels.find(item => item.id === 'truck')!.cage;
  if (truck && truckCage) add('dock:D3', 'critical', 'CUT-OFF', `${truck.name} leaves at ${truck.cutoff}`, `${parcels(truckCage)} still in the cages · ${Math.ceil(truck.remaining!)} min left`);
  const bike = state.channels.find(item => item.id === 'bike')!;
  if (!state.bike.away && bike.cage && state.bike.next <= BIKE_WARNING) add('cage:bike-1', 'warning', 'BIKE', `Bike leaves in ${Math.ceil(state.bike.next)} min`, `${parcels(bike.cage)} still in the cage`);
  for (const outlet of state.channels.filter(item => item.id === 'counter' || item.id === 'lockers')) if (!outlet.there && outlet.cage) add(outlet.node, 'warning', 'EMPTY', `${outlet.label}: nothing to hand over`, `${parcels(outlet.cage)} wait in the cage`);
  for (const dock of snapshot.docks) if (dock.status === 'expected' && dock.note === DOCK_WAITING_NOTE) add(`dock:${dock.id}`, 'info', 'DOCK', `${dock.reference} waits to unload`, `Command the forklift to unload dock ${dock.id}`);
  for (const actor of state.actors) if (actor.waiting) add(actor.id, 'info', 'WAITS', actor.label, actor.waiting);
  return [...markers.values()];
}

/** A point change shown over the scene: it rises from its object and is removed after `FLOAT_SECONDS` of play. */
export interface Floating { id: number; points: number; at: string; start: number; }
/** Seconds of play a floating point change stays; removing it stands in for a fade. */
export const FLOAT_SECONDS = 2.5;
/** Billboard text nodes for the point changes still showing, rising over their objects. */
export function floatingNodes(floats: readonly Floating[], present: ReadonlySet<string>, time: number): TextNode[] {
  return floats.filter(item => present.has(item.at) && time - item.start < FLOAT_SECONDS).map(item => ({
    id: `float:${item.id}`, kind: 'text', text: item.points > 0 ? `+${item.points}` : String(item.points), billboard: true, size: .8,
    color: item.points > 0 ? '#1f8a5b' : '#c43650', attachment: { nodeId: item.at }, position: [0, FLOAT_HEIGHT + FLOAT_RISE * Math.max(0, time - item.start) / FLOAT_SECONDS, 0],
  }));
}

/**
 * The scene as the game shows it, colored by type of goods (`GOODS_COLORS`, the tone of each type's item in the shop) while the
 * dashboard keeps its neutral colors: a pallet's cartons take its SKU's color (`color`), a pick face's cartons the color of its
 * goods (`materials.surface`) and a gondola, with its sign, the color of its department. Reserve racks stay neutral: any pallet
 * may stand in any of them. The area floors take no clicks, so a click either hits material or clears the menu.
 */
export function playable(nodes: readonly SceneNode[], snapshot: EcommerceSnapshot): SceneNode[] {
  const pallets = new Map(snapshot.units.filter(unit => unit.kind === 'pallet' && unit.sku).map(unit => [unit.id, GOODS_COLORS[skuGoods(unit.sku!)]]));
  return nodes.map(node => {
    if (node.id.startsWith('area:')) return { ...node, selectable: false };
    if (node.kind !== 'asset' || !node.entityId && !pallets.has(node.id)) return node;
    const pallet = pallets.get(node.id);
    if (pallet) return { ...node, color: pallet };
    if (node.asset === 'carton-flow-rack') return { ...node, materials: { ...node.materials, surface: GOODS_COLORS[faceGoods(node.entityId as LocationId)] } };
    if (node.asset === 'store-shelving') {
      const color = GOODS_COLORS[node.entityId as DepartmentId], label = node.options?.surfaceLabel;
      return { ...node, color, ...(label?.kind === 'text' ? { options: { ...node.options, surfaceLabel: { ...label, background: color } } } : {}) };
    }
    return node;
  });
}

/** Most point changes floating at once; older ones give way. */
const MAX_FLOATS = 12;
/** Path colors, the command ring's tones: amber for the machines, green for the people. */
export const PATH_COLORS = { machine: '#e3a12f', person: '#1f9d63' } as const;
/**
 * How a crew path is drawn, in metres: a flat band this wide, its tube squashed to `flat` of its height so it lies on the
 * floor, with white chevrons inside it every `chevronSpacing` pointing the way of travel and an arrowhead at its end.
 */
const PATH_STROKE = { width: .14, flat: .25, arrowLength: .28, arrowWidth: .26, chevronSpacing: .8, chevronLength: .06, chevronHalfWidth: .045, chevronWidth: .022 } as const;
/** Color of the chevrons inside a crew path. */
const CHEVRON_COLOR = '#ffffff';
/**
 * The way each of the crew is driving or walking now, along the route of its current trip from where the trip began to
 * where it ends: a flat band on the floor (`path:<id>`), white chevrons inside it pointing the way of travel
 * (`path:<id>:chevrons`) and an arrowhead pointing into the destination (`path:<id>:arrow`). They go when the actor
 * arrives. Actors standing still have none.
 */
export function crewPaths(nodes: readonly SceneNode[], actors: readonly Pick<ActorView, 'id'>[]): LineNode[] {
  const crew = new Set(actors.map(actor => actor.id));
  return nodes.flatMap(node => {
    if (node.kind !== 'asset' || !crew.has(node.id) || !node.route || node.route.loop || (node.route.elapsed ?? 0) >= routeDuration(node.route)) return [];
    const color = MACHINES.has(node.id) ? PATH_COLORS.machine : PATH_COLORS.person, route = node.route.points;
    const band = (id: string, points: readonly Vec3[]): LineNode => ({
      kind: 'line', id, color, width: PATH_STROKE.width, scale: [1, PATH_STROKE.flat, 1], selectable: false,
      // Local y is divided by the squash so the band's bottom rests on the route's height.
      points: points.map(([x, y, z]): Vec3 => [x, y / PATH_STROKE.flat + PATH_STROKE.width / 2, z]),
    });
    const arrow = arrowhead(route), chevrons = chevronLine(route);
    return [
      band(`path:${node.id}`, route),
      ...(chevrons ? [{ kind: 'line', id: `path:${node.id}:chevrons`, points: chevrons, color: CHEVRON_COLOR, width: PATH_STROKE.chevronWidth, selectable: false } satisfies LineNode] : []),
      ...(arrow ? [band(`path:${node.id}:arrow`, arrow)] : []),
    ];
  });
}
/** Horizontal unit direction from a to b, or null when they share x and z. */
function heading(a: Vec3, b: Vec3): [number, number] | null {
  const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
  return length > 1e-3 ? [(b[0] - a[0]) / length, (b[2] - a[2]) / length] : null;
}
/** The outline of an arrowhead whose tip is the last point and which points along the last segment, or null when the path has no length. */
function arrowhead(points: readonly Vec3[]): Vec3[] | null {
  const tip = points[points.length - 1], from = [...points].reverse().find(point => heading(point, tip));
  if (!from) return null;
  const [dx, dz] = heading(from, tip)!, back = Math.min(PATH_STROKE.arrowLength, Math.hypot(tip[0] - from[0], tip[2] - from[2])), half = PATH_STROKE.arrowWidth / 2;
  const wing = (side: number): Vec3 => [tip[0] - dx * back - dz * half * side, tip[1], tip[2] - dz * back + dx * half * side];
  return [wing(1), tip, wing(-1), wing(1)];
}
/**
 * One polyline drawing every chevron of a path: on top of the band, the chevrons; between them, the line runs along the
 * band's centre inside it, where it is hidden. Null when the path is too short for a chevron before its arrowhead.
 */
function chevronLine(route: readonly Vec3[]): Vec3[] | null {
  const top = PATH_STROKE.width * PATH_STROKE.flat + .004, middle = PATH_STROKE.width * PATH_STROKE.flat / 2;
  const at = (point: Vec3, lift: number): Vec3 => [point[0], point[1] + lift, point[2]];
  const points: Vec3[] = [];
  const total = route.slice(1).reduce((sum, point, i) => sum + Math.hypot(point[0] - route[i][0], point[2] - route[i][2]), 0);
  const last = total - PATH_STROKE.arrowLength - PATH_STROKE.chevronSpacing / 2;
  let next = PATH_STROKE.chevronSpacing / 2, start = 0;
  points.push(at(route[0], middle));
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i], b = route[i + 1], direction = heading(a, b), length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (direction) for (; next <= Math.min(start + length, last); next += PATH_STROKE.chevronSpacing) {
      const t = (next - start) / length, tip: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      const [dx, dz] = direction, back = PATH_STROKE.chevronLength, half = PATH_STROKE.chevronHalfWidth;
      const wing = (side: number): Vec3 => [tip[0] - dx * back - dz * half * side, tip[1] + top, tip[2] - dz * back + dx * half * side];
      points.push(at(tip, middle), at(tip, top), wing(1), at(tip, top), wing(-1), at(tip, top), at(tip, middle));
    }
    start += length;
    points.push(at(b, middle));
  }
  return points.some(point => point[1] > middle + 1e-6) ? points : null;
}

/** What the game scene adds to the simulation's nodes. */
export interface PlayOptions {
  /** While the player gives one of the crew a command, the problem markers step aside for the page's action pills. Default false. */
  commanding?: boolean;
  /** Show the crew's paths (`crewPaths`). Default false. */
  paths?: boolean;
}
/** The scene of a game: its nodes colored by type of goods, with problem markers, floating point changes and, on request, the crew's paths. */
export function playNodes(game: ShiftGame, floats: readonly Floating[], { commanding = false, paths = false }: PlayOptions = {}): SceneNode[] {
  const snapshot = game.snapshot(), nodes = playable(game.nodes(), snapshot), present = new Set(nodes.map(node => node.id));
  const markers = commanding ? [] : problemMarkers({ snapshot, channels: game.channels(), carriers: game.carriers(), bike: game.bike(), actors: game.actors() }, present);
  return [...nodes, ...(paths ? crewPaths(nodes, game.actors()) : []), ...markers, ...floatingNodes(floats.slice(-MAX_FLOATS), present, game.time)];
}
