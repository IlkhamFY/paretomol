// MolPort legacy API client and pack selection.
// Only two fixed endpoints are used: chemical search and molecule load. No order endpoints.

export interface Pack {
  price: number;
  qty: number;
  unit: string;
  supplier: string;
  grams?: number;
  virtual?: boolean;
}

export interface MoleculeRecord {
  molportId: string | null;
  packs: Pack[];
}

export type LookupOutcome =
  | { kind: "found"; record: MoleculeRecord }
  | { kind: "not_found" }
  | { kind: "failed" };

export interface PriceRow {
  smiles: string;
  best_price_usd: number | null;
  best_pack_qty: number | null;
  best_pack_unit: string | null;
  usd_per_g: number | null;
  usd_per_mg: number | null;
  supplier: string | null;
  source: string | null;
  buy_url: string | null;
  quotes_count: number;
  molport_id: string | null;
  status: "priced" | "not_found" | "unavailable";
  cached: boolean;
  virtual?: boolean;
  meets_target?: boolean;
}

export const SEARCH_URL = "https://api.molport.com/api/chemical-search/search";
export const LOAD_URL = "https://api.molport.com/api/molecule/load";
const UPSTREAM_TIMEOUT_MS = 20_000;
const MAX_UPSTREAM_BYTES = 4_000_000;

const UNIT_TO_GRAMS: Record<string, number> = {
  ug: 1e-6,
  "\u00b5g": 1e-6,
  "\u03bcg": 1e-6,
  mcg: 1e-6,
  mg: 1e-3,
  g: 1,
  gr: 1,
  gm: 1,
  kg: 1e3,
};

export function toGrams(qty: number, unit: string): number | null {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const factor = UNIT_TO_GRAMS[unit.trim().toLowerCase()];
  return factor === undefined ? null : qty * factor;
}

function positiveNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === "string") {
    const n = Number.parseFloat(value.trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

function dictList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v));
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Pick the perfect-search hit. Search Type 5 is MolPort perfect search; require similarity 1 when reported. */
export function pickPerfectHit(payload: unknown): { id: string } | null | "error" {
  if (typeof payload !== "object" || payload === null) return "error";
  const root = payload as Record<string, unknown>;
  const result = root.Result as Record<string, unknown> | undefined;
  const data = root.Data as Record<string, unknown> | undefined;
  if (!result || typeof result !== "object") return "error";
  const status = result.Status;
  const molecules = data && typeof data === "object" ? dictList(data.Molecules) : [];
  if (status !== 1) {
    // A normal empty search returns Status 1. Only explicitly empty messages count as not found here.
    if (status === 2 && molecules.length === 0) {
      const msg = typeof result.Message === "string" ? result.Message.trim().toLowerCase() : "";
      if (/^(size:\s*0|(no|nothing).*|(molecule|molecules|compound|compounds) not found.*)$/.test(msg)
          && !/key|auth|denied|limit|exceed|quota|invalid|recognized/.test(msg)) return null;
    }
    return "error";
  }
  for (const m of molecules) {
    const sim = m["Similarity Index"];
    if (typeof sim === "number" && sim < 0.999) continue;
    const id = m.Id;
    if (typeof id === "number" && Number.isFinite(id)) return { id: String(id) };
    if (typeof id === "string" && /^\d+$/.test(id)) return { id };
  }
  return null;
}

export function parseMoleculeLoad(payload: unknown): MoleculeRecord | "error" {
  if (typeof payload !== "object" || payload === null) return "error";
  const root = payload as Record<string, unknown>;
  const result = root.Result as Record<string, unknown> | undefined;
  if (result && typeof result === "object" && result.Status !== 1) return "error";
  const data = root.Data as Record<string, unknown> | undefined;
  const mol = data && typeof data === "object" ? (data.Molecule as Record<string, unknown> | undefined) : undefined;
  if (!mol || typeof mol !== "object") return "error";
  const molportId = text(mol["Molport Id"]) ?? text(mol["MolPort Id"]) ?? text(mol.MolportId);
  const packs: Pack[] = [];
  const molecularWeight = positiveNumber(mol["Molecular Weight"]);
  const catalogues = mol.Catalogues;
  if (catalogues && typeof catalogues === "object") {
    const cat = catalogues as Record<string, unknown>;
    for (const groupName of ["Screening Block Suppliers", "Building Block Suppliers", "Virtual Suppliers"]) {
      for (const supplier of dictList(cat[groupName])) {
        const supplierName = text(supplier["Supplier Name"]) ?? text(supplier.SupplierName) ?? "MolPort supplier";
        const minimum = positiveNumber(supplier["Minimum Order"]) ?? 0;
        for (const listing of dictList(supplier.Catalogues)) {
          const stockValue = listing.Stock;
          const stockUnit = text(listing["Stock Measure"]);
          const stock = typeof stockValue === "number" ? stockValue
            : typeof stockValue === "string" && stockValue.trim() !== "" ? Number(stockValue) : null;
          for (const pack of dictList(listing["Available Packings"])) {
            // Require the pack itself to state a USD currency and a unit.
            const currency = text(pack.Currency)?.toUpperCase();
            const unit = text(pack.Measure);
            if (currency !== "USD" || !unit) continue;
            const price = positiveNumber(pack.Price);
            const qty = positiveNumber(pack.Amount ?? pack.Quantity);
            if (price === null || qty === null) continue;
            // A pack below the supplier minimum cannot be bought alone.
            if (price < minimum) continue;

            let grams = toGrams(qty, unit);
            const u = unit.toLowerCase();
            if (grams === null && molecularWeight !== null) {
              if (["umol", "µmol", "μmol"].includes(u)) grams = qty * 1e-6 * molecularWeight;
              else if (u === "mmol") grams = qty * 1e-3 * molecularWeight;
              else if (u === "mol") grams = qty * molecularWeight;
            }
            if (grams === null || !Number.isFinite(grams) || grams <= 0) continue;

            let inStock = groupName !== "Virtual Suppliers";
            if (stock !== null && Number.isFinite(stock)) {
              if (stock <= 0) inStock = false;
              else if (stockUnit) {
                let stockGrams = toGrams(stock, stockUnit);
                const su = stockUnit.toLowerCase();
                if (stockGrams === null && molecularWeight !== null) {
                  if (["umol", "µmol", "μmol"].includes(su)) stockGrams = stock * 1e-6 * molecularWeight;
                  else if (su === "mmol") stockGrams = stock * 1e-3 * molecularWeight;
                  else if (su === "mol") stockGrams = stock * molecularWeight;
                }
                if (stockGrams !== null && stockGrams + 1e-12 < grams) inStock = false;
              }
            }
            packs.push({ price, qty, unit, supplier: supplierName, grams, virtual: !inStock });
          }
        }
      }
    }
  }
  return { molportId, packs };
}

export function emptyRow(smiles: string, status: "not_found" | "unavailable"): PriceRow {
  return {
    smiles,
    best_price_usd: null,
    best_pack_qty: null,
    best_pack_unit: null,
    usd_per_g: null,
    usd_per_mg: null,
    supplier: null,
    source: null,
    buy_url: null,
    quotes_count: 0,
    molport_id: null,
    status,
    cached: false,
  };
}

/** Prefer physical stock, then packs meeting target_mg, then lowest price and the larger pack on ties. */
export function selectQuote(smiles: string, record: MoleculeRecord, targetMg: number, cached: boolean): PriceRow {
  const sized = record.packs
    .map((p) => ({ p, g: p.grams ?? toGrams(p.qty, p.unit) }))
    .filter((x): x is { p: Pack; g: number } => x.p.price > 0 && x.p.qty > 0 && x.g !== null && x.g > 0);
  if (sized.length === 0) {
    const row = emptyRow(smiles, "not_found");
    row.molport_id = record.molportId;
    row.cached = cached;
    return row;
  }
  const targetG = targetMg / 1000;
  const physical = sized.filter((x) => !x.p.virtual);
  const other = sized.filter((x) => x.p.virtual);
  const candidates = [
    physical.filter((x) => x.g >= targetG),
    other.filter((x) => x.g >= targetG),
    physical,
    other,
  ];
  const pool = candidates.find((c) => c.length > 0)!;
  let best = pool[0];
  for (const x of pool) {
    if (x.p.price < best.p.price || (x.p.price === best.p.price && x.g > best.g)) best = x;
  }
  const meetsTarget = best.g >= targetG;
  return {
    smiles,
    best_price_usd: round(best.p.price, 2) || best.p.price,
    best_pack_qty: best.p.qty,
    best_pack_unit: best.p.unit,
    usd_per_g: best.p.price / best.g,
    usd_per_mg: best.p.price / (best.g * 1000),
    supplier: best.p.supplier,
    source: "MolPort",
    buy_url: record.molportId
      ? "https://www.molport.com/shop/compound/" + encodeURIComponent(record.molportId)
      : "https://www.molport.com/shop/find-chemicals",
    quotes_count: sized.length,
    molport_id: record.molportId,
    status: "priced",
    cached,
    virtual: Boolean(best.p.virtual),
    meets_target: meetsTarget,
  };
}

async function readJsonLimited(res: Response): Promise<unknown> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > MAX_UPSTREAM_BYTES) throw new Error("too large");
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_UPSTREAM_BYTES) throw new Error("too large");
  return JSON.parse(new TextDecoder().decode(buf));
}

export type ReserveFn = (calls: number) => Promise<boolean>;

/**
 * Look up one molecule. Calls `reserve` before each upstream request; it returns false when the
 * global budget is exhausted. Failures are reported as "failed" and must not be cached.
 */
function isConcurrencyLimit(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null) return false;
  const result = (payload as Record<string, unknown>).Result as Record<string, unknown> | undefined;
  return !!result && result.Status === 2 && typeof result.Message === "string"
    && /active chemical search queries/i.test(result.Message);
}

export async function lookupMolecule(smiles: string, apiKey: string, reserve: ReserveFn): Promise<LookupOutcome> {
  try {
    let searchData: unknown;
    for (let attempt = 0; ; attempt++) {
      if (!(await reserve(1))) return { kind: "failed" };
      const search = await fetch(SEARCH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ "API Key": apiKey, Structure: smiles, "Search Type": 5, "Maximum Result Count": 10 }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        redirect: "manual",
      });
      if (!search.ok) return { kind: "failed" };
      searchData = await readJsonLimited(search);
      if (attempt === 0 && isConcurrencyLimit(searchData)) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      break;
    }
    const hit = pickPerfectHit(searchData);
    if (hit === "error") return { kind: "failed" };
    if (hit === null) return { kind: "not_found" };

    if (!(await reserve(1))) return { kind: "failed" };
    const url = LOAD_URL + "?molecule=" + encodeURIComponent(hit.id) + "&apikey=" + encodeURIComponent(apiKey);
    const load = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      redirect: "manual",
    });
    if (!load.ok) return { kind: "failed" };
    const record = parseMoleculeLoad(await readJsonLimited(load));
    if (record === "error") return { kind: "failed" };
    return { kind: "found", record };
  } catch {
    return { kind: "failed" };
  }
}
