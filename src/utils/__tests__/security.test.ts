import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLoopbackUrl, sanitizeHttpUrl, sanitizeSpreadsheetCell } from '../security';
import { parseFormula } from '../formula';
import { askAI } from '../ai';
import { setAdmetAIEndpoint } from '../admetAI';
import { setKermtEndpoint } from '../admetBackend';
import { setPriceUrl } from '../prices';
import { setPersonalSpaceUrl } from '../admetTiers';
import { setRascoreUrl } from '../rascore';

const ROOT = path.resolve(__dirname, '../../..');
const COMPONENTS_DIR = path.join(ROOT, 'src', 'components');

function installStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  });
  return store;
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (full.endsWith('.ts') || full.endsWith('.tsx')) out.push(full);
  }
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('URL & endpoint sanitization', () => {
  it('allows https everywhere and http only on loopback hosts', () => {
    expect(sanitizeHttpUrl('https://example.test/api/')).toBe('https://example.test/api');
    expect(sanitizeHttpUrl('http://localhost:8000/')).toBe('http://localhost:8000');
    expect(sanitizeHttpUrl('http://127.0.0.1:7860/v1/')).toBe('http://127.0.0.1:7860/v1');
    expect(sanitizeHttpUrl('http://[::1]:9000')).toBe('http://[::1]:9000');

    expect(sanitizeHttpUrl('')).toBeNull();
    expect(sanitizeHttpUrl('   ')).toBeNull();
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeHttpUrl('file:///etc/passwd')).toBeNull();
    expect(sanitizeHttpUrl('http://example.test/api')).toBeNull();
    expect(sanitizeHttpUrl('https://user:pass@example.test/api')).toBeNull();
    expect(sanitizeHttpUrl('https://token@example.test/api')).toBeNull();
  });

  it('detects loopback URLs accurately', () => {
    expect(isLoopbackUrl('http://localhost:8000')).toBe(true);
    expect(isLoopbackUrl('http://127.0.0.1:7860/health')).toBe(true);
    expect(isLoopbackUrl('https://[::1]:8443')).toBe(true);
    expect(isLoopbackUrl('https://ilkhamfy-admet-ai-api.hf.space')).toBe(false);
    expect(isLoopbackUrl('javascript:alert(1)')).toBe(false);
    expect(isLoopbackUrl('')).toBe(false);
  });

  it('ignores invalid URLs in localStorage endpoint setters', () => {
    const store = installStorage();
    setAdmetAIEndpoint('javascript:alert(1)');
    setKermtEndpoint('http://evil.example.com');
    setPriceUrl('data:text/plain,hi');
    setPersonalSpaceUrl('https://user:pass@example.com');
    setRascoreUrl('file:///tmp/x');
    expect(store.size).toBe(0);

    setAdmetAIEndpoint('https://safe.example.com/admet/');
    setKermtEndpoint('https://safe.example.com/kermt/');
    setPriceUrl('http://127.0.0.1:8080/');
    setPersonalSpaceUrl('https://safe.example.com/space/');
    setRascoreUrl('https://safe.example.com/ra/');
    expect(store.get('admetai_endpoint')).toBe('https://safe.example.com/admet');
    expect(store.get('kermt_endpoint')).toBe('https://safe.example.com/kermt');
    expect(store.get('price_proxy_url')).toBe('http://127.0.0.1:8080');
    expect(store.get('admetai_personal_url')).toBe('https://safe.example.com/space');
    expect(store.get('rascore_url')).toBe('https://safe.example.com/ra');
  });
});

describe('Spreadsheet formula injection sanitization', () => {
  it('prefixes dangerous leading characters while preserving numbers and normal text', () => {
    expect(sanitizeSpreadsheetCell('=CMD()')).toBe("'=CMD()");
    expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1");
    expect(sanitizeSpreadsheetCell('-1+1')).toBe("'-1+1");
    expect(sanitizeSpreadsheetCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(sanitizeSpreadsheetCell('\t=1')).toBe("'\t=1");
    expect(sanitizeSpreadsheetCell('\r=1')).toBe("'\r=1");

    expect(sanitizeSpreadsheetCell('-2.5')).toBe('-2.5');
    expect(sanitizeSpreadsheetCell('+3.14e-2')).toBe('+3.14e-2');
    expect(sanitizeSpreadsheetCell('aspirin')).toBe('aspirin');
    expect(sanitizeSpreadsheetCell('')).toBe('');
  });
});

describe('Formula parser DoS & prototype pollution guards', () => {
  it('rejects oversized formulas and excessive nesting', () => {
    expect(() => parseFormula('1+'.repeat(260) + '1')).toThrow(/maximum length/i);
    expect(() => parseFormula('('.repeat(60) + '1' + ')'.repeat(60))).toThrow(/maximum depth/i);
    expect(() => parseFormula('abs('.repeat(40) + '1' + ')'.repeat(40))).toThrow(/maximum depth/i);
  });

  it('prevents prototype property lookups on variables', () => {
    const fnConstructor = parseFormula('constructor + 1');
    const fnProto = parseFormula('__proto__ + 1');
    const fnToString = parseFormula('toString + 1');
    expect(fnConstructor({ MW: 100 })).toBe(1);
    expect(fnProto({ MW: 100 })).toBe(1);
    expect(fnToString({ MW: 100 })).toBe(1);
    expect(parseFormula('MW + 1')({ MW: 100 })).toBe(101);
  });
});

describe('AI API key transport hygiene', () => {
  it('sends Gemini API key in header instead of URL query string', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      }),
      text: async () => '',
    }));
    vi.stubGlobal('fetch', fetchMock);

    const out = await askAI('gemini', 'test-secret-key', 'hi', []);
    expect(out).toBe('ok');
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain('key=');
    expect(url).not.toContain('test-secret-key');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('test-secret-key');
  });
});

describe('Static XSS guard', () => {
  it('contains no unsafe innerHTML assignments in src/components/', () => {
    const hits: string[] = [];
    for (const file of walkFiles(COMPONENTS_DIR)) {
      const rel = path.relative(ROOT, file).replace(/\\/g, '/');
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (!/\.innerHTML\s*=/.test(line)) return;
        const isSafeClear = rel.endsWith('Mol3DViewer.tsx') && /\.innerHTML\s*=\s*['"]{2}\s*;/.test(line);
        if (!isSafeClear) hits.push(`${rel}:${idx + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
