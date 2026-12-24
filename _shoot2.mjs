import { chromium } from '@playwright/test';
const OUT = '/tmp/shots';
const URL = 'http://localhost:5180/';

async function withPage(theme, viewport, fn) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.addInitScript(t => localStorage.setItem('paretomol-theme', t), theme);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  await fn(page);
  if (errors.length) console.log('errors:', errors.slice(0, 5));
  await browser.close();
}

async function load(page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  if (await dismiss.count()) await dismiss.first().click().catch(() => {});
  await page.getByRole('button', { name: /Load the example set/i }).first().click();
  await page.waitForTimeout(9000);
}

const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };

await withPage('light', desktop, async page => {
  await load(page);
  await page.getByRole('button', { name: /Decision model/i }).first().click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/decision-light-desktop.png` });
  await page.keyboard.press('Meta+k');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/palette-light-desktop.png` });
  await page.keyboard.press('Escape');
  // Front peeling to all layers.
  await page.getByRole('button', { name: 'All', exact: true }).first().click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/fronts-light-desktop.png` });
});

await withPage('dark', desktop, async page => {
  await load(page);
  await page.getByRole('button', { name: /Decision model/i }).first().click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/decision-dark-desktop.png` });
});

await withPage('light', mobile, async page => {
  await load(page);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/pareto-light-mobile.png` });
});

await withPage('light', desktop, async page => {
  await page.getByRole('link', { name: /Docs/i }).first().click().catch(async () => {
    await page.getByRole('button', { name: /Docs/i }).first().click();
  });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/docs-light-desktop.png` });
});

await withPage('light', desktop, async page => {
  await page.getByRole('button', { name: /ParetoADMET/i }).first().click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/paretoadmet-light-desktop.png` });
});

console.log('done');
