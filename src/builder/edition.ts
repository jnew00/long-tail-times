/** Assemble one edition (one UTC day) as a JSON-ready object. */
import type { Db } from "../db/types.ts";
import { deathWords, namesBlocklist, type Blocklist } from "./blocklist.ts";
import * as db from "./db.ts";
import { CLUES_RULE, linkedHandles, lookupMints, namePairs, postsToVerify, spelledClue, spellings, storyClues, type StoryClues } from "./clues.ts";
import type { Day, TokenRow } from "./db.ts";
import * as group from "./group.ts";
import type { Story, Variant } from "./group.ts";
import * as headline from "./headline.ts";
import { MAX_WORD_CHARS, key, normalise } from "./normalise.ts";
import { NO_OVERLAP, READ_BACK, RESCAN_MARGIN_MS, UNFINISHED } from "../collector/poll.ts";
import { int, round } from "./py.ts";

export const FIRST_EDITION_DAY: Day = "2026-12-02"; // first complete UTC day in launches.db
export const FRONT_PAGE_STORIES = 9; // lead + 8
export const SCHEMA = 10; // of the edition JSON
export const ATTRIBUTION = "Data by Coingecko API";
const SETTLE_MS = 10 * 60_000; // a poll must start this long after the day ends
export const COMPARE_DAYS = 3; // earlier days a story is compared with
export const REGULAR_DAYS = COMPARE_DAYS + 1; // a story on this many days running is a regular
export const REGULARS_SHOWN = 6;
export const FOLLOWUP_USD = 5000; // an untraded launchpad pool already reports about $1,000 to $3,000
export const FRONT_NAMES = 3; // most common names printed with a front-page story
export const TRENDING_SHOWN = 10; // tokens in the trending box
export const TRENDING_WINDOW_MS = 3600_000; // after the day ends, its trending list may be taken this long
export const IMAGES_SHOWN = 8; // token images in a front-page story's strip
export const IMAGE_CANDIDATES = 24; // a story's first tokens with an image that may be looked at for its strip

export const IMAGES_RULE =
  "each front-page story shows the first eight different images among its first 24 tokens launched with an image, " +
  "counting only images Claude passed as free of sexual content, violence, hate symbols, drugs, children, " +
  "photographs of real people and offensive text; each image is copied when the edition is published, as an " +
  "80-pixel PNG named by its SHA-256";

/** A token image in a story's strip: its PNG is images/SHA256.png in the editions bucket. */
export interface StoryImage {
  mint: string;
  sha256: string;
}

/** R15: how many of the day's kept tokens use each word in their name, by the theme words a
 * name is filed under. Words the blocklist hits, death words included, are not counted. */
export function wordCounts(kept: { name: string | null }[], blocklist: Blocklist): Map<string, number> {
  const names = namesBlocklist(blocklist);
  const death = deathWords(blocklist);
  const out = new Map<string, number>();
  for (const t of kept) for (const w of group.themeWords(t.name)) out.set(w, (out.get(w) ?? 0) + 1);
  for (const w of out.keys()) {
    if (Array.from(w).length > MAX_WORD_CHARS || names.hit(w) !== null || death.hit(w) !== null) out.delete(w);
  }
  return out;
}

/** The tokens whose image may go in a story's strip, in launch order: its first IMAGE_CANDIDATES with an image. */
export const imageCandidates = (tokens: { mint: string }[], urls: Map<string, string>): string[] =>
  tokens.filter((t) => urls.has(t.mint)).slice(0, IMAGE_CANDIDATES).map((t) => t.mint);

/** A story's strip: the first IMAGES_SHOWN different images that passed, in launch order; a
 * copy of an image already in the strip is skipped. The walk stops at a candidate not looked at
 * yet, so an unfinished check shows fewer images, never later ones in their place. */
export function storyImages(candidates: string[], checks: Map<string, db.ImageCheck>): StoryImage[] {
  const out: StoryImage[] = [];
  const seen = new Set<string>();
  for (const mint of candidates) {
    if (out.length >= IMAGES_SHOWN) break;
    const c = checks.get(mint);
    if (!c) break;
    if (c.ok === 1 && c.sha256 && !seen.has(c.sha256)) {
      seen.add(c.sha256);
      out.push({ mint, sha256: c.sha256 });
    }
  }
  return out;
}

/** What a story is called from day to day: its theme word, or its name's key. */
export const storyId = (s: { word: string | null; root_key: string }) => s.word ?? s.root_key.replace(/^theme:/, "");

/** One earlier day's saved stories: story id -> token count. */
export interface Earlier {
  covers: Day;
  counts: Map<string, number>;
}

/** A day's story counts as they are saved for later editions; the higher-ranked story keeps an id. */
export function storyCounts(stories: { word: string | null; root_key: string; count: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of stories) if (!out.has(storyId(s))) out.set(storyId(s), s.count);
  return out;
}

/** Saved counts for the days before this one, nearest first, up to COMPARE_DAYS and
 * stopping at the first day with none saved. */
export async function earlierDays(conn: Db, day: Day): Promise<Earlier[]> {
  const out: Earlier[] = [];
  for (let i = 1; i <= COMPARE_DAYS; i++) {
    const covers = db.addDays(day, -i);
    if (covers < FIRST_EDITION_DAY) break;
    const counts = await db.storyCounts(conn, covers);
    if (!counts.size) break;
    out.push({ covers, counts });
  }
  return out;
}

/** Days running up to this one on which the story id was a story, at most REGULAR_DAYS. */
export function daysRunning(id: string, earlier: Earlier[]): number {
  let n = 1;
  for (const e of earlier) {
    if (!e.counts.has(id)) break;
    n++;
  }
  return n;
}

export const COMPARE_RULE =
  "a story is matched with an earlier day's story by its theme word, or by its normalised name when it is a single " +
  `name. Days running counts back over at most ${COMPARE_DAYS} earlier days. A story on ${REGULAR_DAYS} days running ` +
  `is a regular: it leaves the front-page list for the regulars strip, which shows the ${REGULARS_SHOWN} largest`;

export const TRENDING_RULE =
  "the base tokens of GeckoTerminal's trending Solana pools over the 24 hours before the list was taken, saved once " +
  "in the hour after the covered day ends; any not cleared by is_nsfw, whose name or symbol fails the blocklist or " +
  "has a death word, or that is named like a story left off the front page as sensitive, is left out. Beside each " +
  "token: whether it was itself launched on the covered " +
  "day, the day's kept tokens whose name, normalised, is its name or its symbol, and the highest front-page story " +
  "that lists such a name";

/** The trending box (see TRENDING_RULE). */
export interface Trending {
  taken_at: string;
  tokens: { rank: number; mint: string; name: string; symbol: string | null; same_day: boolean; launched: number; story: number | null }[];
}

/** The names a trending token's namesakes are counted under: its name and its symbol, as keys. */
export const trendingKeys = (r: { name: string; symbol: string | null }) =>
  [...new Set([key(normalise(r.name)), key(normalise(r.symbol))].filter(Boolean))];

/** The names of the stories left off the front page as sensitive: each one's id and its names'
 * keys. A trending token named like one is not shown either. */
export const sensitiveKeys = (stories: { root_key: string; word: string | null; variants: Variant[] }[], dropped: Set<string>) =>
  new Set(stories.filter((s) => dropped.has(storyId(s))).flatMap((s) => [storyId(s), ...s.variants.map((v) => v.key)]));

/** The trending box from the saved rows, or null when none were saved. day: the mints of all the
 * day's tokens; kept: the day's kept tokens; checks: is_nsfw by pair; sensitive: see
 * sensitiveKeys; shown: the front-page stories and regulars, ranked. */
export function trending(
  rows: db.TrendingRow[], day: Set<string>, kept: { key: string }[], blocklist: Blocklist, checks: Map<string, number | null>,
  sensitive: Set<string>, shown: { rank: number; variants: Variant[] }[],
): Trending | null {
  if (!rows.length) return null;
  const names = namesBlocklist(blocklist);
  const death = deathWords(blocklist);
  const ok = (r: db.TrendingRow) => checks.get(db.pairKey(r.name, r.symbol)) === 0 && names.hit(r.name, r.symbol) === null &&
    death.hit(r.name, r.symbol) === null && !trendingKeys(r).some((k) => sensitive.has(k));
  const counts = new Map<string, number>();
  for (const t of kept) counts.set(t.key, (counts.get(t.key) ?? 0) + 1);
  return {
    taken_at: rows[0].taken_at,
    tokens: rows.filter(ok).slice(0, TRENDING_SHOWN).map((r) => {
      const keys = trendingKeys(r);
      return {
        rank: r.rank, mint: r.mint, name: r.name, symbol: r.symbol, same_day: day.has(r.mint),
        launched: keys.reduce((n, k) => n + (counts.get(k) ?? 0), 0),
        story: shown.find((s) => s.variants.some((v) => keys.includes(v.key)))?.rank ?? null,
      };
    }),
  };
}

export const FOLLOWUP_RULE =
  "every story of the edition before (its front-page list and regulars), checked again while this edition was being " +
  "published: each of its tokens' pools known to the collector is looked up on CoinGecko, and a token counts when one " +
  `of its pools reports more than $${FOLLOWUP_USD} in reserves. Those tokens are listed with their place in their ` +
  "story's launch order, 1 for the first launched, their launch time as that edition printed it, and the pool with " +
  "the most reserves; no amounts are printed. A story left off this edition's front page as sensitive, or whose " +
  "theme the blocklist now stops, is given by its number alone, and a held token's name is shown only when it " +
  "passes the whole blocklist, death words included, and is_nsfw";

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
  /** The tokens behind the most-copied name: the numbers box prints it, so they need is_nsfw like a story's. */
  mostCopied: Kept[];
}

export interface StoryJson {
  rank: number;
  id: string; // storyId: what the story is called from day to day
  word: string | null;
  theme: string | null;
  count: number;
  first_launch: string;
  last_launch: string;
  window_minutes: number;
  // The shortest span holding half of the tokens (half rounded up): the headline's window.
  half_start: string;
  half_end: string;
  half_window_minutes: number;
  headline: string;
  span80_seconds: number;
  // Days running up to this one that the id was a story, at most REGULAR_DAYS, and its count
  // the day before (null when it was not a story then, or no earlier day is saved).
  days_running: number;
  previous: { covers: Day; count: number } | null;
  // The UTC hour with the most of the story's launches (the earlier on a tie) and its count.
  busiest_hour: { hour: number; tokens: number };
  variants: Variant[];
  // The names printed on the front page (see NAMES_RULE): empty for a story of one name.
  names: Variant[];
  tokens: Pick<TokenRow, "mint" | "name" | "symbol" | "launched_at" | "dex" | "pool">[];
  // Saved headlines chosen for this story (src/news): the outlet's own words, never ours.
  news: StoryNews[];
  // The strip of token images (see IMAGES_RULE): empty in the regulars strip.
  images: StoryImage[];
  // R24 (see CLUES_RULE): null in the regulars strip.
  clues: StoryClues | null;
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
  // Complete: a poll that read the feed to the end of what is new, with nothing failed, started
  // after the day settled. A poll that failed part-way is caught up by the next finished one.
  const settled = new Date(end.getTime() + SETTLE_MS);
  const polls = await db.polls(conn, db.iso(new Date(start.getTime() - 86_400_000)));
  const clean = polls.find((p) => !p.note && db.parse(p.started_at) >= settled);
  if (!clean) {
    throw new NotReady(`latest poll started at ${latest ?? "None"}; need one that finished cleanly, started after ${db.iso(settled)}`);
  }
  // A poll that read as far as it may leaves a hole if it did not read back to where the finished
  // poll before it is sure to have seen everything: that poll's start less SETTLE_MS, the most a
  // pool takes to be listed. The pools missing were created between there and where the reading
  // stopped, and listed before the poll began.
  // The feed is sorted by creation time, so a later poll reads every pool listed by then that was
  // created after the oldest it read: for a clean poll, after its cutoff (the finished poll before
  // it began, less RESCAN_MARGIN_MS; see poll()); for one that read as far as it may, after its
  // read-back. One that reaches below the hole's part in the day fills it.
  const reads: { at: string; from: number }[] = []; // each finished poll, and how far back it read for certain
  let before: string | null = null;
  for (const p of polls) {
    if (!UNFINISHED.test(p.note ?? "")) {
      const back = NO_OVERLAP.test(p.note ?? "") ? db.parse(READ_BACK.exec(p.note!)?.[1] ?? p.started_at).getTime() : null;
      reads.push({ at: p.started_at, from: back ?? (before === null ? -Infinity : db.parse(before).getTime() - RESCAN_MARGIN_MS) });
      before = p.started_at;
    }
  }
  before = null;
  for (const p of polls) {
    if (NO_OVERLAP.test(p.note ?? "")) {
      const back = db.parse(READ_BACK.exec(p.note!)?.[1] ?? p.started_at).getTime();
      const seen = before === null ? -Infinity : db.parse(before).getTime() - SETTLE_MS;
      const low = Math.max(seen, start.getTime()); // where the hole starts in this day
      if (back > seen && back > start.getTime() && seen < end.getTime() && !reads.some((r) => r.at > p.started_at && r.from <= low)) {
        throw new NotReady(`collection has a hole: the poll at ${p.started_at} read back to ${db.iso(new Date(back))}, not to the poll at ${before ?? "None"}, and no later poll read back past it`);
      }
    }
    if (!UNFINISHED.test(p.note ?? "")) before = p.started_at;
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
  "a story whose name has one appears on the front page only when the first news headline chosen for it, the one " +
  "printed with it, reports a death, the check that it is about a public figure; such a story never stands in the " +
  "regulars strip, which prints no headlines, and such names are left out of the most-copied name. Self-harm " +
  "terms stay blocked";

/** The front page: the top stories whose name prints as a theme, split into the list and the
 * regulars ranked among them (see COMPARE_RULE). A story whose name has a death word appears
 * only when its first chosen headline, the one every story row prints, reports a death; so
 * never in the regulars strip, which prints no headlines. dropped: the ids of stories a web
 * search found sensitive (db.droppedStories), never shown. */
export function frontPage<T extends { theme: string | null; root_key: string; word: string | null }>(
  stories: T[], keep: number, blocklist: Blocklist, links: Map<string, db.NewsRow[]>, earlier: Earlier[],
  dropped: Set<string>,
): { front: T[]; regulars: T[] } {
  const death = deathWords(blocklist);
  const front: T[] = [];
  const regulars: T[] = [];
  for (const s of stories) {
    if (front.length >= keep) break;
    if (dropped.has(storyId(s))) continue;
    if (!s.theme || !(death.hit(s.theme) === null || reportsDeath((links.get(s.root_key) ?? []).slice(0, 1), blocklist))) continue;
    if (daysRunning(storyId(s), earlier) < REGULAR_DAYS) front.push(s);
    else if (regulars.length < REGULARS_SHOWN && death.hit(s.theme) === null) regulars.push(s);
  }
  return { front, regulars };
}

export const reportsDeath = (news: { title: string }[], blocklist: Blocklist) =>
  news.some((n) => deathWords(blocklist).hit(n.title) !== null);

/** keep must be a whole number of stories, at least 1. */
export function checkKeep(keep: number): number {
  if (!Number.isInteger(keep) || keep < 1 || keep > 100) throw new RangeError(`stories kept must be a whole number from 1 to 100, not ${keep}`);
  return keep;
}

/** The stories that could reach the front page or its regulars strip, in rank order: enough
 * that keep of them have no death word and are not regulars, so whatever the news choice,
 * every story shown was offered. */
export function frontPageCandidates<T extends { theme: string | null; root_key: string; word: string | null }>(
  stories: T[], keep: number, blocklist: Blocklist, earlier: Earlier[], dropped: Set<string>,
): T[] {
  const death = deathWords(blocklist);
  const out: T[] = [];
  let plain = 0;
  let regulars = 0;
  for (const s of stories) {
    if (plain >= keep) break;
    if (!s.theme || dropped.has(storyId(s))) continue;
    const sure = death.hit(s.theme) === null;
    if (daysRunning(storyId(s), earlier) < REGULAR_DAYS) {
      out.push(s);
      if (sure) plain++;
    } else if (sure && regulars < REGULARS_SHOWN) {
      out.push(s);
      regulars++;
    }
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
  const [mcName, mcTokens] = group.mostCopied(kept.filter((t) => death.hit(t.name) === null));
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
      most_copied: { name: mcName, count: mcTokens.length },
    },
    filtered: { blocklisted: blocked.length, nsfw, unnamed: unnamed.length },
    mostCopied: mcTokens,
  };
}

/** The UTC hour with the most of these launches, the earlier on a tie, and its count. */
export function busiestHour(times: Date[]): { hour: number; tokens: number } {
  const hours = new Array<number>(24).fill(0);
  for (const t of times) hours[t.getUTCHours()]++;
  const tokens = Math.max(...hours);
  return { hour: hours.indexOf(tokens), tokens };
}

export const NAMES_RULE =
  `a front-page story of more than one name prints its ${FRONT_NAMES} most common names with their counts, ` +
  "leaving out any name with a death word";

/** The names printed with a story on the front page (see NAMES_RULE). */
export function frontNames(variants: Variant[], blocklist: Blocklist): Variant[] {
  if (variants.length < 2) return [];
  const death = deathWords(blocklist);
  return variants.filter((v) => death.hit(v.example) === null).slice(0, FRONT_NAMES);
}

export function storyJson(
  s: Story<Kept>, rank: number, blocklist: Blocklist, news: db.NewsRow[] = [], earlier: Earlier[] = [], images: StoryImage[] = [],
  clues: StoryClues | null = null,
): StoryJson {
  const id = storyId(s);
  const before = earlier[0]?.counts.get(id);
  const first = s.tokens[0].launched;
  const last = s.tokens[s.tokens.length - 1].launched;
  const minutes = headline.windowMinutes(first, last);
  const half = headline.halfWindow(s.tokens.map((t) => t.launched));
  return {
    rank,
    id,
    word: s.word,
    theme: s.theme,
    count: s.count,
    first_launch: db.iso(first),
    last_launch: db.iso(last),
    window_minutes: minutes,
    half_start: db.iso(half.start),
    half_end: db.iso(half.end),
    half_window_minutes: half.minutes,
    headline: headline.write(s.count, s.theme, half.minutes),
    span80_seconds: s.span80_seconds,
    days_running: daysRunning(id, earlier),
    previous: before === undefined ? null : { covers: earlier[0].covers, count: before },
    busiest_hour: busiestHour(s.tokens.map((t) => t.launched)),
    variants: s.variants,
    names: frontNames(s.variants, blocklist),
    tokens: s.tokens.map((t) => ({
      mint: t.mint, name: t.name, symbol: t.symbol, launched_at: t.launched_at, dex: t.dex, pool: t.pool,
    })),
    news: news.map((n) => ({
      title: n.title, url: n.url, source: n.source_name, posted_at: n.posted_at,
      before_first_seconds: Math.round((first.getTime() - db.parse(n.posted_at).getTime()) / 1000),
    })),
    images,
    clues,
  };
}

function shape(
  day: Day, now: Date, rows: TokenRow[], a: Analysis, hour: [string, number], hourly: number[], keep: number,
  blocklist: Blocklist, coverage: [string | null, string | null], dex: Record<string, number>, coinIds: number,
  news: NewsChoice, earlier: Earlier[], followup: Followup | null, trendingRows: db.TrendingRow[], trendingChecks: Map<string, number | null>,
  pictures: Map<string, StoryImage[]>, clues: Map<string, StoryClues>, dropped: Set<string>,
) {
  const [earliest, firstLive] = coverage;
  const start = db.dayStart(day);
  const { front, regulars } = frontPage(a.stories, keep, blocklist, news.links, earlier, dropped);
  const droppedMints = new Set(a.stories.filter((s) => dropped.has(storyId(s))).flatMap((s) => s.tokens.map((t) => t.mint)));
  const stories = front.map((s, i) => storyJson(s, i + 1, blocklist, news.links.get(s.root_key), earlier, pictures.get(s.root_key), clues.get(s.root_key)));
  const regularsJson = regulars.map((s, i) => storyJson(s, front.length + i + 1, blocklist, news.links.get(s.root_key), earlier));
  return {
    schema: SCHEMA,
    covers: day,
    edition_date: db.addDays(day, 1),
    edition_number: db.daysBetween(day, FIRST_EDITION_DAY) + 1,
    backfilled: firstLive === null || db.parse(firstLive) > start,
    generated_at: db.iso(now),
    attribution: ATTRIBUTION,
    numbers: {
      tokens_seen: rows.length,
      ...a.numbers,
      // The numbers box prints the most-copied name alone: never one from a story kept off as sensitive.
      ...(a.mostCopied.some((t) => droppedMints.has(t.mint)) ? { most_copied: { name: null, count: 0 } } : {}),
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
      headline_window: HEADLINE_RULE,
      compare: COMPARE_RULE,
      followup: FOLLOWUP_RULE,
      names: NAMES_RULE,
      trending: TRENDING_RULE,
      images: IMAGES_RULE,
      clues: CLUES_RULE,
    },
    // The earlier days whose saved story counts this edition was compared with, nearest first.
    compared: earlier.map((e) => e.covers),
    followup,
    trending: trending(trendingRows, new Set(rows.map((r) => r.mint)), a.kept, blocklist, trendingChecks, sensitiveKeys(a.stories, dropped), [...stories, ...regularsJson]),
    // Front page (see frontPage). Every story still counts in numbers.
    stories,
    regulars: regularsJson,
  };
}

export const HEADLINE_RULE =
  "the time in a headline is the shortest span that holds half of the story's tokens, half rounded up, " +
  "rounded up to the minute";

/** A token of the follow-up that had a pool above the threshold. name and symbol are null
 * when they no longer pass the blocklist or is_nsfw. */
export interface Held {
  position: number; // in its story's launch order, 1 the first launched
  mint: string;
  name: string | null;
  symbol: string | null;
  launched_at: string;
  pool: string;
}

export interface FollowupStory {
  rank: number; // in the edition before
  theme: string | null; // null, with the headline, for a story withheld (see FOLLOWUP_RULE)
  headline: string | null;
  tokens: number;
  tokens_with_pool_over: number;
  held: Held[];
}

/** The follow-up box (see FOLLOWUP_RULE). Schema 10; up to schema 9 it followed the lead
 * alone, with theme, headline, tokens and tokens_with_pool_over at the top. */
export interface Followup {
  covers: Day;
  edition_date: string;
  edition_number: number;
  pools_checked: number;
  threshold_usd: number;
  checked_at: string;
  stories: FollowupStory[];
}

/** The completed follow-up saved for this day, or null. */
export async function readFollowup(conn: Db, day: Day, blocklist: Blocklist): Promise<Followup | null> {
  const f = await db.followup(conn, day);
  if (!f?.completed_at) return null;
  const about = await db.editionRow(conn, f.about);
  if (!about) return null;
  const stories = await db.followupStories(conn, day);
  if (!stories.length) return null; // checked before the follow-up took every story
  const [pools] = await db.followupCounts(conn, day, FOLLOWUP_USD);
  const held = await db.followupHeld(conn, day, FOLLOWUP_USD);
  const dropped = await db.droppedStories(conn, day);
  const names = namesBlocklist(blocklist);
  const checks = await db.nsfwChecks(conn, held.map((h) => [h.name ?? "", h.symbol ?? ""]));
  // The follow-up page prints no news, so a name with a death word is withheld too.
  const shown = (h: db.HeldRow) => checks.get(db.pairKey(h.name, h.symbol)) === 0 && blocklist.hit(h.name ?? "", h.symbol ?? "") === null;
  return {
    covers: f.about,
    edition_date: about.edition_date,
    edition_number: about.edition_number,
    pools_checked: pools,
    threshold_usd: FOLLOWUP_USD,
    checked_at: f.completed_at,
    stories: stories.map((s) => {
      const mine = held.filter((h) => h.rank === s.rank);
      const withheld = dropped.has(s.story_id) || names.hit(s.theme) !== null;
      return {
        rank: s.rank, theme: withheld ? null : s.theme, headline: withheld ? null : s.headline, tokens: s.tokens, tokens_with_pool_over: mine.length,
        held: mine.map((h) => ({
          position: h.position, mint: h.mint, name: !withheld && shown(h) ? h.name : null, symbol: !withheld && shown(h) ? h.symbol : null,
          launched_at: h.launched_at, pool: h.pool,
        })),
      };
    }),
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
  const earlier = await earlierDays(conn, day);
  const followup = await readFollowup(conn, day, blocklist);
  // The front page's image strips, from the images the publisher has looked at.
  const pictures = new Map<string, StoryImage[]>();
  const checks = await db.storyChecks(conn, day);
  const listed = await db.listedChecks(conn, day);
  const dropped = await db.droppedStories(conn, day);
  const { front } = frontPage(a.stories, keep, blocklist, links, earlier, dropped);
  const urls = await db.imageUrls(conn, front.flatMap((s) => s.tokens.map((t) => t.mint)));
  for (const s of front) {
    const candidates = imageCandidates(s.tokens, urls);
    pictures.set(s.root_key, storyImages(candidates, await db.imageChecks(conn, candidates)));
  }
  // R24: the front page's clues, from the links the publisher has looked up.
  const linked = await db.tokenLinks(conn, front.flatMap((s) => lookupMints(s.tokens)));
  const accounts = await db.xAccounts(conn, linkedHandles(linked.values()));
  const shown = front.flatMap((s) => postsToVerify(s.tokens, linked, accounts));
  const authors = await db.xPosts(conn, shown);
  // A display name prints only when the account was judged with it.
  const judgedNames = await db.xAccountNames(conn, [...accounts.keys()]);
  const names = new Map([...(await db.xPostNames(conn, shown))].filter(([id, name]) => {
    const author = authors.get(id);
    return name !== null && author != null && (judgedNames.get(author) ?? []).includes(name);
  }));
  const spelt = new Map(front.map((s) => [s.root_key, spellings(s.theme, namePairs(s.tokens)[0], rows)]));
  const spellChecks = await db.nsfwChecks(conn, [...spelt.values()].flatMap((sp) => sp?.groups.map(({ first: t }): [string, string] => [t.name ?? "", t.symbol ?? ""]) ?? []));
  const clues = new Map(front.map((s) => [s.root_key, storyClues(s.tokens, linked, accounts, authors, blocklist, db.dayBounds(day)[1], names,
    checks.get(s.root_key), listed.get(s.root_key), spelledClue(spelt.get(s.root_key) ?? null, spellChecks, blocklist))]));
  const trendRows = await db.trending(conn, day);
  const edition = shape(day, now ?? new Date(), rows, a, hour, hourly, keep, blocklist, [earliest, firstLive], dex, coinIds, news, earlier, followup, trendRows, await db.nsfwChecks(conn, trendRows.map((r) => [r.name, r.symbol ?? ""])), pictures, clues, dropped);
  return [edition, a];
}
