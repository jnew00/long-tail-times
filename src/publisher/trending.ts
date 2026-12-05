/** Searched versus minted: save CoinGecko's trending searches for a covered day. The list
 * covers the past 24 hours and keeps no history, so it is saved once, in the first hour after
 * the day ends; the builder reads it from the trending table. */
import type { Db } from "../db/types.ts";
import * as db from "../builder/db.ts";
import { TRENDING_WINDOW_MS } from "../builder/edition.ts";
import { get, type Api, type Options } from "../collector/feed.ts";

interface Row {
  kind: "coin" | "category";
  rank: number;
  id: string;
  name: string;
  symbol: string | null;
}

const text = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);

/** The coins and categories of a /search/trending body, in CoinGecko's order. Nothing about
 * prices or market caps is kept. */
export function parseTrending(body: unknown): Row[] {
  const b = (body ?? {}) as { coins?: { item?: Record<string, unknown> }[]; categories?: Record<string, unknown>[] };
  const rows: Row[] = [];
  for (const c of b.coins ?? []) {
    const id = text(c.item?.id);
    const name = text(c.item?.name);
    if (id && name) rows.push({ kind: "coin", rank: rows.filter((r) => r.kind === "coin").length + 1, id, name, symbol: text(c.item?.symbol) });
  }
  let rank = 0;
  for (const c of b.categories ?? []) {
    const name = text(c.name);
    if (name && c.id != null) rows.push({ kind: "category", rank: ++rank, id: String(c.id), name, symbol: null });
  }
  return rows;
}

/** The day that ended at the last midnight UTC before now. */
export const justEnded = (now: Date): db.Day => db.addDays(db.iso(now).slice(0, 10), -1);

/** Save the day's list if it is not saved yet. "saved" once it is (now or earlier), "late"
 * when the hour after the day has passed with no list, "failed" when the call failed (the next
 * run tries again). clock is read again when the answer arrives: that is when the list was taken. */
export async function capture(conn: Db, a: Api, day: db.Day, clock: () => Date, o: Options = {}): Promise<"saved" | "late" | "failed"> {
  const have = await conn.prepare("SELECT COUNT(*) AS n FROM trending WHERE covers = ?").bind(day).first<{ n: number }>();
  if (have && have.n > 0) return "saved";
  const end = db.parse(db.dayBounds(day)[1]).getTime();
  const inHour = (t: Date) => t.getTime() >= end && t.getTime() <= end + TRENDING_WINDOW_MS;
  if (clock().getTime() < end) throw new RangeError(`${day} has not ended`);
  if (!inHour(clock())) return "late";
  const [status, body] = await get(a, "/search/trending", { show_max: "coins,categories" }, o);
  const taken = clock();
  if (!inHour(taken)) return "late";
  if (status !== 200) return "failed";
  const rows = parseTrending(body);
  if (!rows.some((r) => r.kind === "coin")) return "failed";
  const at = db.iso(taken);
  await conn.batch(rows.map((r) =>
    conn.prepare("INSERT OR IGNORE INTO trending (covers, kind, rank, id, name, symbol, taken_at) VALUES (?,?,?,?,?,?,?)")
      .bind(day, r.kind, r.rank, r.id, r.name, r.symbol, at)));
  return "saved";
}
