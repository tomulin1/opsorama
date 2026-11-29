import { expect, sceneCanvas, test, type Page } from './fixtures';

/** Starts every test from the starter scene: the editor restores the last document from browser storage. */
async function openEditor(page: Page) {
  await page.goto('/editor');
  await page.evaluate(() => window.localStorage.clear());
  await page.goto('/editor');
  await expect(sceneCanvas(page)).toBeVisible();
  await expect(page.locator('.kit-node-label[data-node-id="rack-1"]')).toBeVisible({ timeout: 30_000 });
}
const position = (page: Page) => page.locator('.editor-inspector input[aria-label^="Position"]').evaluateAll(inputs => inputs.map(input => Number((input as HTMLInputElement).value)));

test.describe('scene editor', () => {
  test('selects a node in the outliner and edits it in the inspector, with undo', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await openEditor(page);
    await page.getByRole('button', { name: /rack-1 · A01/ }).click();
    await expect(page.locator('.editor-inspector h2')).toHaveText('A01');
    const label = page.getByLabel('Label', { exact: true });
    await label.fill('Bay A01');
    await label.press('Enter');
    await expect(page.locator('.kit-node-label[data-node-id="rack-1"]')).toContainText('Bay A01');
    await expect(page.getByRole('tab', { name: 'History (1)' })).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.kit-node-label[data-node-id="rack-1"]')).toContainText('A01');
    expect(errors).toEqual([]);
  });

  test('drags a selected node with grid snapping as one undo step, and Escape cancels a drag', async ({ page }) => {
    await openEditor(page);
    await page.getByRole('button', { name: /rack-1 · A01/ }).click();
    expect(await position(page)).toEqual([-7, 0, -3]);
    const box = (await page.locator('.kit-node-label[data-node-id="rack-1"]').boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height + 30;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let step = 1; step <= 10; step += 1) await page.mouse.move(x + step * 15, y + step * 8);
    await page.mouse.up();
    await expect.poll(() => position(page)).not.toEqual([-7, 0, -3]);
    const moved = await position(page);
    for (const value of [moved[0], moved[2]]) expect(Math.abs(value * 2 - Math.round(value * 2))).toBeLessThan(1e-9);
    await expect(page.getByRole('tab', { name: 'History (1)' })).toBeVisible();

    const again = (await page.locator('.kit-node-label[data-node-id="rack-1"]').boundingBox())!;
    const ax = again.x + again.width / 2, ay = again.y + again.height + 30;
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    for (let step = 1; step <= 6; step += 1) await page.mouse.move(ax - step * 15, ay);
    await expect.poll(() => position(page)).not.toEqual(moved);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect.poll(() => position(page)).toEqual(moved);
    await expect(page.getByRole('tab', { name: 'History (1)' })).toBeVisible();
    await expect(page.locator('.editor-inspector h2')).toHaveText('A01');
  });

  test('adds a catalog model, removes it and reports problems of an opened file', async ({ page }) => {
    await openEditor(page);
    await page.getByRole('tab', { name: 'Add' }).click();
    await page.getByLabel('Search the catalog').fill('reach truck');
    await page.locator('.editor-catalog button').first().click();
    await expect(page.getByLabel('ID', { exact: true })).toHaveValue('reach-truck-1');
    await expect(page.getByRole('button', { name: /reach-truck-1/ })).toBeVisible();
    await page.keyboard.press('Delete');
    await expect(page.getByRole('button', { name: /reach-truck-1/ })).toHaveCount(0);

    await page.locator('input[type=file]').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, nodes: [
      { id: 'floor', kind: 'ground', size: [10, 10] },
      { id: 'crate', kind: 'shape', shape: { type: 'box', size: [1, -1, 1] } },
    ] })) });
    await expect(page.locator('.editor-notice')).toContainText('Opened broken.json with 1 error');
    await expect(page.locator('.editor-problems li')).toContainText('/nodes/1/shape/size');
    await page.locator('.editor-problems button').first().click();
    await page.locator('.editor-inspector summary', { hasText: 'Node JSON' }).click();
    await page.getByLabel('Node JSON').fill(JSON.stringify({ id: 'crate', kind: 'shape', shape: { type: 'box', size: [1, 1, 1] } }));
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('.editor-problem-count')).toHaveText('0 errors · 0 warnings');
  });
});
