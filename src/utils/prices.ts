// Real live USD pricing client:
// 1) Self-hosted FastAPI Space proxy (`spaces/price-api/`) supporting Mcule, MolPort, ChemSpace.
// 2) Direct browser BYOK MolPort API (`api.molport.com` responds with `Access-Control-Allow-Origin: *`).

import type { MolPriceQuote } from './types';
import { sanitizeHttpUrl } from './security';

const PRICE_URL_KEY = 'price_proxy_url';
const MOLPORT_KEY = 'molport_api_key';
const MOLPORT_API = 'https://api.molport.com/api';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

export function hasLivePriceConfig(): boolean {
  return Boolean(getPriceUrl() || getMolportKey());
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
}

interface PriceResponse {
  results?: RawPriceRow[];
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
  };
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

function toGrams(qty: number, unit: string): number | null {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const u = unit.trim().toLowerCase();
  if (u === 'mg') return qty / 1000;
  if (u === 'g' || u === 'gr' || u === 'gm') return qty;
  if (u === 'kg') return qty * 1000;
  if (u === 'ug' || u === 'µg' || u === 'mcg') return qty / 1_000_000;
  return null;
}

interface MolportPriceEntry {
  Price?: number | string;
  Measure?: string;
  Quantity?: number | string;
  Amount?: number | string;
  Currency?: string;
}

interface MolportCatalogue {
  'Supplier Name'?: string;
  SupplierName?: string;
  Catalogues?: { Catalogue?: { 'Supplier Name'?: string; Prices?: MolportPriceEntry[] }[] };
  Prices?: MolportPriceEntry[];
  'Catalog Name'?: string;
}

interface MolportMoleculePayload {
  Data?: {
    Molecule?: {
      Id?: number;
      'MolPort Id'?: string;
      MolportId?: string;
      'Catalogues'?: {
        'Screening Compounds'?: MolportCatalogue[];
        'Building Blocks'?: MolportCatalogue[];
      };
    };
  };
}

function toNumber(v: number | string | undefined): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const parsed = Number.parseFloat(v);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Pure parser for MolPort `/api/molecule/load` responses. Picks the best pack >= targetMg (or smallest pack). */
export function parseMolportMolecule(data: unknown, targetMg = 10): MolPriceQuote | null {
  const mol = (data as MolportMoleculePayload | null)?.Data?.Molecule;
  if (!mol) return null;
  const molportId = mol['MolPort Id'] ?? mol.MolportId ?? null;
  const buyUrl = molportId ? `https://www.molport.com/shop/molecule-link/${encodeURIComponent(molportId)}` : null;

  const groups = [
    ...(mol.Catalogues?.['Screening Compounds'] ?? []),
    ...(mol.Catalogues?.['Building Blocks'] ?? []),
  ];

  interface ParsedPack {
    priceUsd: number;
    qty: number;
    unit: string;
    grams: number | null;
    usdPerG: number | null;
    supplier: string | null;
  }

  const packs: ParsedPack[] = [];
  for (const g of groups) {
    const supplier = g['Supplier Name'] ?? g.SupplierName ?? g['Catalog Name'] ?? null;
    const nested = g.Catalogues?.Catalogue ?? [];
    const priceLists: { supplier: string | null; prices: MolportPriceEntry[] }[] = [
      { supplier, prices: g.Prices ?? [] },
      ...nested.map((c) => ({ supplier: c['Supplier Name'] ?? supplier, prices: c.Prices ?? [] })),
    ];
    for (const pl of priceLists) {
      for (const p of pl.prices) {
        const currency = (p.Currency ?? 'USD').trim().toUpperCase();
        if (currency !== 'USD' && currency !== '$') continue;
        const priceUsd = toNumber(p.Price);
        const qty = toNumber(p.Quantity ?? p.Amount);
        const unit = (p.Measure ?? 'mg').trim();
        if (priceUsd === null || priceUsd <= 0 || qty === null || qty <= 0) continue;
        const grams = toGrams(qty, unit);
        const usdPerG = grams !== null && grams > 0 ? priceUsd / grams : null;
        packs.push({ priceUsd, qty, unit, grams, usdPerG, supplier: pl.supplier });
      }
    }
  }

  if (packs.length === 0) return null;
  const targetG = targetMg / 1000;
  const meetingTarget = packs.filter((p) => p.grams !== null && p.grams >= targetG);
  const chosenPool = meetingTarget.length > 0 ? meetingTarget : packs;
  const bestPack = chosenPool.reduce((best, cur) => (cur.priceUsd < best.priceUsd ? cur : best));
  const unitPacks = packs.filter((p): p is ParsedPack & { usdPerG: number } => p.usdPerG !== null && p.usdPerG > 0);
  const bestPerG = unitPacks.length > 0
    ? unitPacks.reduce((min, p) => (p.usdPerG < min ? p.usdPerG : min), Infinity)
    : null;
  const roundedPerG = bestPerG !== null && Number.isFinite(bestPerG) ? Math.round(bestPerG * 100) / 100 : null;

  return {
    bestPriceUsd: Math.round(bestPack.priceUsd * 100) / 100,
    bestPackQty: bestPack.qty,
    bestPackUnit: bestPack.unit,
    usdPerG: roundedPerG,
    usdPerMg: roundedPerG !== null ? Math.round((roundedPerG / 1000) * 10000) / 10000 : null,
    supplier: bestPack.supplier,
    source: 'MolPort',
    buyUrl,
    quotesCount: packs.length,
  };
}

interface MolportSearchPayload {
  Result?: { Status?: number; Message?: string };
  Data?: { Molecules?: { Id?: number }[] };
}

async function fetchSingleMolportPrice(smiles: string, apiKey: string): Promise<MolPriceQuote | null> {
  const searchRes = await fetch(`${MOLPORT_API}/chemical-search/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ APIKey: apiKey, Structure: smiles, SearchType: 5 }),
    signal: AbortSignal.timeout(20000),
  });
  if (!searchRes.ok) throw new Error(`MolPort search HTTP ${searchRes.status}`);
  const searchData = (await searchRes.json()) as MolportSearchPayload;
  if (searchData.Result?.Status === 2) {
    throw new Error(searchData.Result.Message ?? 'MolPort API key rejected');
  }
  const molId = searchData.Data?.Molecules?.[0]?.Id;
  if (!molId) return null;

  const loadRes = await fetch(
    `${MOLPORT_API}/molecule/load?molecule=${encodeURIComponent(String(molId))}&apikey=${encodeURIComponent(apiKey)}`,
    { signal: AbortSignal.timeout(20000) },
  );
  if (!loadRes.ok) return null;
  return parseMolportMolecule(await loadRes.json());
}

/** Browser-direct MolPort pricing (CORS `*`) using a user-supplied API key. */
export async function fetchMolportPrices(
  smilesList: string[],
  apiKey: string,
  concurrency = 3,
): Promise<Map<string, MolPriceQuote>> {
  const out = new Map<string, MolPriceQuote>();
  for (let i = 0; i < smilesList.length; i += concurrency) {
    const chunk = smilesList.slice(i, i + concurrency);
    const entries = await Promise.all(
      chunk.map(async (smi) => [smi, await fetchSingleMolportPrice(smi, apiKey)] as const),
    );
    for (const [smi, quote] of entries) {
      if (quote) out.set(smi, quote);
    }
    if (i + concurrency < smilesList.length) await sleep(200);
  }
  return out;
}

/** Resolve live USD prices from configured Space proxy or BYOK MolPort key. */
export async function fetchLiveUsdPrices(smilesList: string[]): Promise<Map<string, MolPriceQuote>> {
  if (smilesList.length === 0) return new Map();
  const proxyUrl = getPriceUrl();
  if (proxyUrl) return fetchPrices(smilesList, proxyUrl);
  const molportKey = getMolportKey();
  if (molportKey) return fetchMolportPrices(smilesList, molportKey);
  return new Map();
}
