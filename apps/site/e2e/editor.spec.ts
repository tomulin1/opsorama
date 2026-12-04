import { expect, sceneCanvas, test, type Page } from './fixtures';

/** Starts every test from the starter scene: the editor restores the last document from browser storage. */
async function openEditor(page: Page) {
  await page.goto('/editor');
  await page.evaluate(() => window.localStorage.clear());
  await page.goto('/editor');
  await expect(sceneCanvas(page).first()).toBeVisible();
  await expect(page.locator('.kit-node-label[data-node-id="rack-1"]')).toBeVisible({ timeout: 30_000 });
}
const treeNode = (page: Page, text: string) => page.locator('.editor-tree-node', { hasText: text }).first();
const vector = (page: Page, label: string) => page.locator(`.editor-inspector input[aria-label^="${label}"]`).evaluateAll(inputs => inputs.map(input => Number((input as HTMLInputElement).value)));
const historyLength = async (page: Page) => {
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const count = await page.locator('.editor-history li:not([data-redo])').count();
  await page.getByRole('button', { name: 'Close history' }).click();
  return count;
};

test.describe('scene editor', () => {
  test('selects a node in the outliner and edits it in the inspector, with undo', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await openEditor(page);
    await treeNode(page, 'rack-1').click();
    await expect(page.locator('.editor-inspector-head h2')).toHaveText('A01');
    await expect(page.locator('.sb-node-preview canvas')).toBeVisible();
    // Nodes stand on the floor: the inspector edits x and z only.
    await expect(page.getByLabel('Position y')).toHaveCount(0);
    const label = page.getByLabel('Label', { exact: true });
    await label.fill('Bay A01');
    await label.press('Enter');
    await expect(page.locator('.kit-node-label[data-node-id="rack-1"]')).toContainText('Bay A01');
    expect(await historyLength(page)).toBe(1);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.kit-node-label[data-node-id="rack-1"]')).toContainText('A01');

    // The agent guide opens over the builder; Escape closes it and keeps the selection.
    await page.getByRole('button', { name: 'Agent', exact: true }).click();
    const guide = page.getByRole('dialog', { name: 'Build the scene with an agent' });
    await expect(guide).toBeVisible();
    await expect(guide).toContainText('npx opsorama edit scene.json');
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
    await expect(page.locator('.editor-inspector-head h2')).toHaveText('A01');
    expect(errors).toEqual([]);
  });

  test('drags a selected node with grid snapping as one undo step, and Escape cancels a drag', async ({ page }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Anchors' }).click();
    await treeNode(page, 'rack-1').click();
    expect(await vector(page, 'Position')).toEqual([-7, -3]);
    const box = (await page.locator('.kit-node-label[data-node-id="rack-1"]').boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height + 30;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let step = 1; step <= 10; step += 1) await page.mouse.move(x + step * 15, y + step * 8);
    await page.mouse.up();
    await expect.poll(() => vector(page, 'Position')).not.toEqual([-7, -3]);
    const moved = await vector(page, 'Position');
    for (const value of moved) expect(Math.abs(value * 2 - Math.round(value * 2))).toBeLessThan(1e-9);
    expect(await historyLength(page)).toBe(1);

    const again = (await page.locator('.kit-node-label[data-node-id="rack-1"]').boundingBox())!;
    const ax = again.x + again.width / 2, ay = again.y + again.height + 30;
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    for (let step = 1; step <= 6; step += 1) await page.mouse.move(ax - step * 15, ay);
    await expect.poll(() => vector(page, 'Position')).not.toEqual(moved);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect.poll(() => vector(page, 'Position')).toEqual(moved);
    expect(await historyLength(page)).toBe(1);
    await expect(page.locator('.editor-inspector-head h2')).toHaveText('A01');
  });

  test('groups, ungroups, repeats and reparents nodes while keeping their place', async ({ page }) => {
    await openEditor(page);
    await treeNode(page, 'rack-1').click();
    await treeNode(page, 'rack-2').click({ modifiers: ['Shift'] });
    await page.keyboard.press('Control+g');
    await expect(page.locator('.editor-inspector-head h2')).toHaveText('group-1');
    await expect(page.locator('.editor-outliner > ul > li')).toHaveCount(5);
    await page.keyboard.press('Control+Shift+g');
    await expect(page.locator('.editor-outliner > ul > li')).toHaveCount(6);

    await treeNode(page, 'rack-2').click();
    await page.getByRole('button', { name: 'Arrange' }).click();
    await page.getByRole('button', { name: 'Add 3 copies' }).click();
    await expect(treeNode(page, 'rack-5')).toBeVisible();
    await page.getByRole('button', { name: 'Close arrange' }).click();

    await treeNode(page, 'worker-1').dragTo(treeNode(page, 'forklift-1'));
    await treeNode(page, 'worker-1').click();
    await expect(page.getByLabel('Parent')).toHaveValue('forklift-1');
    // The starter forklift turns a quarter to the right, so the worker's local position is turned too.
    expect(await vector(page, 'Position')).toEqual([-3, 2]);
  });

  test('adds a catalog model, removes it and reports problems of an opened file', async ({ page }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByLabel('Search the catalog').fill('reach truck');
    await page.locator('.editor-catalog button').first().click();
    await expect(page.getByLabel('ID', { exact: true })).toHaveValue('reach-truck-1');
    await expect(treeNode(page, 'reach-truck-1')).toBeVisible();
    await page.keyboard.press('Delete');
    await expect(treeNode(page, 'reach-truck-1')).toHaveCount(0);

    await page.locator('input[type=file]').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, nodes: [
      { id: 'floor', kind: 'ground', size: [10, 10] },
      { id: 'crate', kind: 'shape', shape: { type: 'box', size: [1, -1, 1] } },
    ] })) });
    await expect(page.locator('.editor-notice')).toContainText('Opened broken.json with 1 error');
    await expect(page.locator('.editor-problems li')).toContainText('/nodes/1/shape/size');
    await page.locator('.editor-problems button').first().click();
    await page.locator('.editor-section summary', { hasText: 'Node JSON' }).click();
    await page.getByLabel('Node JSON').fill(JSON.stringify({ id: 'crate', kind: 'shape', shape: { type: 'box', size: [1, 1, 1] } }));
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('.editor-navigation .editor-status')).toContainText('Valid');
  });
});
