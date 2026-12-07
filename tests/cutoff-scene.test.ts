import { describe, expect, it } from 'vitest';
import { validateScene, type MarkerNode, type LineNode, type TextNode } from '@opsorama/core';
import { createShiftGame } from '../apps/site/src/features/cutoff/rules';
import { FLOAT_SECONDS, PATH_COLORS, floatingNodes, lightingAt, moveLabel, playNodes } from '../apps/site/src/features/cutoff/scene';

describe('Cut-off scene', () => {
  it('names every kind of command for the menus and the log', () => {
    expect([
      moveLabel({ kind: 'unload', dock: 'D1' }), moveLabel({ kind: 'put-away', pallet: 'pallet:1038', rack: 'R12' }), moveLabel({ kind: 'put-away', pallet: 'pallet:1038', rack: 'R05', level: 1 }),
      moveLabel({ kind: 'replenish', pallet: 'pallet:1015' }), moveLabel({ kind: 'clear', face: 'F3' }), moveLabel({ kind: 'decant', face: 'F3' }),
      moveLabel({ kind: 'restock', department: 'toys', source: 'face' }), moveLabel({ kind: 'restock', department: 'home', source: 'transfer' }), moveLabel({ kind: 'ship', cage: 'swift-1' }), moveLabel({ kind: 'ship', cage: 'lockers-1' }),
    ]).toEqual([
      'Unload the truck at D1', 'Put pallet 1038 away to R12', 'Put pallet 1038 away to R05 level 2',
      'Bring pallet 1015 behind its pick face', 'Take the empty pallet from F3 to the stack', 'Fill F3 from its pallet',
      'Restock Toys', 'Take the shop transfer to Home', 'Load swift-1 onto the truck', 'Take the parcels to the parcel lockers',
    ]);
  });

  it('draws the paths of the crew on the move as flat bands with chevrons and an arrowhead only when asked, in the colors of their command rings', () => {
    const game = createShiftGame({ scenario: 'peak', seed: 1 });
    game.move('forklift', { kind: 'unload', dock: 'D1' });
    game.advance(1);
    const paths = (show: boolean) => playNodes(game, [], { paths: show }).filter((node): node is LineNode => node.kind === 'line' && node.id.startsWith('path:'));
    expect(paths(false)).toEqual([]);
    const forklift = paths(true).find(node => node.id === 'path:forklift'), arrow = paths(true).find(node => node.id === 'path:forklift:arrow');
    expect(forklift?.color).toBe(PATH_COLORS.machine);
    expect(forklift!.width).toBeLessThanOrEqual(.15);
    expect(forklift!.points.length).toBeGreaterThanOrEqual(2);
    expect(arrow?.points).toContainEqual(forklift!.points.at(-1));
    expect(paths(true).find(node => node.id === 'path:forklift:chevrons')?.color).toBe('#ffffff');
    expect(validateScene({ schemaVersion: 1, nodes: playNodes(game, [], { paths: true }) })).toEqual([]);
  });

  it('lights the shift by the clock: studio by day, dusk from 16:00', () => {
    expect(['10:00', '15:59', '16:00', '18:00'].map(clock => lightingAt(clock))).toEqual(['studio', 'studio', 'dusk', 'dusk']);
  });

  it('marks what loses sales and waiting crew on the objects they concern, and the scene stays valid', () => {
    const game = createShiftGame({ scenario: 'peak' });
    game.move('forklift', { kind: 'unload', dock: 'D1' });
    // Nobody restocks the shop: a department runs empty.
    while (!Object.values(game.snapshot().shop.facings).includes(0)) game.advance(1);
    const nodes = playNodes(game, []), markers = nodes.filter((node): node is MarkerNode => node.kind === 'marker');
    const on = (id: string) => markers.find(marker => marker.attachment?.nodeId === id);
    const empty = Object.entries(game.snapshot().shop.facings).find(([, count]) => count === 0)![0];
    expect(on(`gondola:${empty}:0`)).toMatchObject({ tone: 'critical', eyebrow: 'SHELVES', detail: 'Shoppers leave without its goods' });
    // The D2 truck docked and nobody unloads it; the forklift waits for room in the full staging lane.
    expect(on('dock:D2')).toMatchObject({ tone: 'info', label: 'PO-7782 waits to unload', detail: 'Command the forklift to unload dock D2' });
    expect(on('forklift')).toMatchObject({ tone: 'info', eyebrow: 'WAITS', label: 'Forklift', detail: 'Waits for room in staging.' });
    expect(new Set(markers.map(marker => marker.id)).size).toBe(markers.length);
    expect(validateScene({ schemaVersion: 1, nodes })).toEqual([]);
    game.dispose();
  });

  it('floats point changes over their object, rising, until they expire', () => {
    const present = new Set(['checkout:C1']), floats = [{ id: 1, points: 2, at: 'checkout:C1', start: 10 }, { id: 2, points: -4, at: 'checkout:C1', start: 9 }, { id: 3, points: 5, at: 'rack:R99', start: 10 }];
    const [served, left] = floatingNodes(floats, present, 10) as TextNode[];
    expect(served).toMatchObject({ kind: 'text', text: '+2', billboard: true, attachment: { nodeId: 'checkout:C1' }, color: '#1f8a5b' });
    expect(left).toMatchObject({ text: '-4', color: '#c43650' });
    expect(left.position![1]).toBeGreaterThan(served.position![1]);
    expect(floatingNodes(floats, present, 10 + FLOAT_SECONDS)).toHaveLength(0);
  });
});
