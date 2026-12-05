/** Assemble one edition (one UTC day) as a JSON-ready object. */
import type { Db } from "../db/types.ts";
import { deathWords, namesBlocklist, type Blocklist } from "./blocklist.ts";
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
  filtered: { blocklisted: number; nsfw: number; unnamed: number };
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
  // Saved headlines chosen for this story (src/news): the outlet's own words, never ours.
  news: StoryNews[];
}

export interface StoryNews {
  title: string;
  url: string;
  source: string | null;
  posted_at: string;
  before_first_seconds: number; // first launch minus posting time; negative when posted after
}

export const NEWS_METHOD =
  "headlines from CoinGecko's /news feed, saved every 30 minutes from 4 Dec 2026. Candidates for a story are " +
  `headlines posted in the ${db.NEWS_LOOKBACK_HOURS} hours before the covered day ends that contain its theme word ` +
  "(or its theme's words in order), with no price and nothing on the blocklist apart from death words. A model " +
  "chooses up to 3 that report what the token names refer to; it writes nothing that is shown. A headline beside " +
  "a story is not a claim that it caused the tokens";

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

export const NSFW_RULE =
  "before an edition is published, CoinGecko's is_nsfw flag is checked for the name and symbol of every token " +
  "that could appear on its front page or story pages; tokens with a flagged pair, or one CoinGecko has no info " +
  "for, are left out like blocklisted names";

/** Blocklist, normalise and group one day's rows. Pure: no database access. */
export const DEATH_RULE =
  "token names with death words (RIP, died, funeral) are counted, since a public figure's death may be covered; " +
  "a story whose name has one appears on the front page only beside a chosen news headline that reports a death, " +
  "the check that it is about a public figure, and such names are left out of the most-copied name. Self-harm " +
  "terms stay blocked";

/** The front page: the top stories whose name prints as a theme. A story whose name has a
 * death word appears only beside a chosen headline that itself reports a death. */
export function frontPage<T extends { theme: string | null; root_key: string }>(
  stories: T[], keep: number, blocklist: Blocklist, links: Map<string, db.NewsRow[]>,
): T[] {
  const death = deathWords(blocklist);
  return stories.filter((s) => s.theme && (death.hit(s.theme) === null || reportsDeath(links.get(s.root_key) ?? [], blocklist)))
    .slice(0, keep);
}

export const reportsDeath = (news: { title: string }[], blocklist: Blocklist) =>
  news.some((n) => deathWords(blocklist).hit(n.title) !== null);

/** keep must be a whole number of stories, at least 1. */
export function checkKeep(keep: number): number {
  if (!Number.isInteger(keep) || keep < 1 || keep > 100) throw new RangeError(`stories kept must be a whole number from 1 to 100, not ${keep}`);
  return keep;
}

/** The stories that could reach the front page, in rank order: enough that keep of them
 * have no death word, so whatever the news choice, every front-page story was offered. */
export function frontPageCandidates<T extends { theme: string | null }>(stories: T[], keep: number, blocklist: Blocklist): T[] {
  const death = deathWords(blocklist);
  const out: T[] = [];
  let plain = 0;
  for (const s of stories) {
    if (plain >= keep) break;
    if (!s.theme) continue;
    out.push(s);
    if (death.hit(s.theme) === null) plain++;
  }
  return out;
}

/** hidden: name and symbol pairs (db.pairKey) that CoinGecko flags is_nsfw or could not check. */
export function analyse(rows: TokenRow[], blocklist: Blocklist, hidden: Set<string> = new Set()): Analysis {
  const names = namesBlocklist(blocklist);
  const kept: Kept[] = [];
  const blocked: Blocked[] = [];
  const unnamed: TokenRow[] = [];
  let nsfw = 0;
  for (const r of rows) {
    const hit = names.hit(r.name, r.symbol);
    if (hit) {
      blocked.push({ ...r, category: hit[0], term: hit[1] });
      continue;
    }
    if (hidden.has(db.pairKey(r.name, r.symbol))) {
      nsfw++;
      continue;
    }
    const k = key(normalise(r.name));
    if (!k) {
      unnamed.push(r);
      continue;
    }
    kept.push(Object.assign(r, { key: k, launched: db.parse(r.launched_at) })); // no copy of 46k rows
  }
  const stories = group.buildStories(kept, (w) => names.hit(w) === null);
  const inStories = stories.reduce((n, s) => n + s.count, 0);
  // The numbers box prints a name without a story's news beside it, so no death names there.
  const death = deathWords(blocklist);
  const [mcName, mcCount] = group.mostCopied(kept.filter((t) => death.hit(t.name) === null));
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
    filtered: { blocklisted: blocked.length, nsfw, unnamed: unnamed.length },
  };
}

export function storyJson(s: Story<Kept>, rank: number, news: db.NewsRow[] = []): StoryJson {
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
    news: news.map((n) => ({
      title: n.title, url: n.url, source: n.source_name, posted_at: n.posted_at,
      before_first_seconds: Math.round((first.getTime() - db.parse(n.posted_at).getTime()) / 1000),
    })),
  };
}

function shape(
  day: Day, now: Date, rows: TokenRow[], a: Analysis, hour: [string, number], hourly: number[], keep: number,
  blocklist: Blocklist, coverage: [string | null, string | null], dex: Record<string, number>, coinIds: number,
  news: NewsChoice,
) {
  const [earliest, firstLive] = coverage;
  const start = db.dayStart(day);
  return {
    schema: 3,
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
      hourly_utc: hourly,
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
      death_names: DEATH_RULE,
      nsfw: NSFW_RULE,
      news: news.pick ? { rule: NEWS_METHOD, chosen_by: news.pick.chosen_by, chosen_at: news.pick.chosen_at } : null,
    },
    // Front page (see frontPage). Every story still counts in numbers.
    stories: frontPage(a.stories, keep, blocklist, news.links)
      .map((s, i) => storyJson(s, i + 1, news.links.get(s.root_key))),
  };
}

interface NewsChoice {
  pick: { chosen_by: string; chosen_at: string; stories_kept: number | null } | null;
  links: Map<string, db.NewsRow[]>;
}

/** Return [edition, analysis]. Throws NotReady for an incomplete day. */
export async function build(
  conn: Db, day: Day, blocklist: Blocklist, keep = FRONT_PAGE_STORIES, now: Date | null = null,
): Promise<[Edition, Analysis]> {
  checkKeep(keep);
  const [earliest, firstLive] = await checkReady(conn, day);
  const rows = await db.tokensForDay(conn, day);
  const a = analyse(rows, blocklist, await db.nsfwHidden(conn));
  const hour = (await db.busiestHour(conn, day)) ?? ["00", 0];
  const hourly = await db.hourlyCounts(conn, day);
  const dex = await db.firstDexCounts(conn, day);
  const coinIds = await db.withCoinId(conn, day);
  const links = new Map<string, db.NewsRow[]>();
  for (const l of await db.newsLinks(conn, day)) {
    if (!links.has(l.story_key)) links.set(l.story_key, []);
    links.get(l.story_key)!.push({ url: l.url, title: l.title, source_name: l.source_name, posted_at: l.posted_at });
  }
  const pick = await db.newsPick(conn, day);
  if (pick && pick.stories_kept !== keep) {
    throw new RangeError(`news for ${day} was chosen for a front page of ${pick.stories_kept} stories, not ${keep}; choose again`);
  }
  const news = { pick, links };
  const edition = shape(day, now ?? new Date(), rows, a, hour, hourly, keep, blocklist, [earliest, firstLive], dex, coinIds, news);
  return [edition, a];
}
