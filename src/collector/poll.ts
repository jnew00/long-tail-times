/** One poll: read the feed from page 1 until a full page holds nothing new, store what is new. */
import type { Db, Value } from "../db/types.ts";
import { FEED, get, parsePage, type Api, type Options, type Pool, type TokenAttrs } from "./feed.ts";

export const MAX_PAGES_PER_POLL = 400;

export const nowIso = (d = new Date()) => d.toISOString().slice(0, 19) + "Z";

const v = (x: unknown): Value => (x === undefined ? null : (x as Value));

/** Insert what is new. A token keeps its earliest pool. Returns [newPools, newTokens]. */
export async function store(db: Db, pools: Pool[], tokens: Map<string, TokenAttrs>, stamp: string): Promise<[number, number]> {
  const stmts = [];
  const kinds: ("pool" | "token" | "update")[] = [];
  for (const p of pools) {
    stmts.push(db.prepare("INSERT OR IGNORE INTO pools VALUES (?,?,?,?,?,?,?,?,?)").bind(
      p.pool_address, p.base_mint, p.quote_mint, p.dex, p.pool_name,
      p.pool_created_at, p.reserve_in_usd, p.fdv_usd, stamp));
    kinds.push("pool");
    const mint = p.base_mint;
    if (!mint) continue;
    const a = tokens.get(mint) ?? {};
    stmts.push(db.prepare("INSERT OR IGNORE INTO tokens VALUES (?,?,?,?,?,?,?,?,?,?)").bind(
      mint, v(a.name), v(a.symbol), v(a.image_url), v(a.decimals), v(a.coingecko_coin_id),
      p.pool_address, p.pool_created_at, p.dex, stamp));
    kinds.push("token");
    // an earlier pool for a token we already had
    stmts.push(db.prepare(
      "UPDATE tokens SET first_pool_address = ?, first_pool_created_at = ?, first_dex = ? " +
      "WHERE mint = ? AND ? IS NOT NULL AND (first_pool_created_at IS NULL OR first_pool_created_at > ?)",
    ).bind(p.pool_address, p.pool_created_at, p.dex, mint, p.pool_created_at, p.pool_created_at));
    kinds.push("update");
  }
  if (!stmts.length) return [0, 0];
  const results = await db.batch(stmts);
  let newPools = 0;
  let newTokens = 0;
  results.forEach((r, i) => {
    if (kinds[i] === "pool") newPools += r.meta.changes;
    if (kinds[i] === "token") newTokens += r.meta.changes;
  });
  return [newPools, newTokens];
}

export interface PollResult {
  started: string;
  pages: number;
  newPools: number;
  newTokens: number;
  note: string;
}

export async function poll(db: Db, a: Api, o: Options & { maxPages?: number } = {}): Promise<PollResult> {
  const maxPages = o.maxPages ?? MAX_PAGES_PER_POLL;
  const started = nowIso();
  let pages = 0, newPools = 0, newTokens = 0, note = "";
  let stopped = false;
  for (let page = 1; page <= maxPages; page++) {
    const [status, body] = await get(a, FEED, { include: "base_token,dex", page }, o);
    if (status !== 200 || typeof body !== "object" || body === null) {
      note = `page ${page} status ${status}: ${String(typeof body === "string" ? body : JSON.stringify(body)).slice(0, 120)}`;
      stopped = true;
      break;
    }
    pages = page;
    const { pools, tokens } = parsePage(body as Record<string, unknown>);
    if (!pools.length) {
      stopped = true;
      break;
    }
    const [p, t] = await store(db, pools, tokens, nowIso());
    newPools += p;
    newTokens += t;
    if (p === 0) {
      stopped = true;
      break;
    }
  }
  if (!stopped) note = `WARNING: no overlap after ${maxPages} pages; some launches may be missing`;
  await db.prepare("INSERT INTO polls VALUES (?,?,?,?,?,?,?)")
    .bind(started, "poll", pages, newPools, newTokens, pages, note).run();
  return { started, pages, newPools, newTokens, note };
}

const LEASE_MS = 14 * 60_000; // a scheduled run may last 15 minutes

/** Take the poll lease if it is free or expired. Returns true if this run holds it. */
export async function acquire(db: Db, holder: string, now = new Date()): Promise<boolean> {
  const r = await db.prepare(
    "INSERT INTO lease (name, holder, until) VALUES ('poll', ?, ?) " +
    "ON CONFLICT(name) DO UPDATE SET holder = excluded.holder, until = excluded.until WHERE lease.until < ?",
  ).bind(holder, nowIso(new Date(now.getTime() + LEASE_MS)), nowIso(now)).run();
  return r.meta.changes > 0;
}

export async function release(db: Db, holder: string): Promise<void> {
  await db.prepare("UPDATE lease SET until = '' WHERE name = 'poll' AND holder = ?").bind(holder).run();
}
