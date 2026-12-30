import { PriceStore, type ResolvedItem } from "./store";
import { emptyRow, selectQuote, type PriceRow } from "./molport";

export { PriceStore };

interface Env {
  PRICE_STORE: DurableObjectNamespace<PriceStore>;
  MOLPORT_API_KEY?: string;
}

const ALLOWED_ORIGINS = new Set(["https://paretomol.com", "https://www.paretomol.com"]);
const MAX_SMILES_PER_REQUEST = 40;
const MAX_SMILES_LENGTH = 500;
const MAX_BODY_BYTES = 131_072;
const STORE_CHUNK = 12;
const DEFAULT_TARGET_MG = 10;
const MAX_TARGET_MG = 1_000_000;

function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = { Vary: "Origin" };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type";
    h["Access-Control-Max-Age"] = "86400";
  }
  return h;
}

function json(body: unknown, status: number, origin: string | null, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...corsHeaders(origin),
      ...extra,
    },
  });
}

function validSmiles(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const s = value.trim();
  if (s.length === 0 || s.length > MAX_SMILES_LENGTH) return false;
  // Printable ASCII only; SMILES never needs whitespace or control characters.
  return /^[\x21-\x7e]+$/.test(s);
}

async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(out);
}

async function clientId(request: Request): Promise<string> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  return [...new Uint8Array(digest).slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin");
    const url = new URL(request.url);

    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return json({ error: "Origin not allowed" }, 403, null);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const store = env.PRICE_STORE.get(env.PRICE_STORE.idFromName("global"));

    if (url.pathname === "/health" && request.method === "GET") {
      try {
        const stats = await store.stats();
        return json(
          {
            status: "ok",
            providers: env.MOLPORT_API_KEY?.trim() ? ["MolPort"] : [],
            ...(stats as Record<string, unknown>),
          },
          200,
          origin,
        );
      } catch {
        return json({ status: "error" }, 500, origin);
      }
    }

    if (url.pathname !== "/price") {
      return json({ error: "Not found" }, 404, origin);
    }
    if (request.method !== "POST") {
      return json({ error: "Method not allowed" }, 405, origin, { Allow: "POST, OPTIONS" });
    }

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return json({ error: "Content-Type must be application/json" }, 415, origin);
    }

    const raw = await readBody(request);
    if (raw === null) return json({ error: "Request body too large" }, 413, origin);

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid JSON" }, 400, origin);
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return json({ error: "Body must be a JSON object" }, 400, origin);
    }
    const obj = body as Record<string, unknown>;
    const smiles = obj.smiles;
    if (!Array.isArray(smiles) || smiles.length < 1 || smiles.length > MAX_SMILES_PER_REQUEST) {
      return json({ error: "smiles must be an array of 1 to " + MAX_SMILES_PER_REQUEST + " entries" }, 400, origin);
    }
    let targetMg = DEFAULT_TARGET_MG;
    if (obj.target_mg !== undefined) {
      if (typeof obj.target_mg !== "number" || !Number.isFinite(obj.target_mg) || obj.target_mg <= 0 || obj.target_mg > MAX_TARGET_MG) {
        return json({ error: "target_mg must be a number greater than 0 and at most " + MAX_TARGET_MG }, 400, origin);
      }
      targetMg = obj.target_mg;
    }

    if (!env.MOLPORT_API_KEY?.trim()) {
      return json({ error: "Pricing is not configured" }, 503, origin);
    }

    try {
      if (!(await store.allowClient(await clientId(request)))) {
        return json({ error: "Rate limit exceeded" }, 429, origin, { "Retry-After": "600" });
      }

      const inputs: unknown[] = smiles;
      const unique = [...new Set(inputs.filter(validSmiles).map((s) => s.trim()))];
      const resolved = new Map<string, ResolvedItem>();
      let upstreamCalls = 0;
      for (let i = 0; i < unique.length; i += STORE_CHUNK) {
        const chunk = unique.slice(i, i + STORE_CHUNK);
        const res = await store.resolve(chunk);
        upstreamCalls += res.upstream_calls;
        for (const item of res.items) resolved.set(item.key, item);
      }

      let unavailable = 0;
      const results: PriceRow[] = inputs.map((input) => {
        if (!validSmiles(input)) {
          unavailable++;
          return emptyRow(typeof input === "string" ? input : "", "unavailable");
        }
        const smi = input.trim();
        const item = resolved.get(smi);
        if (!item || item.state === "unavailable") {
          unavailable++;
          return emptyRow(input, "unavailable");
        }
        if (item.state === "not_found" || !item.record) {
          const row = emptyRow(input, "not_found");
          row.cached = item.cached;
          return row;
        }
        return selectQuote(input, item.record, targetMg, item.cached);
      });

      return json(
        {
          results,
          providers: ["MolPort"],
          target_mg: targetMg,
          unavailable,
          degraded: unavailable > 0,
          upstream_calls: upstreamCalls,
        },
        200,
        origin,
      );
    } catch {
      return json({ error: "Pricing temporarily unavailable" }, 502, origin);
    }
  },
} satisfies ExportedHandler<Env>;
