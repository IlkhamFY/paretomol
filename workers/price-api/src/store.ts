import { DurableObject } from "cloudflare:workers";
import { lookupMolecule, type LookupOutcome, type MoleculeRecord } from "./molport";

export interface StoreEnv {
  MOLPORT_API_KEY?: string;
}

export interface ResolvedItem {
  key: string;
  state: "found" | "not_found" | "unavailable";
  record?: MoleculeRecord;
  cached: boolean;
}

export interface ResolveResponse {
  items: ResolvedItem[];
  upstream_calls: number;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NOT_FOUND_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ROWS = 20_000;
export const MONTHLY_CAP = 9_000;
export const DAILY_CAP = 300;
const CLIENT_WINDOW_MS = 10 * 60 * 1000;
export const CLIENT_MAX_REQUESTS = 30;
// MolPort allows three simultaneous chemical searches; leave one slot of headroom.
const UPSTREAM_CONCURRENCY = 2;
const MAX_KEYS_PER_CALL = 12;

interface CacheRow {
  [key: string]: SqlStorageValue;
  k: string;
  status: string;
  record: string | null;
  expires_at: number;
}

export class PriceStore extends DurableObject<StoreEnv> {
  private inflight = new Map<string, Promise<ResolvedItem>>();
  private active = 0;
  private waiters: (() => void)[] = [];

  constructor(ctx: DurableObjectState, env: StoreEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS cache (k TEXT PRIMARY KEY, status TEXT NOT NULL, record TEXT, expires_at INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS usage (period TEXT PRIMARY KEY, calls INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    const version = sql.exec<{ v: string }>("SELECT v FROM meta WHERE k = 'cache_version'").toArray()[0]?.v;
    if (version !== "3") {
      ctx.storage.transactionSync(() => {
        sql.exec("DELETE FROM cache WHERE status = 'not_found'");
        sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('cache_version', '3')");
      });
    }
  }

  private async acquire(): Promise<void> {
    if (this.active < UPSTREAM_CONCURRENCY) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next) next(); // Transfer the active slot directly to the next waiter.
    else this.active--;
  }

  private readCache(key: string, now: number): ResolvedItem | null {
    const rows = this.ctx.storage.sql
      .exec<CacheRow>("SELECT k, status, record, expires_at FROM cache WHERE k = ?", key)
      .toArray();
    const row = rows[0];
    if (!row) return null;
    if (row.expires_at <= now) {
      this.ctx.storage.sql.exec("DELETE FROM cache WHERE k = ?", key);
      return null;
    }
    if (row.status === "found" && row.record) {
      return { key, state: "found", record: JSON.parse(row.record) as MoleculeRecord, cached: true };
    }
    return { key, state: "not_found", cached: true };
  }

  private writeCache(key: string, outcome: LookupOutcome, now: number): void {
    const sql = this.ctx.storage.sql;
    if (outcome.kind === "found") {
      sql.exec(
        "INSERT OR REPLACE INTO cache (k, status, record, expires_at) VALUES (?, 'found', ?, ?)",
        key,
        JSON.stringify(outcome.record),
        now + CACHE_TTL_MS,
      );
    } else if (outcome.kind === "not_found") {
      sql.exec(
        "INSERT OR REPLACE INTO cache (k, status, record, expires_at) VALUES (?, 'not_found', NULL, ?)",
        key,
        now + NOT_FOUND_TTL_MS,
      );
    } else {
      return;
    }
    const count = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM cache").one().n;
    if (count > MAX_CACHE_ROWS) {
      sql.exec(
        "DELETE FROM cache WHERE k IN (SELECT k FROM cache ORDER BY expires_at ASC LIMIT ?)",
        count - MAX_CACHE_ROWS,
      );
    }
  }

  /** Reserve upstream calls against the monthly and daily caps. Returns false if not allowed. */
  private reserve(calls: number): boolean {
    const now = new Date();
    const month = "m:" + now.toISOString().slice(0, 7);
    const day = "d:" + now.toISOString().slice(0, 10);
    const sql = this.ctx.storage.sql;
    const used = (period: string) =>
      sql.exec<{ calls: number }>("SELECT calls FROM usage WHERE period = ?", period).toArray()[0]?.calls ?? 0;
    if (used(month) + calls > MONTHLY_CAP || used(day) + calls > DAILY_CAP) return false;
    sql.exec("INSERT INTO usage (period, calls) VALUES (?, ?) ON CONFLICT(period) DO UPDATE SET calls = calls + ?", month, calls, calls);
    sql.exec("INSERT INTO usage (period, calls) VALUES (?, ?) ON CONFLICT(period) DO UPDATE SET calls = calls + ?", day, calls, calls);
    return true;
  }

  private lookup(key: string): Promise<ResolvedItem> {
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const task = (async (): Promise<ResolvedItem> => {
      const apiKey = this.env.MOLPORT_API_KEY?.trim();
      if (!apiKey) return { key, state: "unavailable", cached: false };
      await this.acquire();
      try {
        const again = this.readCache(key, Date.now());
        if (again) return again;
        const outcome = await lookupMolecule(key, apiKey, async (n) => this.reserve(n));
        this.writeCache(key, outcome, Date.now());
        if (outcome.kind === "found") return { key, state: "found", record: outcome.record, cached: false };
        if (outcome.kind === "not_found") return { key, state: "not_found", cached: false };
        return { key, state: "unavailable", cached: false };
      } finally {
        this.release();
      }
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, task);
    return task;
  }

  async resolve(keys: string[]): Promise<ResolveResponse> {
    const unique = [...new Set(keys)].slice(0, MAX_KEYS_PER_CALL);
    const before = this.usageToday();
    const items = await Promise.all(
      unique.map(async (key) => {
        const hit = this.readCache(key, Date.now());
        if (hit) return hit;
        return this.lookup(key);
      }),
    );
    return { items, upstream_calls: this.usageToday() - before };
  }

  private usageToday(): number {
    const day = "d:" + new Date().toISOString().slice(0, 10);
    return this.ctx.storage.sql.exec<{ calls: number }>("SELECT calls FROM usage WHERE period = ?", day).toArray()[0]?.calls ?? 0;
  }

  async allowClient(id: string): Promise<boolean> {
    const now = Date.now();
    const sql = this.ctx.storage.sql;
    const row = sql.exec<{ window_start: number; count: number }>("SELECT window_start, count FROM clients WHERE id = ?", id).toArray()[0];
    if (!row || now - row.window_start >= CLIENT_WINDOW_MS) {
      sql.exec("INSERT OR REPLACE INTO clients (id, window_start, count) VALUES (?, ?, 1)", id, now);
      sql.exec("DELETE FROM clients WHERE window_start < ?", now - CLIENT_WINDOW_MS);
      return true;
    }
    if (row.count >= CLIENT_MAX_REQUESTS) return false;
    sql.exec("UPDATE clients SET count = count + 1 WHERE id = ?", id);
    return true;
  }

  async stats(): Promise<Record<string, unknown>> {
    const now = Date.now();
    const sql = this.ctx.storage.sql;
    const iso = new Date(now).toISOString();
    const used = (period: string) =>
      sql.exec<{ calls: number }>("SELECT calls FROM usage WHERE period = ?", period).toArray()[0]?.calls ?? 0;
    const entries = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM cache WHERE expires_at > ?", now).one().n;
    const monthUsed = used("m:" + iso.slice(0, 7));
    const dayUsed = used("d:" + iso.slice(0, 10));
    return {
      cache_entries: entries,
      upstream_calls_today: dayUsed,
      upstream_calls_month: monthUsed,
      daily_cap: DAILY_CAP,
      monthly_cap: MONTHLY_CAP,
      budget_available: dayUsed < DAILY_CAP && monthUsed < MONTHLY_CAP,
    };
  }
}
