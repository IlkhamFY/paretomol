import { test, expect, waitForRDKit, analyse, type Page } from './rdkit';

const FORBIDDEN_OFFLINE_HOSTS = [
  'pubchem.ncbi.nlm.nih.gov',
  'rcsb.org',
  'ebi.ac.uk',
  'hf.space',
  'huggingface.co',
  'cartblanche22.docking.org',
  'api.molport.com',
  'paretomol-price-api.ilkhamfy.workers.dev',
  'generativelanguage.googleapis.com',
  'api.openai.com',
  'api.anthropic.com',
];

async function collectWhiteBorders(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bad: string[] = [];
    const white = 'rgb(229, 231, 235)';
    const els = Array.from(document.querySelectorAll('*'));
    for (const el of els) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const sides: Array<[string, string]> = [
        [cs.borderTopWidth, cs.borderTopColor],
        [cs.borderRightWidth, cs.borderRightColor],
        [cs.borderBottomWidth, cs.borderBottomColor],
        [cs.borderLeftWidth, cs.borderLeftColor],
      ];
      const hasWhite = sides.some(([w, c]) => parseFloat(w) >= 1 && c === white);
      if (hasWhite) {
        const tag = el.tagName.toLowerCase();
        const cls = typeof el.className === 'string' ? el.className.slice(0, 60) : '';
        bad.push(`${tag}.${cls}`);
        if (bad.length >= 10) break;
      }
    }
    return bad;
  });
}

async function checkViewportQuality(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `${label}: horizontal overflow (${overflow.scrollWidth} > ${overflow.innerWidth})`,
  ).toBeLessThanOrEqual(overflow.innerWidth + 1);

  const whiteBorders = await collectWhiteBorders(page);
  expect(whiteBorders, `${label}: unexpected #e5e7eb white borders`).toEqual([]);
}

test('desktop & mobile sweep has no overflow, white borders, or uncaught errors', async ({ page }) => {
  await page.route('**/*.hf.space/**', (route) => route.abort('failed'));
  await page.route('https://pubchem.ncbi.nlm.nih.gov/**', (route) => route.abort('failed'));
  await page.route('https://*.rcsb.org/**', (route) => route.abort('failed'));
  await page.route('https://alphafold.ebi.ac.uk/**', (route) => route.abort('failed'));

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (/ERR_FAILED|Failed to fetch|net::ERR_|CORS request did not succeed|Cross-Origin Request Blocked|Load failed/i.test(text)) return;
    consoleErrors.push(text);
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await waitForRDKit(page);
  await page.getByRole('button', { name: /Try with EGFR leads/i }).click();
  await expect(page.getByText(/18\s+molecules loaded/i).first()).toBeVisible({ timeout: 30_000 });

  const viewSteps: Array<{ label: string; open: () => Promise<void> }> = [
    { label: 'Pareto', open: async () => { await page.getByRole('button', { name: /^Explore$/ }).first().click(); await page.getByRole('button', { name: /^Pareto$/ }).first().click(); } },
    { label: 'Table', open: async () => { await page.getByRole('button', { name: /^Table$/ }).first().click(); } },
    { label: 'Compare', open: async () => { await page.getByRole('button', { name: /^Compare$/ }).first().click(); } },
    { label: 'ParetoADMET', open: async () => { await page.getByRole('button', { name: /^ParetoADMET$/ }).first().click(); } },
    { label: 'MPO', open: async () => { await page.getByRole('button', { name: /^Properties$/ }).first().click(); await page.getByRole('button', { name: /^MPO$/ }).first().click(); } },
    { label: 'Scoring', open: async () => { await page.getByRole('button', { name: /^Scoring$/ }).first().click(); } },
    { label: 'Parallel', open: async () => { await page.getByRole('button', { name: /^Parallel$/ }).first().click(); } },
    { label: 'Radar', open: async () => { await page.getByRole('button', { name: /^Radar$/ }).first().click(); } },
    { label: 'Scaffolds', open: async () => { await page.getByRole('button', { name: /^Structure$/ }).first().click(); await page.getByRole('button', { name: /^Scaffolds$/ }).first().click(); } },
    { label: 'Target 3D', open: async () => { await page.getByRole('button', { name: /^Target 3D$/ }).first().click(); } },
    { label: 'Similarity', open: async () => { await page.getByRole('button', { name: /^Similarity$/ }).first().click(); } },
    { label: 'Cliffs', open: async () => { await page.getByRole('button', { name: /^Cliffs$/ }).first().click(); } },
    { label: 'Stats', open: async () => { await page.getByRole('button', { name: /^Stats$/ }).first().click(); } },
  ];

  for (const step of viewSteps) {
    await step.open();
    await page.waitForTimeout(150);
    await checkViewportQuality(page, `desktop/${step.label}`);
  }

  // Open Analog Studio from desktop Pareto sidebar
  await page.getByRole('button', { name: /^Explore$/ }).first().click();
  await page.getByRole('button', { name: /^Pareto$/ }).first().click();
  await page.getByRole('button', { name: /Design analog from erlotinib/i }).click();
  await expect(page.getByRole('dialog', { name: /Analog Studio/i })).toBeVisible();
  await checkViewportQuality(page, 'desktop/AnalogStudio');
  await page.keyboard.press('Escape');

  // Mobile checks (390x844)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await checkViewportQuality(page, 'mobile/Pareto');

  const frontsGroup = page.getByRole('group', { name: /Visible Pareto fronts/i });
  if (await frontsGroup.isVisible().catch(() => false)) {
    const bounds = await frontsGroup.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { right: r.right, innerWidth: window.innerWidth };
    });
    expect(bounds.right, 'mobile Visible Pareto fronts overflow').toBeLessThanOrEqual(bounds.innerWidth + 1);
  }

  await page.getByRole('button', { name: /Open sidebar/i }).click();
  await page.getByRole('button', { name: /Design analog from erlotinib/i }).click();
  const dialog = page.getByRole('dialog', { name: /Analog Studio/i });
  await expect(dialog).toBeVisible();
  await checkViewportQuality(page, 'mobile/AnalogStudio');
  const footerBox = await dialog.evaluate((el) => {
    const d = el.getBoundingClientRect();
    const btns = Array.from(el.querySelectorAll('button')).slice(-3);
    const maxRight = Math.max(...btns.map((b) => b.getBoundingClientRect().right), d.right);
    return { maxRight, innerWidth: window.innerWidth };
  });
  expect(footerBox.maxRight, 'mobile Analog Studio footer overflow').toBeLessThanOrEqual(footerBox.innerWidth + 1);

  expect(pageErrors, 'uncaught page errors').toEqual([]);
  expect(consoleErrors, 'unexpected console errors').toEqual([]);
});

test('strict offline mode blocks all external chemistry and AI requests', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('paretomol_strict_offline', 'true');
  });

  const leakedUrls: string[] = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (FORBIDDEN_OFFLINE_HOSTS.some((host) => url.includes(host))) {
      leakedUrls.push(url);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });

  await page.goto('/');
  await waitForRDKit(page);
  await page.getByRole('button', { name: /Try with EGFR leads/i }).click();
  await expect(page.getByText(/18\s+molecules loaded/i).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^ParetoADMET$/ }).first().click();
  await expect(page.getByText(/Strict offline mode blocks remote ADMET requests/i).first()).toBeVisible();
  await page.getByRole('button', { name: /^Structure$/ }).first().click();
  await page.getByRole('button', { name: /^Target 3D$/ }).first().click();
  await expect(page.getByText(/Strict offline mode blocks/i).first()).toBeVisible();
  await page.waitForTimeout(800);

  expect(leakedUrls, 'external URLs leaked under strict offline mode').toEqual([]);
});

test('neutralizes HTML injection in molecule names and formula column names on tooltip hover', async ({ page }) => {
  await page.route('**/*.hf.space/**', (route) => route.abort('failed'));
  await page.route('https://pubchem.ncbi.nlm.nih.gov/**', (route) => route.abort('failed'));
  await page.route('https://*.rcsb.org/**', (route) => route.abort('failed'));
  await page.route('https://alphafold.ebi.ac.uk/**', (route) => route.abort('failed'));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await waitForRDKit(page);
  await analyse(
    page,
    [
      'CC(=O)Oc1ccccc1C(=O)O <img src=x onerror="window.__xss=1">',
      'CC(C)Cc1ccc(cc1)C(C)C(=O)O ibuprofen',
      'CN1C=NC2=C1C(=O)N(C(=O)N2C)C caffeine',
    ].join('\n'),
  );
  await expect(page.getByText(/3\s+molecules loaded/i).first()).toBeVisible();

  await page.getByRole('button', { name: /^Table$/ }).first().click();
  await page.getByRole('button', { name: /^Column$/ }).click();
  await page.getByPlaceholder(/Column name/i).fill('<img src=x onerror="window.__xss=2">');
  await page.getByPlaceholder(/Expression/i).fill('MW + 1');
  await page.getByRole('button', { name: /^Add$/ }).click();

  await page.getByRole('button', { name: /^Pareto$/ }).first().click();
  const paretoCanvas = page.locator('canvas').first();
  const pBox = await paretoCanvas.boundingBox();
  if (pBox) {
    await page.mouse.move(pBox.x + pBox.width * 0.4, pBox.y + pBox.height * 0.5);
    await page.mouse.move(pBox.x + pBox.width * 0.6, pBox.y + pBox.height * 0.4);
  }

  await page.getByRole('button', { name: /^Properties$/ }).first().click();
  await page.getByRole('button', { name: /^Parallel$/ }).first().click();
  const parCanvas = page.locator('canvas').first();
  const parBox = await parCanvas.boundingBox();
  if (parBox) {
    await page.mouse.move(parBox.x + parBox.width * 0.3, parBox.y + parBox.height * 0.45);
    await page.mouse.move(parBox.x + parBox.width * 0.5, parBox.y + parBox.height * 0.55);
  }

  const xssState = await page.evaluate(() => ({
    flag: (window as unknown as { __xss?: unknown }).__xss,
    badImages: document.querySelectorAll('img[src="x"]').length,
  }));
  expect(xssState.flag).toBeUndefined();
  expect(xssState.badImages).toBe(0);
});

test('covers sanitize & desalt, scaffold fragment filter, and keyboard overlays', async ({ page }) => {
  await page.route('**/*.hf.space/**', (route) => route.abort('failed'));
  await page.route('https://pubchem.ncbi.nlm.nih.gov/**', (route) => route.abort('failed'));
  await page.route('https://*.rcsb.org/**', (route) => route.abort('failed'));
  await page.route('https://alphafold.ebi.ac.uk/**', (route) => route.abort('failed'));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await waitForRDKit(page);

  // Sanitize & Desalt flow
  await analyse(
    page,
    [
      'CCO.[Na+].Cl salt_a',
      'CCO.[Na+].Cl salt_dup',
      'CC(=O)Oc1ccccc1C(=O)O aspirin',
    ].join('\n'),
  );
  const fixAll = page.getByRole('button', { name: /Fix all/i });
  await expect(fixAll).toBeVisible();
  await fixAll.click();
  await expect(page.getByText(/2\s+molecules loaded/i).first()).toBeVisible({ timeout: 20_000 });

  // Scaffolds fragment filter flow (EGFR flagship)
  await page.goto('/');
  await waitForRDKit(page);
  await page.getByRole('button', { name: /Try with EGFR leads/i }).click();
  await expect(page.getByText(/18\s+molecules loaded/i).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Structure$/ }).first().click();
  await page.getByRole('button', { name: /^Scaffolds$/ }).first().click();
  const quinazoline = page.getByRole('button', { name: /Quinazoline/i }).first();
  await expect(quinazoline).toBeVisible();
  await quinazoline.click();
  await expect(page.getByText(/Showing \d+ of \d+ scaffolds matching Quinazoline/i)).toBeVisible();

  // Command palette & Escape overlays
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: /More options/i }).click();
  await page.getByRole('menuitem', { name: /^Docs$/ }).click();
  const closeDocs = page.getByRole('button', { name: 'Close docs' });
  await expect(closeDocs).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(closeDocs).toHaveCount(0);

  await page.getByRole('button', { name: /More options/i }).click();
  await page.getByRole('menuitem', { name: /ParetoADMET benchmark/i }).click();
  const closeBenchmark = page.getByRole('button', { name: 'Close ParetoADMET' });
  await expect(closeBenchmark).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(closeBenchmark).toHaveCount(0);
});
