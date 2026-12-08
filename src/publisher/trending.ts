/** Trending on Solana: save GeckoTerminal's trending Solana pools for a covered day. The list
 * covers the past 24 hours and keeps no history, so it is saved once, in the first hour after
 * the day ends, with each token's is_nsfw flag; the builder reads it from solana_trending. */
import type { Db } from "../db/types.ts";
import * as db from "../builder/db.ts";
import { TRENDING_WINDOW_MS } from "../builder/edition.ts";
import { get, type Api, type Options } from "../collector/feed.ts";

export interface Row {
  rank: number;
  mint: string;
  pool: string;
  name: string;
  symbol: string | null;
}

const TOKENS_KEPT = 15; // the box shows 10, after those the blocklist or is_nsfw leaves out

const text = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);

/** The base tokens of a trending_pools body, in its order, each once, with its first pool.
 * Nothing about prices, volumes or reserves is kept. */
export function parseTrendingPools(body: unknown): Row[] {
  const b = (body ?? {}) as {
    data?: { attributes?: { address?: unknown }; relationships?: { base_token?: { data?: { id?: unknown } } } }[];
    included?: { id?: unknown; type?: unknown; attributes?: { address?: unknown; name?: unknown; symbol?: unknown } }[];
  };
  const tokens = new Map((b.included ?? []).filter((t) => t?.type === "token").map((t) => [t.id, t.attributes ?? {}]));
  const rows: Row[] = [];
  for (const p of b.data ?? []) {
    const t = tokens.get(p?.relationships?.base_token?.data?.id);
    const mint = text(t?.address);
    const name = text(t?.name);
    const pool = text(p?.attributes?.address);
    if (!mint || !name || !pool || rows.some((r) => r.mint === mint)) continue;
    rows.push({ rank: rows.length + 1, mint, pool, name, symbol: text(t?.symbol) });
  }
  return rows.slice(0, TOKENS_KEPT);
}

/** The day that ended at the last midnight UTC before now. */
export const justEnded = (now: Date): db.Day => db.addDays(db.iso(now).slice(0, 10), -1);

/** Save the day's list if it is not saved yet. "saved" once it is (now or earlier), "late"
 * when the hour after the day has passed with no list, "failed" when a call failed (the next
 * run tries again). clock is read again when the list arrives: that is when it was taken. */
export async function capture(conn: Db, a: Api, day: db.Day, clock: () => Date, o: Options = {}): Promise<"saved" | "late" | "failed"> {
  const have = await conn.prepare("SELECT COUNT(*) AS n FROM solana_trending WHERE covers = ?").bind(day).first<{ n: number }>();
  if (have && have.n > 0) return "saved";
  const end = db.parse(db.dayBounds(day)[1]).getTime();
  const inHour = (t: Date) => t.getTime() >= end && t.getTime() <= end + TRENDING_WINDOW_MS;
  if (clock().getTime() < end) throw new RangeError(`${day} has not ended`);
  if (!inHour(clock())) return "late";
  const [status, body] = await get(a, "/onchain/networks/solana/trending_pools", { duration: "24h", include: "base_token" }, o);
  const taken = clock();
  if (!inHour(taken)) return "late";
  if (status !== 200) return "failed";
  const rows = parseTrendingPools(body);
  if (!rows.length) return "failed";
  // Each token's own is_nsfw flag: a token whose info gives none is not shown.
  const flags: number[] = [];
  for (const r of rows) {
    const [st, info] = await get(a, `/onchain/networks/solana/tokens/${r.mint}/info`, {}, o);
    if (st !== 200 && st !== 404) return "failed";
    flags.push((info as { data?: { attributes?: { is_nsfw?: unknown } } })?.data?.attributes?.is_nsfw === false ? 0 : 1);
  }
  const at = db.iso(taken);
  await conn.batch(rows.map((r, i) =>
    conn.prepare("INSERT OR IGNORE INTO solana_trending (covers, rank, mint, pool, name, symbol, is_nsfw, taken_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(day, r.rank, r.mint, r.pool, r.name, r.symbol, flags[i], at)));
  return "saved";
}
