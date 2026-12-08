/** The follow-up box's checks: what CoinGecko reports, a day later, for the pools of every
 * story in the edition before (its front-page list and regulars). Saved in followups (the
 * lead), followup_stories, followup_members and followup_pools; the builder reads them from
 * there. */
import type { Db } from "../db/types.ts";
import * as db from "../builder/db.ts";
import { get, parsePage, type Api, type Options } from "../collector/feed.ts";
import { bodyKey, sha256Hex } from "../site/data.ts";

const PER_CALL = 50; // the multi-pool endpoint's limit
const MINTS_PER_QUERY = 5000;
const MULTI = (pools: string[]) => `/onchain/networks/solana/pools/multi/${pools.join(",")}`;

export interface Bodies {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
}

interface Story {
  rank: number;
  id: string;
  theme: string;
  headline: string;
  members: { mint: string; launched_at: string }[]; // in launch order, as published
}

interface BodyStory {
  rank: number;
  id: string;
  theme: string;
  headline: string;
  tokens: { mint: string; launched_at: string }[];
}

/** Every story with a page in the edition published for the day before (the front-page list,
 * then the regulars), from its stored body; the lead first. */
async function previousStories(conn: Db, store: Bodies, day: db.Day): Promise<{ about: db.Day; stories: Story[] } | null> {
  const about = db.addDays(day, -1);
  const row = await conn.prepare("SELECT edition_date, sha256 FROM editions WHERE covers = ?").bind(about)
    .first<{ edition_date: string; sha256: string }>();
  if (!row) return null;
  const body = await (await store.get(bodyKey(row.edition_date)))?.text();
  if (body === undefined || (await sha256Hex(body)) !== row.sha256) throw new Error(`edition ${row.edition_date}: stored body missing or not its SHA-256`);
  const e = JSON.parse(body) as { stories?: BodyStory[]; regulars?: BodyStory[] };
  const stories = [...(e.stories ?? []), ...(e.regulars ?? [])].map((s) => ({
    rank: s.rank, id: s.id, theme: s.theme, headline: s.headline,
    // Launch order; the body's own order breaks ties.
    members: s.tokens.map((t, i) => [t, i] as const)
      .sort(([a, i], [b, j]) => (a.launched_at < b.launched_at ? -1 : a.launched_at > b.launched_at ? 1 : i - j))
      .map(([t]) => ({ mint: t.mint, launched_at: t.launched_at })),
  }));
  return stories.length ? { about, stories } : null;
}

/** pool address -> mint, for every pool the collector has saved for these tokens, each
 * token's first pool included. */
async function poolsOf(conn: Db, mints: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  // The mints go in as one JSON array: a statement binds at most 100 parameters.
  for (let i = 0; i < mints.length; i += MINTS_PER_QUERY) {
    const list = JSON.stringify(mints.slice(i, i + MINTS_PER_QUERY));
    const { results } = await conn.prepare(
      "SELECT pool_address AS pool, base_mint AS mint FROM pools WHERE base_mint IN (SELECT value FROM json_each(?)) " +
      "UNION SELECT first_pool_address, mint FROM tokens WHERE mint IN (SELECT value FROM json_each(?)) AND first_pool_address IS NOT NULL",
    ).bind(list, list).all<{ pool: string; mint: string }>();
    for (const r of results) out.set(r.pool, r.mint);
  }
  return out;
}

/** One step of the checks for this day's follow-up: save which stories it follows, then look
 * up the pools not yet checked. Returns how many pools are still unchecked (0 when the
 * follow-up is complete), or null when there is no edition before to follow up. Without a
 * CoinGecko key nothing is looked up. No call or retry starts after until (ms since the epoch):
 * get pauses before every attempt, and that pause stops a batch that would pass it. The answers
 * so far are saved together once the calls are done; a failed or stopped batch saves nothing,
 * so the next run asks again. */
export async function check(
  conn: Db, store: Bodies, a: Api | null, day: db.Day, o: Options & { concurrency?: number; now?: () => Date; until?: number } = {},
): Promise<{ left: number; saved: number } | null> {
  const now = () => db.iso(o.now?.() ?? new Date());
  if ((await db.followup(conn, day))?.completed_at) return { left: 0, saved: 0 };
  const before = await previousStories(conn, store, day);
  if (!before) return null;
  const lead = before.stories[0];
  await conn.batch([
    conn.prepare("INSERT OR IGNORE INTO followups (covers, about, theme, headline, tokens, completed_at) VALUES (?,?,?,?,?,NULL)")
      .bind(day, before.about, lead.theme, lead.headline, lead.members.length),
    ...before.stories.flatMap((s) => [
      conn.prepare("INSERT OR IGNORE INTO followup_stories (covers, rank, story_id, theme, headline, tokens) VALUES (?,?,?,?,?,?)")
        .bind(day, s.rank, s.id, s.theme, s.headline, s.members.length),
      // One statement a story: the members go in as one JSON array.
      conn.prepare("INSERT OR IGNORE INTO followup_members (covers, rank, position, mint, launched_at) " +
        "SELECT ?, ?, key + 1, json_extract(value, '$.mint'), json_extract(value, '$.launched_at') FROM json_each(?)")
        .bind(day, s.rank, JSON.stringify(s.members)),
    ]),
  ]);
  const pools = await poolsOf(conn, before.stories.flatMap((s) => s.members.map((m) => m.mint)));
  const done = new Set((await conn.prepare("SELECT pool_address FROM followup_pools WHERE covers = ?").bind(day)
    .all<{ pool_address: string }>()).results.map((r) => r.pool_address));
  const todo = [...pools.keys()].filter((p) => !done.has(p));
  const batches: string[][] = [];
  for (let i = 0; i < todo.length; i += PER_CALL) batches.push(todo.slice(i, i + PER_CALL));
  const rows: [string, number | null, string][] = []; // pool, reserve, checked at
  let next = 0;
  const late = new Error("follow-up time is up");
  const base = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timed = { ...o, sleep: async (ms: number) => {
    if (o.until !== undefined && Date.now() + ms >= o.until) throw late;
    await base(ms);
  } };
  const worker = async () => {
    while (a && next < batches.length) {
      const batch = batches[next++];
      let status: number, body: unknown;
      try {
        [status, body] = await get(a, MULTI(batch), {}, timed);
      } catch (e) {
        if (e === late) return;
        throw e;
      }
      if (status !== 200 && status !== 404) continue;
      const found = new Map(status === 200 ? parsePage(body as Record<string, unknown>).pools.map((p) => [p.pool_address, p.reserve_in_usd]) : []);
      const at = now();
      for (const p of batch) rows.push([p, found.get(p) ?? null, at]);
    }
  };
  await Promise.all(Array.from({ length: o.concurrency ?? 3 }, worker));
  const step = Math.floor(db.CHUNK / 5);
  const statements = [];
  for (let i = 0; i < rows.length; i += step) {
    const chunk = rows.slice(i, i + step);
    statements.push(conn.prepare(`INSERT OR IGNORE INTO followup_pools (covers, mint, pool_address, reserve_in_usd, checked_at) VALUES ${chunk.map(() => "(?,?,?,?,?)").join(",")}`)
      .bind(...chunk.flatMap(([p, reserve, at]) => [day, pools.get(p)!, p, reserve, at])));
  }
  if (statements.length) await conn.batch(statements);
  const saved = rows.length;
  const left = todo.length - saved;
  if (left === 0) await conn.prepare("UPDATE followups SET completed_at = ? WHERE covers = ? AND completed_at IS NULL").bind(now(), day).run();
  return { left, saved };
}
