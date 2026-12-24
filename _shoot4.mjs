import { chromium } from '@playwright/test';
const OUT='/tmp/shots';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport:{width:1440,height:900}, deviceScaleFactor:2 });
const p = await ctx.newPage();
await p.addInitScript(()=>localStorage.setItem('paretomol-theme','light'));
const errs=[]; p.on('pageerror',e=>errs.push(String(e).slice(0,300)));
await p.goto('http://localhost:5180/',{waitUntil:'networkidle'});
await p.waitForTimeout(1200);
const d=p.getByRole('button',{name:'Dismiss'}); if(await d.count()) await d.first().click().catch(()=>{});
await p.getByRole('button',{name:/Load the example set/i}).first().click();
await p.waitForTimeout(9000);
await p.getByRole('button',{name:/Decision model/i}).first().click();
await p.waitForTimeout(600);
const pins=p.getByRole('button',{name:/^Pin .* for side-by-side comparison$/});
await pins.nth(0).click(); await p.waitForTimeout(300);
await pins.nth(2).click(); await p.waitForTimeout(600);
await p.mouse.wheel(0,-2000); await p.waitForTimeout(400);
// Open the pinned comparison.
const cmp=p.getByRole('button',{name:/Compare|pinned/i});
console.log('compare buttons', await cmp.count());
if(await cmp.count()) { await cmp.first().click(); await p.waitForTimeout(800); }
await p.screenshot({path:`${OUT}/pins-open-light-desktop.png`});
// Hard cutoff on MW.
await p.getByLabel('Hard cutoff for MW').fill('450');
await p.getByLabel('Hard cutoff for MW').blur();
await p.waitForTimeout(1200);
await p.screenshot({path:`${OUT}/cutoff-light-desktop.png`});
if(errs.length) console.log('errors',errs.slice(0,5));
await b.close();
console.log('ok');
