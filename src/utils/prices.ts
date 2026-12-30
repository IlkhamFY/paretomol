// Real live USD pricing client:
// 1) Built-in Cloudflare Worker (`workers/price-api`) used when the visitor has
//    configured neither a custom proxy URL nor a MolPort API key.
// 2) Self-hosted FastAPI Space proxy (`spaces/price-api/`) supporting Mcule, MolPort, ChemSpace.
// 3) Direct browser BYOK MolPort API (`api.molport.com` responds with `Access-Control-Allow-Origin: *`).

import type { MolPriceQuote } from './types';
import { sanitizeHttpUrl } from './security';
import { isStrictOfflineMode } from './privacy';

const PRICE_URL_KEY = 'price_proxy_url';
const MOLPORT_KEY = 'molport_api_key';
const MOLPORT_API = 'https://api.molport.com/api';

export const DEFAULT_PRICE_API_URL = 'https://paretomol-price-api.ilkhamfy.workers.dev';
export const LIVE_PRICE_BATCH_CAP = 40;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const sessionNotFound = new Set<string>();

export type PriceServiceFailure = 'rate_limited' | 'budget' | 'unavailable';

export class PriceServiceError extends Error {
  readonly kind: PriceServiceFailure;
  constructor(kind: PriceServiceFailure, message: string) {
    super(message);
    this.name = 'PriceServiceError';
    this.kind = kind;
  }
}

export interface LivePriceLookup {
  quotes: Map<string, MolPriceQuote>;
  notFound: string[];
  unavailable: string[];
  queried: number;
  capped: boolean;
  source: 'default' | 'proxy' | 'molport';
  failure?: PriceServiceFailure;
}

export function getPriceUrl(): string | null {
  try {
    const val = localStorage.getItem(PRICE_URL_KEY)?.trim();
    return val ? val : null;
  } catch {
    return null;
  }
}

export function setPriceUrl(url: string): void {
  try {
    const cleaned = url.trim();
    if (!cleaned) {
      localStorage.removeItem(PRICE_URL_KEY);
      return;
    }
    const safe = sanitizeHttpUrl(cleaned);
    if (!safe) return;
    localStorage.setItem(PRICE_URL_KEY, safe);
  } catch {
    /* storage unavailable */
  }
}

export function getMolportKey(): string | null {
  try {
    const val = localStorage.getItem(MOLPORT_KEY)?.trim();
    return val ? val : null;
  } catch {
    return null;
  }
}

export function setMolportKey(key: string): void {
  try {
    const cleaned = key.trim();
    if (!cleaned) {
      localStorage.removeItem(MOLPORT_KEY);
      return;
    }
    localStorage.setItem(MOLPORT_KEY, cleaned);
  } catch {
    /* storage unavailable */
  }
}

/** True when the visitor saved a custom proxy URL or their own MolPort key. */
export function hasUserPriceConfig(): boolean {
  return Boolean(getPriceUrl() || getMolportKey());
}

/** Live USD quotes are available from user config or the built-in Worker. */
export function hasLivePriceConfig(): boolean {
  return true;
}

export function usesDefaultPriceApi(): boolean {
  return !hasUserPriceConfig();
}

export function resetPriceSessionCache(): void {
  sessionNotFound.clear();
}

export function isSessionNotFound(smiles: string): boolean {
  return sessionNotFound.has(smiles);
}

interface RawPriceRow {
  smiles?: string;
  best_price_usd?: number | null;
  best_pack_qty?: number | null;
  best_pack_unit?: string | null;
  usd_per_g?: number | null;
  usd_per_mg?: number | null;
  supplier?: string | null;
  source?: string | null;
  buy_url?: string | null;
  quotes_count?: number | null;
  status?: string | null;
  virtual?: boolean | null;
  meets_target?: boolean | null;
}

interface PriceResponse {
  results?: RawPriceRow[];
  unavailable?: number;
  degraded?: boolean;
}

interface HealthResponse {
  budget_available?: boolean;
}

function positiveOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function normalizePriceRow(row: RawPriceRow): MolPriceQuote | null {
  const bestPriceUsd = positiveOrNull(row.best_price_usd);
  const usdPerG = positiveOrNull(row.usd_per_g);
  const rawPerMg = positiveOrNull(row.usd_per_mg);
  const usdPerMg = rawPerMg ?? (usdPerG !== null ? Math.round((usdPerG / 1000) * 10000) / 10000 : null);
  if (bestPriceUsd === null && usdPerG === null && usdPerMg === null) return null;
  return {
    bestPriceUsd,
    bestPackQty: positiveOrNull(row.best_pack_qty),
    bestPackUnit: typeof row.best_pack_unit === 'string' && row.best_pack_unit.trim() ? row.best_pack_unit.trim() : null,
    usdPerG: usdPerG ?? (usdPerMg !== null ? Math.round(usdPerMg * 1000 * 100) / 100 : null),
    usdPerMg,
    supplier: typeof row.supplier === 'string' && row.supplier.trim() ? row.supplier.trim() : null,
    source: typeof row.source === 'string' && row.source.trim() ? row.source.trim() : null,
    buyUrl: typeof row.buy_url === 'string' && row.buy_url.startsWith('https://') ? row.buy_url : null,
    quotesCount: typeof row.quotes_count === 'number' && Number.isFinite(row.quotes_count) && row.quotes_count > 0
      ? Math.round(row.quotes_count)
      : 1,
    virtual: row.virtual === true,
    meetsTarget: row.meets_target === true ? true : row.meets_target === false ? false : undefined,
  };
}

function failureMessage(kind: PriceServiceFailure): string {
  if (kind === 'rate_limited') return 'MolPort price lookups are rate limited. Try again later.';
  if (kind === 'budget') return 'The shared MolPort price budget is used up. Try again later.';
  return 'MolPort prices are unavailable right now.';
}

async function readBudgetAvailable(base: string): Promise<boolean | null> {
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const data = (await res.json()) as HealthResponse;
    return typeof data.budget_available === 'boolean' ? data.budget_available : null;
  } catch {
    return null;
  }
}

/** Fetch best real USD quotes per molecule from a deployed `spaces/price-api` proxy. */
export async function fetchPrices(
  smilesList: string[],
  url: string,
  targetMg = 10,
): Promise<Map<string, MolPriceQuote>> {
  const out = new Map<string, MolPriceQuote>();
  const base = url.replace(/\/$/, '');
  for (let i = 0; i < smilesList.length; i += 40) {
    const chunk = smilesList.slice(i, i + 40);
    const res = await fetch(`${base}/price`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ smiles: chunk, target_mg: targetMg }),
      signal: AbortSignal.timeout(120000),
    });
    if (!res.ok) throw new Error(`Price proxy HTTP ${res.status}`);
    const data = (await res.json()) as PriceResponse;
    for (const row of data.results ?? []) {
      if (!row.smiles) continue;
      const quote = normalizePriceRow(row);
      if (quote) out.set(row.smiles, quote);
    }
  }
  return out;
}

async function fetchDefaultWorkerPrices(
  smilesList: string[],
  targetMg = 10,
): Promise<LivePriceLookup> {
  const quotes = new Map<string, MolPriceQuote>();
  const notFound: string[] = [];
  const unavailable: string[] = [];
  const pending = smilesList.filter((smi) => {
    if (sessionNotFound.has(smi)) {
      notFound.push(smi);
      return false;
    }
    return true;
  });
  const capped = pending.length > LIVE_PRICE_BATCH_CAP;
  const chunk = pending.slice(0, LIVE_PRICE_BATCH_CAP);
  if (chunk.length === 0) {
    return { quotes, notFound, unavailable, queried: 0, capped: false, source: 'default' };
  }

  const base = DEFAULT_PRICE_API_URL;
  let res: Response;
  try {
    res = await fetch(`${base}/price`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ smiles: chunk, target_mg: targetMg }),
      signal: AbortSignal.timeout(120000),
    });
  } catch {
    throw new PriceServiceError('unavailable', failureMessage('unavailable'));
  }

  if (res.status === 429) throw new PriceServiceError('rate_limited', failureMessage('rate_limited'));
  if (res.status === 503 || res.status === 502 || !res.ok) {
    throw new PriceServiceError('unavailable', failureMessage('unavailable'));
  }

  const data = (await res.json()) as PriceResponse;
  for (const row of data.results ?? []) {
    if (!row.smiles) continue;
    if (row.status === 'not_found') {
      sessionNotFound.add(row.smiles);
      notFound.push(row.smiles);
      continue;
    }
    if (row.status === 'unavailable') {
      unavailable.push(row.smiles);
      continue;
    }
    const quote = normalizePriceRow(row);
    if (quote) quotes.set(row.smiles, quote);
    else {
      sessionNotFound.add(row.smiles);
      notFound.push(row.smiles);
    }
  }

  let failure: PriceServiceFailure | undefined;
  if (unavailable.length > 0 || (typeof data.unavailable === 'number' && data.unavailable > 0)) {
    const budgetAvailable = await readBudgetAvailable(base);
    failure = budgetAvailable === false ? 'budget' : 'unavailable';
  }

  return {
    quotes,
    notFound,
    unavailable,
    queried: chunk.length,
    capped,
    source: 'default',
    failure,
  };
}

export function priceFailureMessage(kind: PriceServiceFailure): string {
  return failureMessage(kind);
}

function toGrams(qty: number, unit: string): number | null {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const u = unit.trim().toLowerCase();
  if (u === 'ug' || u === 'µg' || u === 'μg' || u === 'mcg') return qty / 1_000_000;
  if (u === 'mg') return qty / 1000;
  if (u === 'g' || u === 'gr' || u === 'gm') return qty;
  if (u === 'kg') return qty * 1000;
  return null;
}

function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v === 'string') {
    const parsed = Number.parseFloat(v.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function dictList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v));
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function packGrams(qty: number, unit: string, molecularWeight: number | null): number | null {
  let grams = toGrams(qty, unit);
  const u = unit.trim().toLowerCase();
  if (grams === null && molecularWeight !== null) {
    if (u === 'umol' || u === 'µmol' || u === 'μmol') grams = qty * 1e-6 * molecularWeight;
    else if (u === 'mmol') grams = qty * 1e-3 * molecularWeight;
    else if (u === 'mol') grams = qty * molecularWeight;
  }
  return grams !== null && Number.isFinite(grams) && grams > 0 ? grams : null;
}

interface ParsedPack {
  priceUsd: number;
  qty: number;
  unit: string;
  grams: number;
  supplier: string;
  virtual: boolean;
}

/** Pure parser for MolPort `/api/molecule/load` v3.0 responses. */
export function parseMolportMolecule(data: unknown, targetMg = 10): MolPriceQuote | null {
  if (typeof data !== 'object' || data === null) return null;
  const root = data as Record<string, unknown>;
  const result = root.Result as Record<string, unknown> | undefined;
  if (result && typeof result === 'object' && result.Status !== 1) return null;
  const payload = root.Data as Record<string, unknown> | undefined;
  const mol = payload && typeof payload === 'object' ? (payload.Molecule as Record<string, unknown> | undefined) : undefined;
  if (!mol || typeof mol !== 'object') return null;

  const molportId = text(mol['Molport Id']) ?? text(mol['MolPort Id']) ?? text(mol.MolportId);
  const molecularWeight = toNumber(mol['Molecular Weight']);
  const packs: ParsedPack[] = [];
  const catalogues = mol.Catalogues;
  if (catalogues && typeof catalogues === 'object') {
    const cat = catalogues as Record<string, unknown>;
    for (const groupName of ['Screening Block Suppliers', 'Building Block Suppliers', 'Virtual Suppliers']) {
      for (const supplier of dictList(cat[groupName])) {
        const supplierName = text(supplier['Supplier Name']) ?? text(supplier.SupplierName) ?? 'MolPort supplier';
        const minimum = toNumber(supplier['Minimum Order']) ?? 0;
        for (const listing of dictList(supplier.Catalogues)) {
          const stockValue = listing.Stock;
          const stockUnit = text(listing['Stock Measure']);
          const stock = typeof stockValue === 'number' ? stockValue
            : typeof stockValue === 'string' && stockValue.trim() !== '' ? Number(stockValue) : null;
          for (const pack of dictList(listing['Available Packings'])) {
            const currency = text(pack.Currency)?.toUpperCase();
            const unit = text(pack.Measure);
            if (currency !== 'USD' || !unit) continue;
            const priceUsd = toNumber(pack.Price);
            const qty = toNumber(pack.Amount ?? pack.Quantity);
            if (priceUsd === null || qty === null) continue;
            if (priceUsd < minimum) continue;
            const grams = packGrams(qty, unit, molecularWeight);
            if (grams === null) continue;

            let inStock = groupName !== 'Virtual Suppliers';
            if (stock !== null && Number.isFinite(stock)) {
              if (stock <= 0) inStock = false;
              else if (stockUnit) {
                const stockGrams = packGrams(stock, stockUnit, molecularWeight);
                if (stockGrams !== null && stockGrams + 1e-12 < grams) inStock = false;
              }
            }
            packs.push({ priceUsd, qty, unit, grams, supplier: supplierName, virtual: !inStock });
          }
        }
      }
    }
  }

  if (packs.length === 0) return null;
  const targetG = targetMg / 1000;
  const physical = packs.filter((p) => !p.virtual);
  const other = packs.filter((p) => p.virtual);
  const pool = [
    physical.filter((p) => p.grams >= targetG),
    other.filter((p) => p.grams >= targetG),
    physical,
    other,
  ].find((group) => group.length > 0)!;
  let best = pool[0];
  for (const pack of pool) {
    if (pack.priceUsd < best.priceUsd || (pack.priceUsd === best.priceUsd && pack.grams > best.grams)) best = pack;
  }
  const usdPerG = best.priceUsd / best.grams;
  const usdPerMg = best.priceUsd / (best.grams * 1000);

  return {
    bestPriceUsd: Math.round(best.priceUsd * 100) / 100 || best.priceUsd,
    bestPackQty: best.qty,
    bestPackUnit: best.unit,
    usdPerG,
    usdPerMg,
    supplier: best.supplier,
    source: 'MolPort',
    buyUrl: molportId
      ? `https://www.molport.com/shop/compound/${encodeURIComponent(molportId)}`
      : 'https://www.molport.com/shop/find-chemicals',
    quotesCount: packs.length,
    virtual: best.virtual,
    meetsTarget: best.grams >= targetG,
  };
}

interface MolportSearchPayload {
  Result?: { Status?: number; Message?: string };
  Data?: { Molecules?: { Id?: number | string; 'Similarity Index'?: number }[] };
}

function pickPerfectHit(payload: unknown): { id: string } | null | 'error' {
  if (typeof payload !== 'object' || payload === null) return 'error';
  const root = payload as MolportSearchPayload;
  const result = root.Result;
  const molecules = Array.isArray(root.Data?.Molecules) ? root.Data.Molecules : [];
  if (!result || typeof result !== 'object') return 'error';
  const status = result.Status;
  if (status !== 1) {
    if (status === 2 && molecules.length === 0) {
      const msg = typeof result.Message === 'string' ? result.Message.trim().toLowerCase() : '';
      if (/^(size:\s*0|(no|nothing).*|(molecule|molecules|compound|compounds) not found.*)$/.test(msg)
          && !/key|auth|denied|limit|exceed|quota|invalid|recognized/.test(msg)) return null;
    }
    return 'error';
  }
  for (const m of molecules) {
    const sim = m['Similarity Index'];
    if (typeof sim === 'number' && sim < 0.999) continue;
    const id = m.Id;
    if (typeof id === 'number' && Number.isFinite(id)) return { id: String(id) };
    if (typeof id === 'string' && /^\d+$/.test(id)) return { id };
  }
  return null;
}

async function fetchSingleMolportPrice(smiles: string, apiKey: string, targetMg = 10): Promise<MolPriceQuote | null> {
  const searchRes = await fetch(`${MOLPORT_API}/chemical-search/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 'API Key': apiKey, Structure: smiles, 'Search Type': 5, 'Maximum Result Count': 10 }),
    signal: AbortSignal.timeout(20000),
  });
  if (!searchRes.ok) throw new Error(`MolPort search HTTP ${searchRes.status}`);
  const searchData = await searchRes.json();
  const hit = pickPerfectHit(searchData);
  if (hit === 'error') {
    const message = (searchData as MolportSearchPayload).Result?.Message;
    throw new Error(message ?? 'MolPort search failed');
  }
  if (hit === null) return null;

  const loadRes = await fetch(
    `${MOLPORT_API}/molecule/load?molecule=${encodeURIComponent(hit.id)}&apikey=${encodeURIComponent(apiKey)}`,
    { signal: AbortSignal.timeout(20000) },
  );
  if (!loadRes.ok) return null;
  return parseMolportMolecule(await loadRes.json(), targetMg);
}

/** Browser-direct MolPort pricing (CORS `*`) using a user-supplied API key. */
export async function fetchMolportPrices(
  smilesList: string[],
  apiKey: string,
  concurrency = 3,
  targetMg = 10,
): Promise<Map<string, MolPriceQuote>> {
  const out = new Map<string, MolPriceQuote>();
  for (let i = 0; i < smilesList.length; i += concurrency) {
    const chunk = smilesList.slice(i, i + concurrency);
    const entries = await Promise.all(
      chunk.map(async (smi) => [smi, await fetchSingleMolportPrice(smi, apiKey, targetMg)] as const),
    );
    for (const [smi, quote] of entries) {
      if (quote) out.set(smi, quote);
    }
    if (i + concurrency < smilesList.length) await sleep(200);
  }
  return out;
}

function lookupFromMap(
  smilesList: string[],
  quotes: Map<string, MolPriceQuote>,
  source: LivePriceLookup['source'],
): LivePriceLookup {
  const notFound = smilesList.filter((smi) => !quotes.has(smi));
  return {
    quotes,
    notFound,
    unavailable: [],
    queried: smilesList.length,
    capped: false,
    source,
  };
}

/** Resolve live USD prices from a custom proxy, a BYOK MolPort key, or the built-in Worker. */
export async function fetchLiveUsdPrices(smilesList: string[]): Promise<LivePriceLookup> {
  if (smilesList.length === 0) {
    return { quotes: new Map(), notFound: [], unavailable: [], queried: 0, capped: false, source: usesDefaultPriceApi() ? 'default' : getPriceUrl() ? 'proxy' : 'molport' };
  }
  if (isStrictOfflineMode()) {
    throw new PriceServiceError('unavailable', 'Strict offline mode blocks MolPort price lookups.');
  }
  const proxyUrl = getPriceUrl();
  if (proxyUrl) return lookupFromMap(smilesList, await fetchPrices(smilesList, proxyUrl), 'proxy');
  const molportKey = getMolportKey();
  if (molportKey) return lookupFromMap(smilesList, await fetchMolportPrices(smilesList, molportKey), 'molport');
  return fetchDefaultWorkerPrices(smilesList);
}

export function livePriceFailureMessage(error: unknown): string | null {
  return error instanceof PriceServiceError ? error.message : null;
}
