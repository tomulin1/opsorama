import { expect, test } from './fixtures';

test('data sources feed the scene and panels through every adapter, and an outage turns the docks offline and back', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/examples/data-sources');
  const panels = page.locator('.data-sources-panels');
  for (const framework of ['React', 'Vue', 'JavaScript']) {
    await page.getByRole('button', { name: framework, exact: true }).click();
    await expect(page.locator('canvas')).toHaveCount(1);
    await expect(panels.locator('[data-freshness="fresh"]')).toHaveCount(2, { timeout: 10_000 });
    await expect(panels).toContainText('D1:');
    await expect(panels).toContainText('Replaying a recording');
    await expect(panels).toContainText(/rack: \d+ pallets/);
  }
  await page.getByLabel('Simulate a dock API outage').check();
  await expect(panels.locator('.dp-freshness').first()).toHaveAttribute('data-freshness', 'offline', { timeout: 15_000 });
  await expect(panels.locator('.dp-freshness').first()).toContainText('Offline · last data');
  await expect(panels).toContainText('D1:');
  await page.getByLabel('Simulate a dock API outage').uncheck();
  await expect(panels.locator('.dp-freshness').first()).toHaveAttribute('data-freshness', 'fresh', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Unmount scene' }).click();
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByText('Scene unmounted · sources stopped')).toBeVisible();
  await page.getByRole('button', { name: 'Mount scene' }).click();
  await expect(panels.locator('[data-freshness="fresh"]')).toHaveCount(2, { timeout: 10_000 });
  expect(errors).toEqual([]);
});
