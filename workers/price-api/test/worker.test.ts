import { describe, expect, it, vi, afterEach } from "vitest";
import { SELF } from "cloudflare:test";
import { parseMoleculeLoad, pickPerfectHit, selectQuote } from "../src/molport";
import searchAspirin from "./fixtures/molport_search_aspirin.json";
import loadAspirin from "./fixtures/molport_load_aspirin.json";
import searchEmpty from "./fixtures/molport_search_empty.json";

const ORIGIN = "https://paretomol.com";
const ASPIRIN = "CC(=O)Oc1ccccc1C(=O)O";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}
function aspirinUpstream(url: string): Response {
  if (url === "https://api.molport.com/api/chemical-search/search") return jsonResponse(searchAspirin);
  if (url.startsWith("https://api.molport.com/api/molecule/load?")) return jsonResponse(loadAspirin);
  return jsonResponse({ error: "unexpected" }, 500);
}
function mockMolport(handler: (url: string) => Response = aspirinUpstream) {
  const calls: { url: string; body: string | null; redirect?: RequestInit["redirect"] }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, body: typeof init?.body === "string" ? init.body : null, redirect: init?.redirect });
    return handler(url);
  });
  return calls;
}
let client = 1;
function postPrice(body: unknown, origin: string = ORIGIN, ip = "203.0.113." + client++): Promise<Response> {
  return SELF.fetch("https://price.test/price", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip, Origin: origin },
    body: JSON.stringify(body),
  });
}
interface Body {
  results: Record<string, unknown>[];
  upstream_calls: number;
  unavailable: number;
  degraded: boolean;
}
afterEach(() => vi.unstubAllGlobals());

type TestPack = Record<string, unknown>;
type Supplier = { minimum?: number; stock?: number; packs: TestPack[] };
function pk(Amount: number, Measure: string, Price: number): TestPack {
  return { Amount, Measure, Price, Currency: "USD" };
}
function parsed(groups: Record<string, Supplier[]>, mw: number | null = 200) {
  const catalogues: Record<string, unknown> = {};
  for (const [name, suppliers] of Object.entries(groups)) {
    catalogues[name] = suppliers.map((s, i) => ({
      "Supplier Name": name + " " + i,
      "Minimum Order": s.minimum ?? 0,
      Currency: "USD",
      Catalogues: [{ ...(s.stock !== undefined ? { Stock: s.stock, "Stock Measure": "mg" } : {}), "Available Packings": s.packs }],
    }));
  }
  return recordOf({
    Result: { Status: 1 },
    Data: { Molecule: { "Molport Id": "Molport-000-000-001", ...(mw !== null ? { "Molecular Weight": mw } : {}), Catalogues: catalogues } },
  });
}
function recordOf(payload: unknown) {
  const record = parseMoleculeLoad(payload);
  if (record === "error") throw new Error("parse failed");
  return record;
}

describe("MolPort parsing and selection", () => {
  it("accepts only perfect-search hits", () => {
    expect(pickPerfectHit(searchAspirin)).toEqual({ id: "871622" });
    expect(pickPerfectHit(searchEmpty)).toBeNull();
    expect(pickPerfectHit({ Result: { Status: 1 }, Data: { Molecules: [{ Id: 5, "Similarity Index": 0.9 }] } })).toBeNull();
  });
  it("does not treat authentication or quota errors as not found", () => {
    expect(pickPerfectHit({ Result: { Status: 2, Message: "Invalid API key" }, Data: { Molecules: [] } })).toBe("error");
    expect(pickPerfectHit({ Result: { Status: 2, Message: "User is not recognized or allowed request count exceeded!" } })).toBe("error");
    expect(pickPerfectHit({ Result: { Status: 2, Message: "User is not recognized" } })).toBe("error");
  });
  it("chooses the larger pack on equal price and uses that pack for unit prices", () => {
    const record = recordOf(loadAspirin);
    expect(record.packs.length).toBe(4);
    const row = selectQuote(ASPIRIN, record, 10, false);
    expect(row).toMatchObject({
      best_price_usd: 5, best_pack_qty: 100, best_pack_unit: "mg",
      usd_per_g: 50, usd_per_mg: 0.05, supplier: "Fulfilled by Molport",
      source: "MolPort", status: "priced", virtual: false, meets_target: true,
      buy_url: "https://www.molport.com/shop/compound/Molport-000-871-622",
    });
  });
  it("keeps precision for cheap unit prices", () => {
    const row = selectQuote("CCO", parsed({ "Building Block Suppliers": [{ packs: [pk(10, "kg", 2)] }] }), 10, false);
    expect(row.usd_per_g).toBe(0.0002);
    expect(row.usd_per_mg).toBe(0.0000002);
    const uneven = selectQuote("CCO", parsed({ "Building Block Suppliers": [{ packs: [pk(10, "mg", 5), pk(1, "kg", 6)] }] }), 10, false);
    expect(uneven.usd_per_g).toBe(500);
    expect(uneven.usd_per_mg).toBe(0.5);
  });
  it("skips packs below the supplier minimum order", () => {
    const record = parsed({ "Building Block Suppliers": [
      { minimum: 20, packs: [pk(10, "mg", 5), pk(100, "mg", 20)] },
      { packs: [pk(10, "mg", 25)] },
    ] });
    expect(record.packs.map((p) => p.price)).toEqual([20, 25]);
    expect(selectQuote("CCO", record, 10, false).best_price_usd).toBe(20);
  });
  it("prefers physical stock and uses virtual stock only as a fallback", () => {
    const record = parsed({
      "Screening Block Suppliers": [{ stock: 0, packs: [pk(10, "mg", 1)] }],
      "Building Block Suppliers": [{ stock: 100, packs: [pk(10, "mg", 20)] }],
      "Virtual Suppliers": [{ packs: [pk(10, "mg", 2), pk(500, "mg", 30)] }],
    });
    expect(selectQuote("CCO", record, 10, false)).toMatchObject({ best_price_usd: 20, virtual: false });
    expect(selectQuote("CCO", record, 500, false)).toMatchObject({ best_price_usd: 30, virtual: true, meets_target: true });
    expect(selectQuote("CCO", record, 1000, false)).toMatchObject({ best_price_usd: 20, virtual: false, meets_target: false });
  });
  it("converts molar packs with molecular weight", () => {
    const record = parsed({ "Screening Block Suppliers": [{ packs: [pk(100, "μmol", 8), pk(100, "µmol", 8), pk(50, "umol", 9), pk(2, "mmol", 20)] }] });
    expect(record.packs.length).toBe(4);
    expect(record.packs[0].grams).toBeCloseTo(0.02);
    expect(record.packs[3].grams).toBeCloseTo(0.4);
    const row = selectQuote("CCO", record, 10, false);
    expect(row.best_pack_qty).toBe(100);
    expect(row.usd_per_g).toBeCloseTo(400);
    expect(parsed({ "Screening Block Suppliers": [{ packs: [pk(100, "umol", 8)] }] }, null).packs).toEqual([]);
  });
  it("skips packs without an explicit USD currency or a supported unit", () => {
    const record = parsed({ "Building Block Suppliers": [{ packs: [
      { Amount: 10, Measure: "mg", Price: 1 },
      { Amount: 10, Price: 1, Currency: "USD" },
      { Amount: 10, Measure: "mg", Price: 1, Currency: "EUR" },
      pk(10, "ml", 1),
      pk(10, "mg", 4),
    ] }] });
    expect(record.packs.map((p) => p.price)).toEqual([4]);
    expect(selectQuote("CCO", { molportId: null, packs: [] }, 10, false).best_price_usd).toBeNull();
  });
});

describe("HTTP contract", () => {
  it("answers health", async () => {
    const res = await SELF.fetch("https://price.test/health", { headers: { Origin: ORIGIN } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", providers: ["MolPort"] });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
  });
  it("handles allowed and foreign origins", async () => {
    const bad = await postPrice({ smiles: ["CCO"] }, "https://evil.example");
    expect(bad.status).toBe(403);
    expect(bad.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const pre = await SELF.fetch("https://price.test/price", {
      method: "OPTIONS",
      headers: { Origin: "https://www.paretomol.com", "Access-Control-Request-Method": "POST" },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("Access-Control-Allow-Origin")).toBe("https://www.paretomol.com");
  });
  it("rejects oversized batches and invalid targets", async () => {
    expect((await postPrice({ smiles: Array.from({ length: 41 }, () => "C") })).status).toBe(400);
    expect((await postPrice({ smiles: [] })).status).toBe(400);
    expect((await postPrice({ smiles: ["CCO"], target_mg: -1 })).status).toBe(400);
  });
  it("marks only invalid rows unavailable", async () => {
    const calls = mockMolport();
    const inputs = ["CC O", "C".repeat(1000), "", 42, "CCN"];
    const res = await postPrice({ smiles: inputs });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Body;
    expect(body.results.map((r) => r.status)).toEqual(["unavailable", "unavailable", "unavailable", "unavailable", "priced"]);
    expect(body.results.map((r) => r.smiles)).toEqual(["CC O", "C".repeat(1000), "", "", "CCN"]);
    expect(body.unavailable).toBe(4);
    expect(calls.length).toBe(2);
    const onlyBad = await postPrice({ smiles: ["", null] });
    expect(onlyBad.status).toBe(200);
    expect(calls.length).toBe(2);
  });
  it("caches per molecule independently of target amount", async () => {
    const calls = mockMolport();
    const first = (await (await postPrice({ smiles: [ASPIRIN], target_mg: 10 })).json()) as Body;
    expect(first.results[0]).toMatchObject({ smiles: ASPIRIN, best_price_usd: 5, cached: false });
    expect(calls.length).toBe(2);
    expect(JSON.parse(calls[0].body!)).toMatchObject({ "API Key": "test-key-not-real", "Search Type": 5 });
    expect(calls.every((c) => c.redirect === "manual")).toBe(true);
    expect(JSON.stringify(first)).not.toContain("test-key-not-real");
    const second = (await (await postPrice({ smiles: [ASPIRIN], target_mg: 200 })).json()) as Body;
    expect(second.results[0]).toMatchObject({ cached: true, best_price_usd: 28, usd_per_g: 140 });
    expect(second.upstream_calls).toBe(0);
    expect(calls.length).toBe(2);
  });
  it("does not cache or expose upstream failures", async () => {
    const smi = "CCCCO";
    let calls = mockMolport(() => jsonResponse({ error: "private upstream detail" }, 500));
    const first = (await (await postPrice({ smiles: [smi] })).json()) as Body;
    expect(first.results[0]).toMatchObject({ status: "unavailable", best_price_usd: null });
    expect(first.degraded).toBe(true);
    expect(JSON.stringify(first)).not.toContain("private upstream detail");
    calls = mockMolport();
    const second = (await (await postPrice({ smiles: [smi] })).json()) as Body;
    expect(second.results[0].status).toBe("priced");
    expect(calls.length).toBe(2);
  });
  it("retries a concurrency-limit response without caching it as not found", async () => {
    const limited = { Result: { Status: 2, Message: "You have reached more than 3 active chemical search queries." }, Data: { Molecules: [] } };
    expect(pickPerfectHit(limited)).toBe("error");
    expect(pickPerfectHit({ Result: { Status: 2, Message: "Unknown problem" }, Data: { Molecules: [] } })).toBe("error");
    let calls = mockMolport(() => jsonResponse(limited));
    const first = (await (await postPrice({ smiles: ["CCCCN"] })).json()) as Body;
    expect(first.results[0]).toMatchObject({ status: "unavailable", cached: false });
    expect(calls.length).toBe(2);

    let rejected = false;
    calls = mockMolport((url) => {
      if (!rejected) {
        rejected = true;
        return jsonResponse(limited);
      }
      return aspirinUpstream(url);
    });
    const second = (await (await postPrice({ smiles: ["CCCCN"] })).json()) as Body;
    expect(second.results[0]).toMatchObject({ status: "priced", cached: false });
    expect(calls.length).toBe(3);
  });
  it("caches successful not-found results", async () => {
    const calls = mockMolport(() => jsonResponse({ Result: { Status: 1, Message: "Perfect search completed!" }, Data: { Molecules: [] } }));
    const first = (await (await postPrice({ smiles: ["CCCCCCS"] })).json()) as Body;
    expect(first.results[0]).toMatchObject({ status: "not_found", cached: false });
    const second = (await (await postPrice({ smiles: ["CCCCCCS"] })).json()) as Body;
    expect(second.results[0]).toMatchObject({ status: "not_found", cached: true });
    expect(calls.length).toBe(1);
  });
  it("deduplicates identical SMILES", async () => {
    const calls = mockMolport();
    const smi = "CC(=O)Nc1ccc(O)cc1";
    const body = (await (await postPrice({ smiles: [smi, smi, smi] })).json()) as Body;
    expect(body.results.length).toBe(3);
    await Promise.all([
      postPrice({ smiles: ["CCN(C)C"] }),
      postPrice({ smiles: ["CCN(C)C"] }),
    ]);
    expect(calls.length).toBe(4);
  });
  it("rate limits one client", async () => {
    mockMolport();
    let last = 0;
    for (let i = 0; i < 31; i++) {
      last = (await postPrice({ smiles: [ASPIRIN] }, ORIGIN, "198.51.100.9")).status;
    }
    expect(last).toBe(429);
  });
});
