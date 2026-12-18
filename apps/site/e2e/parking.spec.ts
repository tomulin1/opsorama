import { ciScaled, expect, test, type Page } from './fixtures';

const NEW_OBJECTS = ['car', 'parking-bay', 'bay-lock', 'pay-station', 'rapid-charger', 'parking-sign', 'carport'];
const PARKING_KIT = NEW_OBJECTS.filter(slug => slug !== 'car');

test('parking models have live previews, contracts and usage snippets', async ({ page }) => {
  test.setTimeout(ciScaled(120000));
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  for (const slug of NEW_OBJECTS) {
    await page.goto(`/docs/objects/${slug}`); await expect(page.locator('canvas'), slug).toHaveCount(1);
    // Nothing in the batch has a built-in animation or a count.
    await expect(page.getByLabel('Object animation'), slug).toHaveCount(0);
    await expect(page.getByLabel('Object count', { exact: true }), slug).toHaveCount(0);
    await expect(page.getByText(`assetDescriptors.${slug}`, { exact: false }).first(), slug).toBeVisible();
    await page.getByLabel('Object color').fill('#765432');
    await page.getByRole('button', { name: 'JavaScript', exact: true }).click();
    const code = page.locator('.docs-code-block pre');
    await expect(code).toContainText(slug); await expect(code).toContainText('#765432');
    await expect(code).toContainText(slug === 'car' ? '@opsorama/objects/vehicles' : '@opsorama/objects/parking');
  }
  await page.goto('/docs/objects'); await page.getByRole('button', { name: 'Parking', exact: true }).click();
  await expect(page.getByRole('link', { name: /^Explore / })).toHaveCount(PARKING_KIT.length);
  expect(errors).toEqual([]);
});

async function expectPanelsInsideViewport(page: Page) {
  const outside = await page.locator('.pk-viewport').evaluate(stage => {
    const bounds = stage.getBoundingClientRect();
    return [...stage.querySelectorAll<HTMLElement>('.dp-panel, .zc-control')].filter(panel => {
      const style = getComputedStyle(panel), rect = panel.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && (rect.left < bounds.left - 1 || rect.top < bounds.top - 1 || rect.right > bounds.right + 1 || rect.bottom > bounds.bottom + 1);
    }).map(panel => panel.getAttribute('aria-label'));
  });
  expect(outside).toEqual([]);
}

test('car park fills the viewport with a floating HUD and inspects bays, bookings and devices', async ({ page }) => {
  test.setTimeout(ciScaled(120000));
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/examples/parking', { waitUntil: 'domcontentloaded' });
  const viewport = page.locator('.pk-viewport');
  // Toolbar buttons share names with the side-panel tabs, so scope them to the toolbar.
  const toolbar = page.getByRole('region', { name: 'Viewport controls', exact: true });
  await expect(page.locator('canvas')).toHaveCount(1);
  const originalCanvas = await page.locator('canvas').elementHandle();
  await expect(page.getByRole('button', { name: 'Vue', exact: true })).toHaveCount(0);
  await expect(viewport.locator('.hud-summary .dp-panel')).toHaveCount(4);
  const initial = (await viewport.boundingBox())!;
  expect(initial.width).toBe(page.viewportSize()!.width); expect(initial.height).toBeGreaterThan(page.viewportSize()!.height - 70);
  await expectPanelsInsideViewport(page);

  // Extra panels start closed; a metric card or a toolbar button opens them.
  await expect(viewport.locator('.hud-side-panel, .hud-floating-panel')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open zone occupancy', exact: true }).click();
  await page.getByRole('button', { name: /^Inspect bay B04:/ }).click();
  const bay = page.getByRole('complementary', { name: 'Bay inspector' });
  await expect(bay).toContainText('Bay B04'); await expect(bay).toContainText('5KL 7781'); await expect(bay.getByRole('alert')).toContainText('not on booking R-2104');
  await toolbar.getByRole('button', { name: 'Bookings', exact: true }).click();
  await page.getByRole('button', { name: /^Inspect booking R-2103 for bay B03:/ }).click();
  await expect(page.getByRole('complementary', { name: 'Bay inspector' })).toContainText('Raised');
  // The rapid-charging zone (the zone panel is still open): a finished car still blocks a 150 kW charger.
  await page.getByRole('button', { name: /^Inspect bay E03:/ }).click();
  await expect(page.getByRole('complementary', { name: 'Bay inspector' })).toContainText('DC rapid, 150 kW');
  await expect(page.getByRole('complementary', { name: 'Bay inspector' })).toContainText('Finished');
  await toolbar.getByRole('button', { name: 'Attention', exact: true }).click();
  await page.getByRole('button', { name: 'Inspect East pay station', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Pay station inspector' })).toContainText('Receipt paper low');
  // A click on a floating panel does not pick the scene object behind it.
  await page.getByRole('region', { name: 'Car park navigation', exact: true }).click({ position: { x: 8, y: 8 } });
  await expect(page.getByRole('complementary', { name: 'Pay station inspector' })).toBeVisible();
  await expectPanelsInsideViewport(page);
  await page.screenshot({ path: 'artifacts/parking-hud-desktop.png' });

  await page.getByRole('button', { name: 'Expand viewport', exact: true }).click();
  await expect(viewport).toHaveAttribute('data-expanded', 'true');
  expect((await viewport.boundingBox())!.height).toBe(page.viewportSize()!.height);
  await page.keyboard.press('Escape'); await expect(viewport).toHaveAttribute('data-expanded', 'false');
  await page.getByRole('button', { name: 'Hide information panels', exact: true }).click();
  await expect(viewport.locator('.dp-panel')).toHaveCount(1); await expect(page.getByRole('group', { name: 'Camera zoom', exact: true })).toBeVisible();
  expect(await originalCanvas!.evaluate(canvas => canvas.isConnected)).toBe(true);
  await page.getByRole('button', { name: 'Show information panels', exact: true }).click();

  await page.getByLabel('Mock snapshot').selectOption('evening');
  await expect(page.getByRole('region', { name: 'Car park metrics' })).toContainText('Bookings today');
  // The attention panel opened above stays open across the snapshot change.
  await expect(page.getByRole('region', { name: 'Items that need attention', exact: true })).toContainText('West pay station');

  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = (await viewport.boundingBox())!;
  expect(mobile.y + mobile.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  for (const panel of ['Zones', 'Attention', 'Info', 'Bookings']) { await toolbar.getByRole('button', { name: panel, exact: true }).click(); await expectPanelsInsideViewport(page); }
  await page.screenshot({ path: 'artifacts/parking-hud-mobile.png' });
  await page.setViewportSize({ width: 320, height: 844 }); await expectPanelsInsideViewport(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto('/examples'); await expect(page.getByRole('link', { name: 'Open car park example', exact: true })).toHaveAttribute('href', '/examples/parking');
  expect(errors).toEqual([]);
});
