/** Assemble one edition (one UTC day) as a JSON-ready object. */
import type { Db } from "../db/types.ts";
import type { Blocklist } from "./blocklist.ts";
import * as db from "./db.ts";
import type { Day, TokenRow } from "./db.ts";
import * as group from "./group.ts";
import type { Story, Variant } from "./group.ts";
import * as headline from "./headline.ts";
import { key, normalise } from "./normalise.ts";
import { int, round } from "./py.ts";

export const FIRST_EDITION_DAY: Day = "2026-12-02"; // first complete UTC day in launches.db
export const FRONT_PAGE_STORIES = 9; // lead + 8
export const ATTRIBUTION = "Data by Coingecko API";
const SETTLE_MS = 10 * 60_000; // a poll must start this long after the day ends

export class NotReady extends Error {}

export type Kept = TokenRow & { key: string; launched: Date };
export type Blocked = TokenRow & { category: string; term: string };

export interface Analysis {
  rows: number;
  kept: Kept[];
  blocked: Blocked[];
  unnamed: TokenRow[];
  stories: Story<Kept>[];
  numbers: {
    stories: number;
    tokens_in_stories: number;
    share_in_stories: number;
    most_copied: { name: string | null; count: number };
  };
  filtered: { blocklisted: number; unnamed: number };
}

export interface StoryJson {
  rank: number;
  word: string | null;
  theme: string | null;
  count: number;
  first_launch: string;
  last_launch: string;
  window_minutes: number;
  headline: string;
  span80_seconds: number;
  variants: Variant[];
  tokens: Pick<TokenRow, "mint" | "name" | "symbol" | "launched_at" | "dex" | "pool">[];
}

export type Edition = ReturnType<typeof shape> & { validation?: { passed: boolean; checked_at: string } };

/** Throw NotReady unless the collector covers the whole day. Returns the coverage. */
export async function checkReady(conn: Db, day: Day): Promise<[string | null, string | null, string | null]> {
  const [earliest, firstLive, latest] = await db.coverage(conn);
  const [start, end] = db.dayBounds(day).map(db.parse);
  if (day < FIRST_EDITION_DAY) throw new NotReady(`editions start on ${FIRST_EDITION_DAY}`);
  if (earliest === null || db.parse(earliest) > start) {
    throw new NotReady(`collection starts at ${earliest ?? "None"}, after ${db.iso(start)}`);
  }
  const settled = new Date(end.getTime() + SETTLE_MS);
  if (latest === null || db.parse(latest) < settled) {
    throw new NotReady(`latest poll started at ${latest ?? "None"}; need one after ${db.iso(settled)}`);
  }
  return [earliest, firstLive, latest];
}

/** Blocklist, normalise and group one day's rows. Pure: no database access. */
export function analyse(rows: TokenRow[], blocklist: Blocklist): Analysis {
  const kept: Kept[] = [];
  const blocked: Blocked[] = [];
  const unnamed: TokenRow[] = [];
  for (const r of rows) {
    const hit = blocklist.hit(r.name, r.symbol);
    if (hit) {
      blocked.push({ ...r, category: hit[0], term: hit[1] });
      continue;
    }
    const k = key(normalise(r.name));
    if (!k) {
      unnamed.push(r);
      continue;
    }
    kept.push({ ...r, key: k, launched: db.parse(r.launched_at) });
  }
  const stories = group.buildStories(kept);
  const inStories = stories.reduce((n, s) => n + s.count, 0);
  const [mcName, mcCount] = group.mostCopied(kept);
  return {
    rows: rows.length,
    kept,
    blocked,
    unnamed,
    stories,
    numbers: {
      stories: stories.length,
      tokens_in_stories: inStories,
      share_in_stories: rows.length ? round(inStories / rows.length, 4) : 0.0,
      most_copied: { name: mcName, count: mcCount },
    },
    filtered: { blocklisted: blocked.length, unnamed: unnamed.length },
  };
}

export function storyJson(s: Story<Kept>, rank: number): StoryJson {
  const first = s.tokens[0].launched;
  const last = s.tokens[s.tokens.length - 1].launched;
  const minutes = headline.windowMinutes(first, last);
  return {
    rank,
    word: s.word,
    theme: s.theme,
    count: s.count,
    first_launch: db.iso(first),
    last_launch: db.iso(last),
    window_minutes: minutes,
    headline: headline.write(s.count, s.theme, minutes),
    span80_seconds: s.span80_seconds,
    variants: s.variants,
    tokens: s.tokens.map((t) => ({
      mint: t.mint, name: t.name, symbol: t.symbol, launched_at: t.launched_at, dex: t.dex, pool: t.pool,
    })),
  };
}

function shape(
  day: Day, now: Date, rows: TokenRow[], a: Analysis, hour: [string, number], keep: number,
  blocklist: Blocklist, coverage: [string | null, string | null], dex: Record<string, number>, coinIds: number,
) {
  const [earliest, firstLive] = coverage;
  const start = db.dayStart(day);
  return {
    schema: 2,
    covers: day,
    edition_date: db.addDays(day, 1),
    edition_number: db.daysBetween(day, FIRST_EDITION_DAY) + 1,
    backfilled: firstLive === null || db.parse(firstLive) > start,
    generated_at: db.iso(now),
    attribution: ATTRIBUTION,
    numbers: {
      tokens_seen: rows.length,
      ...a.numbers,
      busiest_hour_utc: { hour: int(hour[0]), tokens: hour[1] },
    },
    filtered: a.filtered,
    method: {
      ...group.method(),
      blocklist_sha256: blocklist.sha256,
      collection_started: earliest,
      first_live_poll: firstLive,
      first_dex: dex,
      with_coingecko_coin_id: coinIds,
      stories_kept: keep,
    },
    // Front page: the top stories whose name prints as a theme. Every story still counts in numbers.
    stories: a.stories.filter((s) => s.theme).slice(0, keep).map((s, i) => storyJson(s, i + 1)),
  };
}

/** Return [edition, analysis]. Throws NotReady for an incomplete day. */
export async function build(
  conn: Db, day: Day, blocklist: Blocklist, keep = FRONT_PAGE_STORIES, now: Date | null = null,
): Promise<[Edition, Analysis]> {
  const [earliest, firstLive] = await checkReady(conn, day);
  const rows = await db.tokensForDay(conn, day);
  const a = analyse(rows, blocklist);
  const hour = (await db.busiestHour(conn, day)) ?? ["00", 0];
  const dex = await db.firstDexCounts(conn, day);
  const coinIds = await db.withCoinId(conn, day);
  const edition = shape(day, now ?? new Date(), rows, a, hour, keep, blocklist, [earliest, firstLive], dex, coinIds);
  return [edition, a];
}
