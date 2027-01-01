import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const SRC_DIR = path.join(ROOT, 'src');
const COMPONENTS_DIR = path.join(SRC_DIR, 'components');

function walkFiles(dir: string, exts = new Set(['.ts', '.tsx'])): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      out.push(...walkFiles(full, exts));
    } else if (exts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function rel(file: string): string {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

describe('Design system static guards', () => {
  const srcFiles = walkFiles(SRC_DIR);
  const componentFiles = walkFiles(COMPONENTS_DIR);

  it('contains zero broken Tailwind v3 CSS-var opacity modifiers', () => {
    const re = /\b(?:bg|border(?:-[trblxy])?|ring|text|fill|stroke|from|via|to|divide|placeholder|outline)-\[var\(--[a-zA-Z0-9-]+\)\]\//g;
    const hits: string[] = [];
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const matches = content.match(re);
      if (matches) hits.push(`${rel(file)}: ${matches.join(', ')}`);
    }
    expect(hits).toEqual([]);
  });

  it('contains zero border-current/ opacity classes', () => {
    const hits: string[] = [];
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (/border-current\//.test(content)) hits.push(rel(file));
    }
    expect(hits).toEqual([]);
  });

  it('contains zero hex-alpha concatenations on CSS variable color helpers', () => {
    const re = /\b(?:dColor|scoreColor|statusColor|riskColor|tierColor)\([^)]*\)\s*\+\s*['"`][0-9a-fA-F]{2}['"`]/g;
    const hits: string[] = [];
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const matches = content.match(re);
      if (matches) hits.push(`${rel(file)}: ${matches.join(', ')}`);
    }
    expect(hits).toEqual([]);
  });

  it('contains zero banned off-palette hex colors in src/components/', () => {
    const banned = ['#3b82f6', '#60a5fa', '#f97316', '#a855f7', '#0ea5e9', '#1a2523', '#1d2825', '#06b6d4', '#38bdf8', '#b6a9c9', '#c7b899', '#d97777'];
    const re = new RegExp(`(?:${banned.map((h) => h.replace('#', '\\#')).join('|')})(?![0-9a-fA-F])`, 'gi');
    const hits: string[] = [];
    for (const file of componentFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const matches = content.match(re);
      if (matches) hits.push(`${rel(file)}: ${Array.from(new Set(matches.map((m) => m.toLowerCase()))).join(', ')}`);
    }
    expect(hits).toEqual([]);
  });

  it('registers every --*-rgb channel variable from tailwind.config.js in src/index.css and sets borderColor.DEFAULT', () => {
    const tw = fs.readFileSync(path.join(ROOT, 'tailwind.config.js'), 'utf8');
    const css = fs.readFileSync(path.join(SRC_DIR, 'index.css'), 'utf8');

    expect(tw).toMatch(/borderColor:\s*\{[\s\S]*?DEFAULT:\s*['"][^'"]+['"]/);

    const vars = Array.from(tw.matchAll(/var\((--[a-z0-9-]+-rgb)\)/gi)).map((m) => m[1]);
    expect(vars.length).toBeGreaterThan(10);
    const missing = vars.filter((v) => !new RegExp(`${v}\\s*:`).test(css));
    expect(missing).toEqual([]);
  });
});
