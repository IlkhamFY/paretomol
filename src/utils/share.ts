import LZString from 'lz-string';
import type { Molecule } from './types';

/** Encode molecules to a string suitable for URL (SMILES + name per line). */
export function encodeMoleculesToPayload(molecules: Molecule[]): string {
  return molecules.map((m) => `${m.smiles} ${m.name}`).join('\n');
}

/** Compress payload for URL query param. */
export function compressPayload(payload: string): string {
  return LZString.compressToEncodedURIComponent(payload);
}

const MAX_COMPRESSED_CHARS = 100_000;
const MAX_DECOMPRESSED_CHARS = 500_000;

/** Decompress from URL query param; returns null on failure or oversized input. */
export function decompressPayload(compressed: string): string | null {
  if (!compressed || compressed.length > MAX_COMPRESSED_CHARS) return null;
  try {
    const out = LZString.decompressFromEncodedURIComponent(compressed);
    if (!out || out.length > MAX_DECOMPRESSED_CHARS) return null;
    return out;
  } catch {
    return null;
  }
}

/** Get shareable URL with encoded molecules and optional active tab. */
export function getShareableUrl(molecules: Molecule[], activeTab?: string): string {
  const payload = encodeMoleculesToPayload(molecules);
  const compressed = compressPayload(payload);
  const url = new URL(window.location.href.split('?')[0]);
  url.searchParams.set('m', compressed);
  if (activeTab && activeTab !== 'pareto') url.searchParams.set('tab', activeTab);
  return url.toString();
}

export type DemoPresetId = 'egfr' | 'kinase' | 'fda' | 'statins' | 'cns' | 'antihypertensives';

const DEMO_ALIASES: Record<string, DemoPresetId> = {
  egfr: 'egfr',
  flagship: 'egfr',
  kinase: 'kinase',
  fda: 'fda',
  fda_approved: 'fda',
  statins: 'statins',
  cns: 'cns',
  cns_drugs: 'cns',
  antihypertensives: 'antihypertensives',
};

/** Read initial demo preset from URL (?demo=egfr|cns|statins|fda|kinase|antihypertensives). */
export function getInitialDemoFromUrl(
  search = typeof window !== 'undefined' ? window.location.search : '',
): DemoPresetId | null {
  const params = new URLSearchParams(search);
  const raw = params.get('demo')?.trim().toLowerCase();
  if (!raw) return null;
  return DEMO_ALIASES[raw] ?? null;
}

/** Read initial active tab from URL (?tab=). */
export function getInitialTabFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get('tab');
}

/** Read initial payload from current URL (?m=). Call once on mount. */
export function getInitialPayloadFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const compressed = params.get('m');
  if (!compressed) return null;
  return decompressPayload(compressed);
}
