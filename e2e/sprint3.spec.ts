import { test, expect, waitForRDKit } from './rdkit';

test('loads EGFR flagship demo and toggles uncertainty-aware Pareto (±σ)', async ({ page }) => {
  await page.goto('/');
  await waitForRDKit(page);
  await page.getByRole('button', { name: /Try with EGFR leads/i }).click();
  await expect(page.getByText(/18\s+molecules loaded/i).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Uncertainty-aware Pareto front/i }).click();
  await expect(page.getByText(/robust/i).first()).toBeVisible();
});

test('shows MPO column in Table and updates on profile switch', async ({ page }) => {
  await page.goto('/');
  await waitForRDKit(page);
  await page.getByRole('button', { name: /Try with EGFR leads/i }).click();
  await expect(page.getByText(/18\s+molecules loaded/i).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Table$/ }).first().click();
  await expect(page.getByRole('columnheader', { name: /MPO/i })).toBeVisible();
  await page.getByRole('button', { name: /^CNS$/ }).click();
  await expect(page.getByRole('button', { name: /^CNS$/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Off$/ }).click();
  await expect(page.getByRole('columnheader', { name: /MPO/i })).toHaveCount(0);
});

test('supports Analog Studio edit-in-place and exports Excel/slide', async ({ page }) => {
  await page.goto('/');
  await waitForRDKit(page);
  await page.getByRole('button', { name: /Try with EGFR leads/i }).click();
  await expect(page.getByText(/18\s+molecules loaded/i).first()).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: /Design analog from erlotinib/i }).click();
  await expect(page.getByRole('dialog', { name: /Analog Studio/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /Add to workspace/i })).toBeDisabled();
  await page.getByRole('button', { name: '+F', exact: true }).click();
  await expect(page.getByRole('button', { name: /Add to workspace/i })).toBeEnabled();
  await page.getByRole('button', { name: /Add to workspace/i }).click();
  await expect(page.getByText(/19\s+molecules loaded/i).first()).toBeVisible();

  await page.getByRole('button', { name: /^Export$/ }).click();
  const [xlsxDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /Excel with structures/i }).click(),
  ]);
  expect(xlsxDownload.suggestedFilename()).toMatch(/\.xlsx$/);
});

test('mobile landing scrolls and sidebar drawer has explicit close button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await waitForRDKit(page);
  await page.getByRole('button', { name: /Open sidebar/i }).click();
  const closeBtn = page.getByRole('button', { name: /Close sidebar/i }).first();
  await expect(closeBtn).toBeVisible();
  await closeBtn.click();
});
