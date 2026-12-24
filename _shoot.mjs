import { chromium } from '@playwright/test';
import fs from 'node:fs';

const OUT = '/tmp/shots';
const URL = 'http://localhost:5180/';
fs.mkdirSync(OUT, { recursive: true });

const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };

async function shoot(theme, viewport, name, steps) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.addInitScript(t => localStorage.setItem('paretomol-theme', t), theme);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  if (steps) await steps(page);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  if (errors.length) console.log(`[${name}] errors:`, errors.slice(0, 5));
  await browser.close();
}

async function loadSet(page) {
  // Dismiss any session restore prompt, then load an example set.
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  if (await dismiss.count()) await dismiss.first().click().catch(() => {});
  const start = page.getByRole('button', { name: /Kinase inhibitors/i }).first();
  await start.click();
  await page.waitForTimeout(1200);
  const analyze = page.getByRole('button', { name: /Analyze molecules/i }).first();
  if (await analyze.count()) { await analyze.click(); }
  await page.waitForTimeout(9000);
}

await shoot('light', desktop, 'landing-light-desktop');
await shoot('dark', desktop, 'landing-dark-desktop');
await shoot('light', mobile, 'landing-light-mobile');
await shoot('dark', mobile, 'landing-dark-mobile');

await shoot('light', desktop, 'pareto-light-desktop', loadSet);
await shoot('dark', desktop, 'pareto-dark-desktop', loadSet);
await shoot('light', mobile, 'pareto-light-mobile', loadSet);

console.log('done');
