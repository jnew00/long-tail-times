/** Check CoinGecko's is_nsfw flag for every name and symbol that could be shown. */
import type { Db } from "../db/types.ts";
import type { Blocklist } from "../builder/blocklist.ts";
import * as db from "../builder/db.ts";
import { analyse, earlierDays, frontPageCandidates } from "../builder/edition.ts";
import { deathWords, namesBlocklist } from "../builder/blocklist.ts";
import { namePairs, spellings } from "../builder/clues.ts";
import { get, type Api, type Options } from "../collector/feed.ts";
import { linksOf, saveLinks } from "./clues.ts";

export interface Pair {
  name: string;
  symbol: string; // '' for none
  mint: string; // the earliest token with this pair
}

/** Pairs not yet checked among the tokens of every story that could reach the front page,
 * whatever news is chosen (frontPageCandidates), the names that could spell out its symbol
 * (spellings), and the day's trending tokens. */
export async function unchecked(conn: Db, day: db.Day, blocklist: Blocklist, keep: number): Promise<Pair[]> {
  const rows = await db.tokensForDay(conn, day);
  const a = analyse(rows, blocklist, await db.nsfwHidden(conn));
  const pairs = new Map<string, Pair>();
  const candidates = frontPageCandidates(a.stories, keep, blocklist, await earlierDays(conn, day), await db.droppedStories(conn, day));
  const names = namesBlocklist(blocklist);
  const death = deathWords(blocklist);
  const spelt = candidates.flatMap((s) => (spellings(s.theme, namePairs(s.tokens)[0], rows)?.groups ?? []).map((g) => g.first)
    .filter((t) => t.name && names.hit(t.name, t.symbol) === null && death.hit(t.name, t.symbol) === null));
  // The front-page candidates' tokens, and those behind the most-copied name the numbers box prints.
  for (const s of [...candidates, { tokens: a.mostCopied }, { tokens: spelt }]) {
    for (const t of s.tokens) {
      const k = db.pairKey(t.name, t.symbol);
      if (!pairs.has(k)) pairs.set(k, { name: t.name ?? "", symbol: t.symbol ?? "", mint: t.mint });
    }
  }
  for (const t of await db.trending(conn, day)) {
    const k = db.pairKey(t.name, t.symbol);
    if (!pairs.has(k)) pairs.set(k, { name: t.name, symbol: t.symbol ?? "", mint: t.mint });
  }
  const done = await db.nsfwChecks(conn, [...pairs.values()].map((p) => [p.name, p.symbol]));
  return [...pairs.entries()].filter(([k]) => !done.has(k)).map(([, p]) => p);
}

const INFO = (mint: string) => `/onchain/networks/solana/tokens/${mint}/info`;

/** Ask CoinGecko about each pair's token and save the answer. A 404 saves NULL (not shown);
 * any other failure saves nothing, so the next run asks again. Returns [saved, failed]. */
export async function check(conn: Db, a: Api, pairs: Pair[], o: Options & { concurrency?: number; now?: () => Date } = {}): Promise<[number, number]> {
  let saved = 0, failed = 0, next = 0;
  const worker = async () => {
    while (next < pairs.length) {
      const p = pairs[next++];
      const [status, body] = await get(a, INFO(p.mint), {}, o);
      let flag: number | null;
      if (status === 200) {
        const v = (body as { data?: { attributes?: { is_nsfw?: unknown } } })?.data?.attributes?.is_nsfw;
        // An answer without the flag counts as no info, which hides the pair, rather than
        // leaving it unchecked and holding the edition run after run.
        flag = typeof v === "boolean" ? (v ? 1 : 0) : null;
      } else if (status === 404) {
        flag = null;
      } else {
        failed++;
        continue;
      }
      const at = o.now?.() ?? new Date();
      // The same answer carries the token's links (R24), saved so they need no second call.
      const [r] = await conn.batch([
        conn.prepare("INSERT OR IGNORE INTO nsfw_checks VALUES (?,?,?,?,?)").bind(p.name, p.symbol, p.mint, flag, db.iso(at)),
        saveLinks(conn, p.mint, status === 200 ? linksOf(body) : { twitter: null, websites: "[]" }, at),
      ]);
      saved += r.meta.changes;
    }
  };
  await Promise.all(Array.from({ length: o.concurrency ?? 3 }, worker));
  return [saved, failed];
}
