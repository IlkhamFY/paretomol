/**
 * ADMET prediction backends.
 *
 * `hybrid` is the default: ParetoADMET (full fine-tune of NV-KERMT-70M-v2-1)
 * leads on four oral endpoints, and ADMET-AI fills the remaining panel.
 * `paretoadmet` queries only the oral-profile Space. `admet-ai` queries only
 * the Chemprop D-MPNN Space.
 *
 * NVIDIA's released Contrastive KERMT weights (nvidia/NV-KERMT-70M-v2-1,
 * checkpoint kermt_contrastive_v2.1.pt) are a pretrained graph-transformer
 * backbone. The model card and the upstream `kermt-infer` skill both refuse
 * property prediction until task heads exist. This module never invents
 * endpoint numbers from embeddings.
 *
 * The live ParetoADMET Space currently serves four oral endpoints. The
 * 22-endpoint ParetoADMET engine is not deployed on that Space.
 */

import { PRIMARY_ADMET_KEYS } from './admetAI';

export type AdmetBackendId = 'hybrid' | 'paretoadmet' | 'admet-ai';
export type PredictionSource = 'paretoadmet' | 'admet-ai';

export const ADMET_BACKEND_STORAGE_KEY = 'admet_backend';
export const KERMT_ENDPOINT_STORAGE_KEY = 'kermt_endpoint';
export const ADMET_CACHE_BACKEND_KEY = 'admet_cache_backend';
export const ADMET_CACHE_SOURCES_KEY = 'admet_cache_sources';
export const ADMET_CACHE_PERCENTILES_KEY = 'admet_cache_percentiles';

export type PercentileMap = Record<string, number>;
export type CachePercentiles = Record<string, PercentileMap>;
export type PercentileTone = 'pass' | 'warn' | 'fail' | 'neutral';

export interface PercentileSummary {
  pill: string;
  sentence: string;
  tone: PercentileTone;
}

const PRIMARY_ADMET_SET = new Set<string>(PRIMARY_ADMET_KEYS);
const PERCENTILE_SUFFIXES = ['_drugbank_approved_percentile', '_pct'] as const;

export function extractDrugBankPercentiles(row: Record<string, unknown>): PercentileMap {
  const out: PercentileMap = {};
  for (const [rawKey, rawVal] of Object.entries(row)) {
    const suffix = PERCENTILE_SUFFIXES.find((s) => rawKey.endsWith(s));
    if (!suffix) continue;
    if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) continue;
    const baseKey = rawKey.slice(0, -suffix.length);
    if (!PRIMARY_ADMET_SET.has(baseKey)) continue;
    const clamped = Math.min(100, Math.max(0, Math.round(rawVal * 10) / 10));
    out[baseKey] = clamped;
  }
  return out;
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

export function formatPercentileSummary(
  pct: number,
  safeDir: 'low' | 'high' | null,
): PercentileSummary {
  const p = Math.round(Math.min(100, Math.max(0, pct)));
  const pill = `P${p}`;
  if (safeDir === 'low') {
    const tone: PercentileTone = p >= 75 ? 'fail' : p >= 50 ? 'warn' : 'pass';
    return { pill, sentence: `Higher risk than ${p}% of approved drugs`, tone };
  }
  if (safeDir === 'high') {
    const tone: PercentileTone = p <= 25 ? 'fail' : p <= 50 ? 'warn' : 'pass';
    const sentence = p >= 50
      ? `Higher than ${p}% of approved drugs`
      : `Lower than ${100 - p}% of approved drugs`;
    return { pill, sentence, tone };
  }
  return { pill, sentence: `${ordinal(p)} percentile of approved drugs`, tone: 'neutral' };
}

/** Live oral-profile Space. Used when `kermt_endpoint` is unset. Never the ADMET-AI URL. */
export const KERMT_DEFAULT_ENDPOINT = 'https://ilkhamfy-peppareto-api.hf.space';

/** Hugging Face repo for the current Contrastive KERMT backbone. */
export const KERMT_BACKBONE_REPO = 'nvidia/NV-KERMT-70M-v2-1';

export const KERMT_BACKBONE_MESSAGE =
  'NVIDIA Contrastive KERMT (nvidia/NV-KERMT-70M-v2-1) is a pretrained backbone. ' +
  'The released checkpoint returns embeddings, not ADMET endpoints, until it is fine-tuned ' +
  'on a labeled dataset. ParetoMol does not turn embeddings into property scores.';

/**
 * Oral Profile columns the live ParetoADMET Space fine-tunes.
 * Classification scores from that checkpoint are probabilities in [0, 1].
 * The mapper still accepts any other finite columns a checkpoint returns.
 */
export const KERMT_ORAL_PROFILE_TASKS = [
  'HIA_Hou',
  'BBB_Martins',
  'Pgp_Broccatelli',
  'Bioavailability_Ma',
] as const;

export const PARETOADMET_ORAL_TASKS = KERMT_ORAL_PROFILE_TASKS;

const PARETOADMET_ORAL_SET = new Set<string>(PARETOADMET_ORAL_TASKS);

/** ADMET-AI panel columns excluding make-ability scores added later. */
export const ADMET_AI_PANEL_KEYS = PRIMARY_ADMET_KEYS.filter(
  (k) => k !== 'RAScore' && k !== 'SCScore',
);

/** Hybrid fill count: ADMET-AI panel minus the four ParetoADMET oral tasks. */
export const HYBRID_ADMET_AI_FILL_COUNT = ADMET_AI_PANEL_KEYS.filter(
  (k) => !PARETOADMET_ORAL_SET.has(k),
).length;

export const KERMT_NO_ENDPOINT_MESSAGE =
  'ParetoADMET has no shared prediction endpoint. ' +
  KERMT_BACKBONE_MESSAGE +
  ' Point the ParetoADMET backend at a Space that serves a fine-tuned checkpoint.';

export const PARETOADMET_HYBRID_NOTE =
  `ParetoADMET runs a full fine-tune of ${KERMT_BACKBONE_REPO} on four oral endpoints ` +
  `(HIA, BBB, Pgp, bioavailability). Hybrid mode uses those scores and fills the other ` +
  `${HYBRID_ADMET_AI_FILL_COUNT} endpoints from ADMET-AI until the 22-endpoint ParetoADMET Space launches.`;

export const PARETOADMET_ORAL_NOTE =
  `ParetoADMET runs a full fine-tune of ${KERMT_BACKBONE_REPO} on four oral endpoints ` +
  `(HIA, BBB, Pgp, bioavailability). Other ADMET categories are not queried in this mode.`;

export const ADMET_AI_NOTE =
  'ADMET-AI (Chemprop D-MPNN) predicts the full TDC panel. Switch to ParetoADMET to use the fine-tuned oral endpoints.';

const RESERVED_KEYS = new Set([
  'name',
  'smiles',
  'embedding',
  'embeddings',
  'latent',
  'atom_from_atom',
  'bond_from_atom',
  'atom_from_bond',
  'bond_from_bond',
]);

const ALERT_KEYS = ['PAINS_alert', 'BRENK_alert', 'NIH_alert'] as const;

export class KermtNoPropertyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KermtNoPropertyError';
  }
}

export function isParetoAdmetOralKey(key: string): boolean {
  return PARETOADMET_ORAL_SET.has(key);
}

export function usesParetoAdmet(backend: AdmetBackendId): boolean {
  return backend === 'hybrid' || backend === 'paretoadmet';
}

export function usesAdmetAI(backend: AdmetBackendId): boolean {
  return backend === 'hybrid' || backend === 'admet-ai';
}

export function sourceLabel(source: PredictionSource): string {
  return source === 'paretoadmet' ? 'ParetoADMET' : 'ADMET-AI';
}

function normalizeBackend(raw: string | null): AdmetBackendId {
  if (raw === 'admet-ai') return 'admet-ai';
  if (raw === 'paretoadmet' || raw === 'kermt') return 'paretoadmet';
  if (raw === 'hybrid') return 'hybrid';
  return 'hybrid';
}

export function getAdmetBackend(): AdmetBackendId {
  try {
    return normalizeBackend(localStorage.getItem(ADMET_BACKEND_STORAGE_KEY));
  } catch {
    return 'hybrid';
  }
}

export function setAdmetBackend(id: AdmetBackendId): void {
  try {
    localStorage.setItem(ADMET_BACKEND_STORAGE_KEY, id);
  } catch { /* storage unavailable */ }
}

/**
 * Fine-tuned ParetoADMET Space. A stored override wins, including an empty string
 * (no request). Unset storage uses the live Space. Never the ADMET-AI URL.
 */
export function getKermtEndpoint(): string {
  try {
    const stored = localStorage.getItem(KERMT_ENDPOINT_STORAGE_KEY);
    if (stored === null) return KERMT_DEFAULT_ENDPOINT;
    return stored.replace(/\/$/, '');
  } catch {
    return KERMT_DEFAULT_ENDPOINT;
  }
}

export function setKermtEndpoint(url: string): void {
  try {
    localStorage.setItem(KERMT_ENDPOINT_STORAGE_KEY, url.trim().replace(/\/$/, ''));
  } catch { /* storage unavailable */ }
}

export function clearKermtEndpoint(): void {
  try {
    localStorage.removeItem(KERMT_ENDPOINT_STORAGE_KEY);
  } catch { /* storage unavailable */ }
}

/**
 * Body posted to either backend. Same shape as the existing ADMET-AI client
 * (`POST /predict` with `{ smiles, names }`) so a ParetoADMET Space can be a sibling.
 */
export function buildAdmetPredictBody(
  smiles: string[],
  names?: string[],
): { smiles: string[]; names?: string[] } {
  return names ? { smiles, names } : { smiles };
}

export interface MappedAdmetRow {
  name: string;
  smiles: string;
  [key: string]: number | string;
}

export type SourceMap = Record<string, PredictionSource>;

export interface HybridMergeResult {
  results: MappedAdmetRow[];
  sources: SourceMap[];
  paretoOk: boolean;
  admetOk: boolean;
  warnings: string[];
}

/**
 * Keep finite scalar endpoint columns. Drop embedding vectors and any
 * non-numeric field. Throw when the payload has no property columns, including
 * the backbone-only case where the server returned embeddings.
 */
export function mapKermtPredictResponse(data: unknown): {
  results: MappedAdmetRow[];
  properties: string[];
} {
  if (!data || typeof data !== 'object') {
    throw new KermtNoPropertyError('ParetoADMET response was not a JSON object.');
  }
  const body = data as Record<string, unknown>;
  if (body.task_heads === false) {
    throw new KermtNoPropertyError(KERMT_BACKBONE_MESSAGE);
  }
  if (typeof body.error === 'string' && body.error.length > 0 && !Array.isArray(body.results)) {
    throw new KermtNoPropertyError(body.error);
  }
  if (!Array.isArray(body.results)) {
    throw new KermtNoPropertyError('ParetoADMET response is missing a results array.');
  }

  const properties: string[] = [];
  const seen = new Set<string>();
  const results: MappedAdmetRow[] = [];
  let sawEmbedding = false;

  for (const row of body.results) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const smiles = typeof rec.smiles === 'string' ? rec.smiles : '';
    const name = typeof rec.name === 'string' ? rec.name : smiles;
    const out: MappedAdmetRow = { name, smiles };
    for (const [key, value] of Object.entries(rec)) {
      if (RESERVED_KEYS.has(key) || /embed/i.test(key)) {
        if (key !== 'name' && key !== 'smiles') sawEmbedding = true;
        continue;
      }
      if (Array.isArray(value)) {
        sawEmbedding = true;
        continue;
      }
      if (typeof value === 'number' && Number.isFinite(value)) {
        out[key] = value;
        if (!seen.has(key)) {
          seen.add(key);
          properties.push(key);
        }
      }
    }
    results.push(out);
  }

  if (properties.length === 0) {
    throw new KermtNoPropertyError(
      sawEmbedding
        ? KERMT_BACKBONE_MESSAGE
        : 'ParetoADMET response contained no numeric endpoints.',
    );
  }
  return { results, properties };
}

function indexRows(rows: MappedAdmetRow[] | null | undefined): {
  bySmiles: Map<string, MappedAdmetRow>;
  list: MappedAdmetRow[];
} {
  const bySmiles = new Map<string, MappedAdmetRow>();
  const list = rows ?? [];
  for (const row of list) {
    if (row.smiles) bySmiles.set(row.smiles, row);
  }
  return { bySmiles, list };
}

function rowFor(
  mol: { name: string; smiles: string },
  index: number,
  indexed: { bySmiles: Map<string, MappedAdmetRow>; list: MappedAdmetRow[] },
  totalMolecules: number,
): MappedAdmetRow | undefined {
  const matched = indexed.bySmiles.get(mol.smiles);
  if (matched) return matched;
  if (indexed.list.length !== totalMolecules) return undefined;
  const positional = indexed.list[index];
  if (!positional) return undefined;
  return !positional.smiles ? positional : undefined;
}

function numericEntries(row: MappedAdmetRow | undefined): Array<[string, number]> {
  if (!row) return [];
  const out: Array<[string, number]> = [];
  for (const [key, value] of Object.entries(row)) {
    if (key === 'name' || key === 'smiles') continue;
    if (typeof value === 'number' && Number.isFinite(value)) out.push([key, value]);
  }
  return out;
}

/**
 * Merge parallel ParetoADMET and ADMET-AI payloads.
 * ParetoADMET leads on its four oral endpoints. ADMET-AI fills every other
 * numeric column. A failed backend is omitted rather than invented.
 */
export function mergeHybridPredictions(
  molecules: { name: string; smiles: string }[],
  paretoRows: MappedAdmetRow[] | null,
  admetRows: MappedAdmetRow[] | null,
  errors: { pareto?: string | null; admet?: string | null } = {},
): HybridMergeResult {
  const paretoOk = Array.isArray(paretoRows) && paretoRows.length > 0;
  const admetOk = Array.isArray(admetRows) && admetRows.length > 0;
  const warnings: string[] = [];
  if (!paretoOk) {
    warnings.push(
      errors.pareto
        ? `ParetoADMET was unavailable (${errors.pareto}). Oral endpoints fall back to ADMET-AI when that service returned them.`
        : 'ParetoADMET was unavailable. Oral endpoints fall back to ADMET-AI when that service returned them.',
    );
  }
  if (!admetOk) {
    warnings.push(
      errors.admet
        ? `ADMET-AI was unavailable (${errors.admet}). Only ParetoADMET oral endpoints are shown.`
        : 'ADMET-AI was unavailable. Only ParetoADMET oral endpoints are shown.',
    );
  }
  if (!paretoOk && !admetOk) {
    throw new Error(warnings.join(' '));
  }

  const pareto = indexRows(paretoOk ? paretoRows : null);
  const admet = indexRows(admetOk ? admetRows : null);
  const results: MappedAdmetRow[] = [];
  const sources: SourceMap[] = [];

  molecules.forEach((mol, index) => {
    const out: MappedAdmetRow = { name: mol.name, smiles: mol.smiles };
    const src: SourceMap = {};
    const admetRow = rowFor(mol, index, admet, molecules.length);
    const paretoRow = rowFor(mol, index, pareto, molecules.length);

    for (const [key, value] of numericEntries(admetRow)) {
      out[key] = value;
      src[key] = 'admet-ai';
    }
    for (const [key, value] of numericEntries(paretoRow)) {
      if (!PARETOADMET_ORAL_SET.has(key) && paretoOk && admetOk) {
        // Hybrid keeps ParetoADMET on the four oral tasks only.
        continue;
      }
      out[key] = value;
      src[key] = 'paretoadmet';
    }
    results.push(out);
    sources.push(src);
  });

  return { results, sources, paretoOk, admetOk, warnings };
}

export function sourcesForSingleBackend(
  rows: MappedAdmetRow[],
  source: PredictionSource,
): SourceMap[] {
  return rows.map((row) => {
    const src: SourceMap = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === 'name' || key === 'smiles') continue;
      if (typeof value === 'number' && Number.isFinite(value)) src[key] = source;
    }
    return src;
  });
}

/** Column order for the ADMET table. Hybrid leads with ParetoADMET oral keys. */
export function propertyKeysForDisplay(
  backend: AdmetBackendId,
  rows: Array<Record<string, number>>,
  category: string,
  admetKeys: readonly string[],
  meta: Record<string, { category: string } | undefined>,
): string[] {
  const present = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if ((ALERT_KEYS as readonly string[]).includes(key)) continue;
      present.add(key);
    }
  }

  let keys: string[];
  if (backend === 'admet-ai') {
    keys = category === 'all'
      ? [...admetKeys]
      : admetKeys.filter((k) => meta[k]?.category === category);
  } else if (backend === 'hybrid') {
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const key of PARETOADMET_ORAL_TASKS) {
      if (!present.has(key)) continue;
      ordered.push(key);
      seen.add(key);
    }
    for (const key of admetKeys) {
      if (!present.has(key) || seen.has(key)) continue;
      ordered.push(key);
      seen.add(key);
    }
    for (const key of present) {
      if (seen.has(key)) continue;
      ordered.push(key);
      seen.add(key);
    }
    keys = category === 'all'
      ? ordered
      : ordered.filter((k) => meta[k]?.category === category);
  } else {
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const key of PARETOADMET_ORAL_TASKS) {
      if (!present.has(key)) continue;
      ordered.push(key);
      seen.add(key);
    }
    for (const row of rows) {
      for (const key of Object.keys(row)) {
        if (seen.has(key) || (ALERT_KEYS as readonly string[]).includes(key)) continue;
        seen.add(key);
        ordered.push(key);
      }
    }
    keys = category === 'all'
      ? ordered
      : ordered.filter((k) => {
          const entry = meta[k];
          return !!entry && entry.category === category;
        });
  }
  return keys;
}

export function categoriesForKeys(
  keys: readonly string[],
  meta: Record<string, { category: string } | undefined>,
): string[] {
  const cats = new Set<string>();
  for (const key of keys) {
    const category = meta[key]?.category;
    if (category && category !== 'physicochemical') cats.add(category);
  }
  return ['absorption', 'distribution', 'metabolism', 'excretion', 'toxicity'].filter((c) => cats.has(c));
}

export const RADAR_ENDPOINT_KEYS = [
  'hERG',
  'AMES',
  'DILI',
  'ClinTox',
  'HIA_Hou',
  'BBB_Martins',
  'Lipophilicity_AstraZeneca',
  'Solubility_AqSolDB',
] as const;

export function presentRadarKeys(pred: Record<string, number | undefined>): string[] {
  return RADAR_ENDPOINT_KEYS.filter((key) => {
    const value = pred[key];
    return typeof value === 'number' && Number.isFinite(value);
  });
}

export function shouldShowRadar(pred: Record<string, number | undefined>): boolean {
  return presentRadarKeys(pred).length >= 3;
}

export const RISK_ENDPOINT_KEYS = ['hERG', 'AMES', 'DILI', 'ClinTox'] as const;
export const RISK_THRESHOLD = 0.5;

export interface RiskReadout {
  evaluatedToxicity: boolean;
  concerns: Array<{ key: string; value: number }>;
  level: 'unevaluated' | 'low' | 'moderate' | 'high';
}

/** Risk is computed only from endpoints that were actually predicted. */
export function summarizeRisk(pred: Record<string, number | undefined>): RiskReadout {
  const evaluated = RISK_ENDPOINT_KEYS.filter((key) => {
    const value = pred[key];
    return typeof value === 'number' && Number.isFinite(value);
  });
  const concerns: Array<{ key: string; value: number }> = [];
  for (const key of evaluated) {
    const value = pred[key] as number;
    if (value > RISK_THRESHOLD) concerns.push({ key, value });
  }
  const hia = pred.HIA_Hou;
  if (typeof hia === 'number' && Number.isFinite(hia) && hia < RISK_THRESHOLD) {
    concerns.push({ key: 'HIA_Hou', value: hia });
  }
  if (evaluated.length === 0) {
    return { evaluatedToxicity: false, concerns, level: 'unevaluated' };
  }
  const level = concerns.length === 0 ? 'low' : concerns.length <= 2 ? 'moderate' : 'high';
  return { evaluatedToxicity: true, concerns, level };
}

export function heatmapEndpointsForSources(
  pred: Record<string, number | undefined>,
  sources: SourceMap | undefined,
  candidates: readonly string[],
): string[] {
  return candidates.filter((key) => {
    if (typeof pred[key] !== 'number') return false;
    if (!sources) return true;
    return sources[key] === 'admet-ai';
  });
}

type CacheSources = Record<string, SourceMap>;

export function readCacheBackend(): AdmetBackendId | null {
  try {
    const raw = localStorage.getItem(ADMET_CACHE_BACKEND_KEY);
    if (!raw) return null;
    return normalizeBackend(raw);
  } catch {
    return null;
  }
}

export function readCacheSources(): CacheSources | null {
  try {
    const raw = localStorage.getItem(ADMET_CACHE_SOURCES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as CacheSources;
  } catch {
    return null;
  }
}

export function readCachePercentiles(): CachePercentiles | null {
  try {
    const raw = localStorage.getItem(ADMET_CACHE_PERCENTILES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as CachePercentiles;
  } catch {
    return null;
  }
}

export function writePredictionCache(
  backend: AdmetBackendId,
  sourcesBySmiles: CacheSources,
  percentilesBySmiles?: CachePercentiles,
): void {
  try {
    localStorage.setItem(ADMET_CACHE_BACKEND_KEY, backend);
    localStorage.setItem(ADMET_CACHE_SOURCES_KEY, JSON.stringify(sourcesBySmiles));
    if (percentilesBySmiles) {
      localStorage.setItem(ADMET_CACHE_PERCENTILES_KEY, JSON.stringify(percentilesBySmiles));
    } else {
      localStorage.removeItem(ADMET_CACHE_PERCENTILES_KEY);
    }
  } catch { /* storage unavailable */ }
}

export function clearPredictionCache(): void {
  try {
    localStorage.removeItem(ADMET_CACHE_BACKEND_KEY);
    localStorage.removeItem(ADMET_CACHE_SOURCES_KEY);
    localStorage.removeItem(ADMET_CACHE_PERCENTILES_KEY);
  } catch { /* storage unavailable */ }
}

export function cacheMatchesBackend(backend: AdmetBackendId): boolean {
  return readCacheBackend() === backend;
}

const RESTORABLE_KEYS = new Set<string>([
  ...PRIMARY_ADMET_KEYS,
  ...ALERT_KEYS,
]);

/**
 * Restore cached customProps only when they were written by the same backend.
 * A backend switch followed by reload must not replay the previous model's scores.
 */
export function restoreCachedPredictions(
  molecules: Array<{ smiles: string; customProps: Record<string, number> }>,
  backend: AdmetBackendId,
): {
  predictions: Map<string, Record<string, number>>;
  sources: Map<string, SourceMap>;
  percentiles: Map<string, PercentileMap>;
} | null {
  if (!cacheMatchesBackend(backend)) return null;
  const storedSources = readCacheSources();
  const storedPercentiles = readCachePercentiles();
  const predictions = new Map<string, Record<string, number>>();
  const sources = new Map<string, SourceMap>();
  const percentiles = new Map<string, PercentileMap>();

  for (const mol of molecules) {
    const vals: Record<string, number> = {};
    const src: SourceMap = {};
    const molSources = storedSources?.[mol.smiles];
    let hasAny = false;
    const keys = molSources ? Object.keys(molSources) : Object.keys(mol.customProps);
    for (const key of keys) {
      if (!RESTORABLE_KEYS.has(key) && !(molSources && key in molSources)) continue;
      const value = mol.customProps[key];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      if (backend === 'paretoadmet' && !molSources && !PARETOADMET_ORAL_SET.has(key) && !(ALERT_KEYS as readonly string[]).includes(key)) {
        continue;
      }
      vals[key] = value;
      if (molSources?.[key]) src[key] = molSources[key];
      else if (backend === 'paretoadmet') src[key] = 'paretoadmet';
      else if (backend === 'admet-ai') src[key] = 'admet-ai';
      else src[key] = PARETOADMET_ORAL_SET.has(key) ? 'paretoadmet' : 'admet-ai';
      if (!(ALERT_KEYS as readonly string[]).includes(key)) hasAny = true;
    }
    if (hasAny) {
      predictions.set(mol.smiles, vals);
      sources.set(mol.smiles, src);
      const molPct = storedPercentiles?.[mol.smiles];
      if (molPct && Object.keys(molPct).length > 0) {
        percentiles.set(mol.smiles, molPct);
      }
    }
  }

  return predictions.size > 0 ? { predictions, sources, percentiles } : null;
}
