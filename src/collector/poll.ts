/** One poll: read the feed from page 1, store what is new, and stop at a page of saved pools that
 * were all created RESCAN_MARGIN_MS before the last finished poll began. The feed is sorted by
 * creation time, but CoinGecko lists some pools minutes after they were created, into pages an
 * earlier poll has already read, so stopping at the first saved page would miss them. */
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

/** The note of a poll that did not finish reading the feed: a failed page, an error, or a run
 * that stopped without writing its result (its row still says RUNNING). The pools it did not
 * reach are read by the next poll, which reads back past where the last finished poll began. */
export const UNFINISHED = /^(page \d+ status|ERROR|RUNNING)/;
/** The note of a poll that read as far as it may (MAX_PAGES_PER_POLL pages, READ_BUDGET_MS, or
 * the end of the feed) without reaching its cutoff. It says how far back it read (READ_BACK); if
 * that is after the finished poll before it began, less the time a pool takes to be listed, the
 * pools between may be lost, and the days they fall in are not complete until a later poll reads
 * back past them (see checkReady). */
export const NO_OVERLAP = /^WARNING: no overlap/;
export const READ_BACK = /read back to (\S+?)\)/;
/** How long one poll reads before it stops and writes its note: well inside the 15 minutes a
 * scheduled run may last, so a long catch-up ends with a result instead of being cut off. */
export const READ_BUDGET_MS = 10 * 60_000;
/** How far before the last finished poll's start each poll reads: longer than the time a pool
 * takes to be listed. Pools were seen listed up to 7 minutes after they were created (5 Dec), and
 * the builder assumes at most 10 (SETTLE_MS). */
export const RESCAN_MARGIN_MS = 15 * 60_000;

export async function poll(db: Db, a: Api, o: Options & { maxPages?: number; budgetMs?: number } = {}): Promise<PollResult> {
  const maxPages = o.maxPages ?? MAX_PAGES_PER_POLL;
  const t0 = Date.now();
  // Read until every pool on a page of saved pools is older than this. After a poll that did not
  // finish, that is the same rule measured from the last poll that did, so it catches up too.
  const done = await db.prepare(
    "SELECT started_at FROM polls WHERE kind = 'poll' AND (note IS NULL OR note NOT GLOB 'RUNNING*' AND note NOT GLOB 'ERROR*' AND note NOT GLOB 'page *') " +
    "ORDER BY started_at DESC LIMIT 1",
  ).first<{ started_at: string }>();
  const cutoff = done ? Date.parse(done.started_at) - RESCAN_MARGIN_MS : -Infinity;
  const started = nowIso();
  let oldest = Date.parse(started); // the oldest pool read
  // The row goes in first, so a run that dies part-way leaves RUNNING behind for the next poll to see.
  await db.prepare("INSERT INTO polls VALUES (?,?,?,?,?,?,?)").bind(started, "poll", 0, 0, 0, 0, "RUNNING").run();
  let pages = 0, newPools = 0, newTokens = 0, note = "";
  let reached = false; // read back to the cutoff
  try {
    for (let page = 1; page <= maxPages; page++) {
      if (page > 1 && Date.now() - t0 > (o.budgetMs ?? READ_BUDGET_MS)) break;
      const [status, body] = await get(a, FEED, { include: "base_token,dex", page }, o);
      // A page without its data list is a failed read, not the end of the feed.
      if (status !== 200 || typeof body !== "object" || body === null || !Array.isArray((body as { data?: unknown }).data)) {
        note = `page ${page} status ${status}: ${String(typeof body === "string" ? body : JSON.stringify(body)).slice(0, 120)}`;
        break;
      }
      pages = page;
      const { pools, tokens } = parsePage(body as Record<string, unknown>);
      if (!pools.length) {
        reached = oldest < cutoff; // the end of the feed
        break;
      }
      const [p, t] = await store(db, pools, tokens, nowIso());
      newPools += p;
      newTokens += t;
      for (const x of pools) if (x.pool_created_at !== null) oldest = Math.min(oldest, Date.parse(x.pool_created_at));
      // A page of saved pools, every one older than the cutoff.
      if (p === 0 && pools.every((x) => x.pool_created_at !== null && Date.parse(x.pool_created_at) < cutoff)) {
        reached = true;
        break;
      }
    }
    if (!note && !reached) note = `WARNING: no overlap after ${pages} pages (read back to ${nowIso(new Date(oldest))}); some launches may be missing`;
  } catch (e) {
    note = `ERROR: ${(e as Error).message}`.slice(0, 200);
    throw e;
  } finally {
    await db.prepare("UPDATE polls SET pages = ?, new_pools = ?, new_tokens = ?, calls = ?, note = ? WHERE kind = 'poll' AND started_at = ?")
      .bind(pages, newPools, newTokens, pages, note, started).run();
  }
  return { started, pages, newPools, newTokens, note };
}

const LEASE_MS = 16 * 60_000; // longer than the 15 minutes a scheduled run may last, so runs never overlap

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
