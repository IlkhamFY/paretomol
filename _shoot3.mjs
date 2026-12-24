import { chromium } from '@playwright/test';
const OUT = '/tmp/shots';
const URL = 'http://localhost:5180/';
const viewport = { width: 1440, height: 900 };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, recordVideo: { dir: '/tmp/video', size: viewport } });
const page = await ctx.newPage();
await page.addInitScript(() => localStorage.setItem('paretomol-theme', 'light'));
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 300)));

// Visible cursor plus a label for each shortcut key, drawn by the page itself.
await page.addInitScript(() => {
  const install = () => {
    const dot = document.createElement('div');
    dot.style.cssText = 'position:fixed;width:16px;height:16px;border:2px solid #F03C31;border-radius:50%;z-index:2147483647;pointer-events:none;transform:translate(-50%,-50%);transition:transform .05s';
    document.body.appendChild(dot);
    addEventListener('mousemove', e => { dot.style.left = e.clientX + 'px'; dot.style.top = e.clientY + 'px'; }, true);
    addEventListener('keydown', e => {
      const special = e.metaKey || e.ctrlKey || e.key.length > 1;
      if (!special) return;
      const el = document.createElement('div');
      el.textContent = (e.metaKey ? '\u2318 ' : '') + (e.ctrlKey ? 'Ctrl ' : '') + e.key;
      el.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#000;color:#fff;font:600 14px Inter,sans-serif;padding:6px 10px;z-index:2147483647;pointer-events:none';
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 1000);
    }, true);
  };
  if (document.body) install(); else addEventListener('DOMContentLoaded', install);
});

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const dismiss = page.getByRole('button', { name: 'Dismiss' });
if (await dismiss.count()) await dismiss.first().click().catch(() => {});

await page.getByRole('button', { name: /Load the example set/i }).first().hover();
await page.waitForTimeout(400);
await page.getByRole('button', { name: /Load the example set/i }).first().click();
await page.waitForTimeout(9000);

// Open the decision model.
await page.getByRole('button', { name: /Decision model/i }).first().click();
await page.waitForTimeout(800);

// Pin two compounds from the compromise ranking.
const pins = page.getByRole('button', { name: /^Pin .* for side-by-side comparison$/ });
const pinCount = await pins.count();
console.log('pin checkboxes:', pinCount);
if (pinCount >= 2) {
  await pins.nth(0).click();
  await page.waitForTimeout(400);
  await pins.nth(1).click();
  await page.waitForTimeout(800);
}
await page.screenshot({ path: `${OUT}/pinned-light-desktop.png` });

// Peel the fronts open and look at the chart.
await page.getByRole('button', { name: 'All', exact: true }).first().click();
await page.waitForTimeout(600);
await page.getByRole('button', { name: /Decision model/i }).first().click();
await page.waitForTimeout(400);
await page.mouse.wheel(0, 420);
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/chart-fronts-light-desktop.png` });

// Apply a hard cutoff and watch the front answer it.
await page.mouse.wheel(0, -420);
await page.getByRole('button', { name: /Decision model/i }).first().click();
await page.waitForTimeout(500);
const cutoff = page.getByLabel('Hard cutoff for MW');
await cutoff.fill('450');
await cutoff.blur();
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/cutoff-light-desktop.png` });

if (errors.length) console.log('page errors:', errors.slice(0, 6));
await ctx.close();
await browser.close();
console.log('done');
