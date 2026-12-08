/** Reads for the builder, through the D1-shaped Db interface (D1 in a Worker, node:sqlite
 * locally). Each read is one statement fetched in full. */
import type { Db, Value } from "../db/types.ts";
import { ValueError, int } from "./py.ts";
import { RE_DECIMAL, cmp } from "./unicode.ts";

/** D1 binds at most 100 parameters per statement; story_stats adds the two day bounds. */
export const CHUNK = 98;

const TOKEN_COLUMNS =
  "mint, name, symbol, first_pool_created_at AS launched_at, first_dex AS dex, " +
  "first_pool_address AS pool, coingecko_coin_id";

export interface TokenRow {
  mint: string;
  name: string | null;
  symbol: string | null;
  launched_at: string;
  dex: string | null;
  pool: string | null;
  coingecko_coin_id: string | null;
}

/** A covered UTC day, as YYYY-MM-DD. */
export type Day = string;

/** strftime("%Y-%m-%dT%H:%M:%SZ") in UTC. */
export function iso(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getUTCFullYear(), 4)}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}` +
    `T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}Z`;
}

function utc(y: number, m: number, d: number, hh = 0, mm = 0, ss = 0): Date {
  if (y < 1 || y > 9999) throw new ValueError(`year ${y} is out of range`);
  if (hh > 23 || mm > 59 || ss > 59) throw new ValueError("time out of range");
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  t.setUTCHours(hh, mm, ss, 0);
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) throw new ValueError("day is out of range for month");
  return t;
}

// datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ"): _strptime's patterns, case-insensitive,
// with re's Unicode \d.
const D = RE_DECIMAL;
const STRPTIME = new RegExp(
  `^(${D}${D}${D}${D})-(1[0-2]|0[1-9]|[1-9])-(3[0-1]|[1-2]${D}|0[1-9]|[1-9]| [1-9])` +
    `T(2[0-3]|[0-1]${D}|${D}| ${D}):([0-5]${D}|${D}):(6[0-1]|[0-5]${D}|${D})Z`,
  "iu",
);

/** datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ") as UTC. Throws ValueError or TypeError. */
export function parse(ts: unknown): Date {
  if (typeof ts !== "string") throw new TypeError(`strptime() argument 1 must be str, not ${ts === null ? "None" : typeof ts}`);
  const m = STRPTIME.exec(ts);
  if (!m) throw new ValueError(`time data '${ts}' does not match format '%Y-%m-%dT%H:%M:%SZ'`);
  if (m[0].length !== ts.length) throw new ValueError(`unconverted data remains: ${ts.slice(m[0].length)}`);
  const [y, mo, d, hh, mm, ss] = m.slice(1).map(int);
  return utc(y, mo, d, hh, mm, ss);
}

/** date.fromisoformat for the YYYY-MM-DD and YYYYMMDD forms. Returns YYYY-MM-DD. */
export function parseDay(s: string): Day {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (!m) throw new ValueError(`Invalid isoformat string: '${s}'`);
  return iso(utc(Number(m[1]), Number(m[2]), Number(m[3]))).slice(0, 10);
}

export const dayStart = (day: Day) => parse(`${day}T00:00:00Z`);

export function addDays(day: Day, n: number): Day {
  return iso(new Date(dayStart(day).getTime() + n * 86_400_000)).slice(0, 10);
}

export const daysBetween = (a: Day, b: Day) => Math.round((dayStart(a).getTime() - dayStart(b).getTime()) / 86_400_000);

export function dayBounds(day: Day): [string, string] {
  const start = dayStart(day);
  return [iso(start), iso(new Date(start.getTime() + 86_400_000))];
}

async function all<T>(db: Db, sql: string, ...args: Value[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...args).all<T>()).results;
}

async function first<T>(db: Db, sql: string, ...args: Value[]): Promise<T | null> {
  return db.prepare(sql).bind(...args).first<T>();
}

const marks = (n: number) => Array(n).fill("?").join(",");

export function tokensForDay(db: Db, day: Day): Promise<TokenRow[]> {
  return all<TokenRow>(db,
    `SELECT ${TOKEN_COLUMNS} FROM tokens ` +
    "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? " +
    "ORDER BY first_pool_created_at, mint",
    ...dayBounds(day));
}

export async function tokensByMint(db: Db, mints: string[]): Promise<Map<string, TokenRow>> {
  const out = new Map<string, TokenRow>();
  for (let i = 0; i < mints.length; i += CHUNK) {
    const chunk = mints.slice(i, i + CHUNK);
    const rows = await all<TokenRow>(db, `SELECT ${TOKEN_COLUMNS} FROM tokens WHERE mint IN (${marks(chunk.length)})`, ...chunk);
    for (const r of rows) out.set(r.mint, r);
  }
  return out;
}

/** [count, first, last] for these mints within the day, straight from SQL. */
export async function storyStats(db: Db, day: Day, mints: string[]): Promise<[number, string | null, string | null]> {
  let count = 0;
  let lo: string | null = null;
  let hi: string | null = null;
  for (let i = 0; i < mints.length; i += CHUNK) {
    const chunk = mints.slice(i, i + CHUNK);
    const r = (await first<{ c: number; lo: string | null; hi: string | null }>(db,
      "SELECT COUNT(*) AS c, MIN(first_pool_created_at) AS lo, MAX(first_pool_created_at) AS hi FROM tokens " +
      "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? " +
      `AND mint IN (${marks(chunk.length)})`,
      ...dayBounds(day), ...chunk))!;
    count += r.c;
    if (r.lo && (lo === null || cmp(r.lo, lo) < 0)) lo = r.lo;
    if (r.hi && (hi === null || cmp(r.hi, hi) > 0)) hi = r.hi;
  }
  return [count, lo, hi];
}

export async function countForDay(db: Db, day: Day): Promise<number> {
  const r = await first<{ c: number }>(db,
    "SELECT COUNT(*) AS c FROM tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ?",
    ...dayBounds(day));
  return r!.c;
}

/** [hour "HH", tokens] with the most first pools; ties go to the earlier hour. */
export async function busiestHour(db: Db, day: Day): Promise<[string, number] | null> {
  const r = await first<{ h: string; c: number }>(db,
    "SELECT substr(first_pool_created_at, 12, 2) h, COUNT(*) c FROM tokens " +
    "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? " +
    "GROUP BY h ORDER BY c DESC, h LIMIT 1",
    ...dayBounds(day));
  return r ? [r.h, r.c] : null;
}

/** Tokens per UTC hour of the day among these mints, 24 counts from 00:00, straight from SQL. */
export async function hourlyForMints(db: Db, day: Day, mints: string[]): Promise<number[]> {
  const out = new Array<number>(24).fill(0);
  for (let i = 0; i < mints.length; i += CHUNK) {
    const chunk = mints.slice(i, i + CHUNK);
    const rows = await all<{ h: string; c: number }>(db,
      "SELECT substr(first_pool_created_at, 12, 2) h, COUNT(*) c FROM tokens " +
      "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? " +
      `AND mint IN (${marks(chunk.length)}) GROUP BY h`,
      ...dayBounds(day), ...chunk);
    for (const r of rows) out[Number(r.h)] += r.c;
  }
  return out;
}

/** Tokens per UTC hour of the day, 24 counts from 00:00. */
export async function hourlyCounts(db: Db, day: Day): Promise<number[]> {
  const rows = await all<{ h: string; c: number }>(db,
    "SELECT substr(first_pool_created_at, 12, 2) h, COUNT(*) c FROM tokens " +
    "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? GROUP BY h",
    ...dayBounds(day));
  const out = new Array<number>(24).fill(0);
  for (const r of rows) out[Number(r.h)] = r.c;
  return out;
}

export async function firstDexCounts(db: Db, day: Day): Promise<Record<string, number>> {
  const rows = await all<{ dex: string; c: number }>(db,
    "SELECT COALESCE(first_dex, 'unknown') AS dex, COUNT(*) c FROM tokens " +
    "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? " +
    "GROUP BY 1 ORDER BY c DESC, 1",
    ...dayBounds(day));
  return Object.fromEntries(rows.map((r) => [r.dex, r.c]));
}

export async function withCoinId(db: Db, day: Day): Promise<number> {
  const r = await first<{ c: number }>(db,
    "SELECT COUNT(*) AS c FROM tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ? " +
    "AND coingecko_coin_id IS NOT NULL AND coingecko_coin_id <> ''",
    ...dayBounds(day));
  return r!.c;
}

/** [earliest first pool in tokens, first live poll start, latest poll start]. */
export async function coverage(db: Db): Promise<[string | null, string | null, string | null]> {
  const e = await first<{ earliest: string | null }>(db, "SELECT MIN(first_pool_created_at) AS earliest FROM tokens");
  const p = await first<{ first_live: string | null; latest: string | null }>(db,
    "SELECT MIN(CASE WHEN kind = 'poll' THEN started_at END) AS first_live, MAX(started_at) AS latest FROM polls");
  return [e!.earliest, p!.first_live, p!.latest];
}

export interface PollRow {
  started_at: string;
  note: string | null;
}

/** The pools polls started since from, oldest first. */
export function polls(db: Db, from: string): Promise<PollRow[]> {
  return all<PollRow>(db, "SELECT started_at, note FROM polls WHERE kind = 'poll' AND started_at >= ? ORDER BY started_at", from);
}

export const NEWS_LOOKBACK_HOURS = 72;

export interface NewsRow {
  url: string;
  title: string;
  source_name: string | null;
  posted_at: string;
}

/** Saved headlines posted in the NEWS_LOOKBACK_HOURS before the covered day ends. */
export function newsForDay(db: Db, day: Day): Promise<NewsRow[]> {
  const end = dayBounds(day)[1];
  const from = iso(new Date(parse(end).getTime() - NEWS_LOOKBACK_HOURS * 3_600_000));
  return all<NewsRow>(db,
    "SELECT url, title, source_name, posted_at FROM news WHERE posted_at >= ? AND posted_at < ? ORDER BY posted_at, url",
    from, end);
}

/** The headlines chosen for the day's stories, in story order. */
export function newsLinks(db: Db, day: Day): Promise<(NewsRow & { story_key: string; position: number })[]> {
  return all(db,
    "SELECT l.story_key, l.position, n.url, n.title, n.source_name, n.posted_at " +
    "FROM news_links l JOIN news n ON n.url = l.url WHERE l.covers = ? ORDER BY l.story_key, l.position",
    day);
}

/** A token's name and symbol as one string: the unit CoinGecko's is_nsfw flag applies to. */
export const pairKey = (name: string | null, symbol: string | null) => `${name ?? ""}\u0000${symbol ?? ""}`;

/** Name and symbol pairs that are not shown: flagged is_nsfw, or with no info to check. until:
 * only the checks saved by then, as an edition published then was built with. */
export async function nsfwHidden(db: Db, until?: string): Promise<Set<string>> {
  const rows = until === undefined
    ? await all<{ name: string; symbol: string }>(db, "SELECT name, symbol FROM nsfw_checks WHERE is_nsfw IS NOT 0")
    : await all<{ name: string; symbol: string }>(db, "SELECT name, symbol FROM nsfw_checks WHERE is_nsfw IS NOT 0 AND checked_at <= ?", until);
  return new Set(rows.map((r) => pairKey(r.name, r.symbol)));
}

/** pairKey -> is_nsfw (0, 1 or null) for the pairs that have been checked. */
export async function nsfwChecks(db: Db, pairs: [string, string][]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const step = Math.floor(CHUNK / 2);
  for (let i = 0; i < pairs.length; i += step) {
    const chunk = pairs.slice(i, i + step);
    const rows = await all<{ name: string; symbol: string; is_nsfw: number | null }>(db,
      `SELECT name, symbol, is_nsfw FROM nsfw_checks WHERE (name, symbol) IN (VALUES ${chunk.map(() => "(?,?)").join(",")})`,
      ...chunk.flat());
    for (const r of rows) out.set(pairKey(r.name, r.symbol), r.is_nsfw);
  }
  return out;
}

/** mint -> image URL, for the tokens that have one. */
export async function imageUrls(db: Db, mints: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < mints.length; i += CHUNK) {
    const chunk = mints.slice(i, i + CHUNK);
    const rows = await all<{ mint: string; image_url: string }>(db,
      `SELECT mint, image_url FROM tokens WHERE mint IN (${marks(chunk.length)}) AND image_url IS NOT NULL AND image_url <> ''`, ...chunk);
    for (const r of rows) out.set(r.mint, r.image_url);
  }
  return out;
}

/** A token's image as the publisher saw it (see migrations/0011_image_checks.sql). */
export interface ImageCheck {
  ok: number | null;
  sha256: string | null;
}

/** mint -> its image check, for the tokens whose image has been looked at. */
export async function imageChecks(db: Db, mints: string[]): Promise<Map<string, ImageCheck>> {
  const out = new Map<string, ImageCheck>();
  for (let i = 0; i < mints.length; i += CHUNK) {
    const chunk = mints.slice(i, i + CHUNK);
    const rows = await all<ImageCheck & { mint: string }>(db,
      `SELECT mint, ok, sha256 FROM image_checks WHERE mint IN (${marks(chunk.length)})`, ...chunk);
    for (const r of rows) out.set(r.mint, { ok: r.ok, sha256: r.sha256 });
  }
  return out;
}

const WORDS_PER_STATEMENT = 2000;

/** The statements that save a day's word counts (R15), to batch with the edition row: a day has
 * about 12,000 words, so each statement takes a JSON object of word -> count, keeping a publish
 * run's queries few. A day with no words saves the empty word, which no search asks for, so
 * the day still reads as counted. */
export function wordCountStatements(db: Db, day: Day, counts: Map<string, number>) {
  const rows = counts.size ? [...counts] : [["", 0] as [string, number]];
  const statements = [];
  for (let i = 0; i < rows.length; i += WORDS_PER_STATEMENT) {
    const chunk = JSON.stringify(Object.fromEntries(rows.slice(i, i + WORDS_PER_STATEMENT)));
    statements.push(db.prepare("INSERT OR IGNORE INTO word_counts (covers, word, count) SELECT ?, key, value FROM json_each(?)").bind(day, chunk));
  }
  return statements;
}

/** Published days with no word counts saved, oldest first, with when each was published. */
export function uncountedDays(db: Db): Promise<{ covers: Day; published_at: string }[]> {
  return all(db,
    "SELECT covers, published_at FROM editions e WHERE NOT EXISTS (SELECT 1 FROM word_counts w WHERE w.covers = e.covers) ORDER BY covers");
}

/** story -> token count for one day's saved stories; empty when the day has none saved. */
export async function storyCounts(db: Db, day: Day): Promise<Map<string, number>> {
  const rows = await all<{ story: string; count: number }>(db, "SELECT story, count FROM story_counts WHERE covers = ?", day);
  return new Map(rows.map((r) => [r.story, r.count]));
}

/** Save a day's story counts. Rows already saved stand. */
export async function saveStoryCounts(db: Db, day: Day, counts: Map<string, number>): Promise<void> {
  const statements = storyCountStatements(db, day, counts);
  if (statements.length) await db.batch(statements);
}

/** The statements that save a day's story counts, to batch with the edition row. */
export function storyCountStatements(db: Db, day: Day, counts: Map<string, number>) {
  const rows = [...counts];
  const step = Math.floor(CHUNK / 3);
  const statements = [];
  for (let i = 0; i < rows.length; i += step) {
    const chunk = rows.slice(i, i + step);
    statements.push(db.prepare(`INSERT OR IGNORE INTO story_counts (covers, story, count) VALUES ${chunk.map(() => "(?,?,?)").join(",")}`)
      .bind(...chunk.flatMap(([story, count]) => [day, story, count])));
  }
  return statements;
}

export interface FollowupRow {
  about: Day;
  theme: string;
  headline: string;
  tokens: number;
  completed_at: string | null;
}

export function followup(db: Db, day: Day): Promise<FollowupRow | null> {
  return first(db, "SELECT about, theme, headline, tokens, completed_at FROM followups WHERE covers = ?", day);
}

/** What the follow-up checks found: [pools checked, tokens checked, tokens with a pool above usd, last check]. */
export async function followupCounts(db: Db, day: Day, usd: number): Promise<[number, number, number, string | null]> {
  const r = (await first<{ pools: number; tokens: number; last: string | null }>(db,
    "SELECT COUNT(*) AS pools, COUNT(DISTINCT mint) AS tokens, MAX(checked_at) AS last FROM followup_pools WHERE covers = ?", day))!;
  const over = (await first<{ c: number }>(db,
    "SELECT COUNT(DISTINCT mint) AS c FROM followup_pools WHERE covers = ? AND reserve_in_usd > ?", day, usd))!;
  return [r.pools, r.tokens, over.c, r.last];
}

export interface FollowupStoryRow {
  rank: number;
  story_id: string;
  theme: string;
  headline: string;
  tokens: number;
}

/** The stories this day's follow-up looks at again, in their rank in the edition before. */
export function followupStories(db: Db, day: Day): Promise<FollowupStoryRow[]> {
  return all(db, "SELECT rank, story_id, theme, headline, tokens FROM followup_stories WHERE covers = ? ORDER BY rank", day);
}

export interface HeldRow {
  rank: number;
  position: number;
  mint: string;
  name: string | null;
  symbol: string | null;
  launched_at: string;
  pool: string; // its pool with the most reserves
}

/** The follow-up's tokens with a pool above usd, by story rank and launch position. */
export function followupHeld(db: Db, day: Day, usd: number): Promise<HeldRow[]> {
  return all(db,
    "SELECT m.rank, m.position, m.mint, t.name, t.symbol, t.first_pool_created_at AS launched_at, " +
    "(SELECT f.pool_address FROM followup_pools f WHERE f.covers = m.covers AND f.mint = m.mint " +
    " ORDER BY f.reserve_in_usd DESC, f.pool_address LIMIT 1) AS pool " +
    "FROM followup_members m JOIN tokens t ON t.mint = m.mint WHERE m.covers = ? AND EXISTS " +
    "(SELECT 1 FROM followup_pools f WHERE f.covers = m.covers AND f.mint = m.mint AND f.reserve_in_usd > ?) " +
    "ORDER BY m.rank, m.position", day, usd);
}

/** The published edition for a covered day: its date, number and lead headline. */
export function editionRow(db: Db, day: Day): Promise<{ edition_date: string; edition_number: number; lead: string | null } | null> {
  return first(db, "SELECT edition_date, edition_number, lead FROM editions WHERE covers = ?", day);
}

export function newsPick(db: Db, day: Day): Promise<{ chosen_by: string; chosen_at: string; stories_kept: number | null } | null> {
  return first(db, "SELECT chosen_by, chosen_at, stories_kept FROM news_picks WHERE covers = ?", day);
}

export async function newsByUrl(db: Db, urls: string[]): Promise<Map<string, NewsRow>> {
  const out = new Map<string, NewsRow>();
  for (let i = 0; i < urls.length; i += CHUNK) {
    const chunk = urls.slice(i, i + CHUNK);
    for (const r of await all<NewsRow>(db,
      `SELECT url, title, source_name, posted_at FROM news WHERE url IN (${marks(chunk.length)})`, ...chunk)) {
      out.set(r.url, r);
    }
  }
  return out;
}

export interface TrendingRow {
  rank: number;
  mint: string;
  name: string;
  symbol: string | null;
  taken_at: string;
}

/** The trending Solana tokens saved for a covered day, in GeckoTerminal's order. */
export async function trending(db: Db, day: Day): Promise<TrendingRow[]> {
  const { results } = await db.prepare("SELECT rank, mint, name, symbol, taken_at FROM solana_trending WHERE covers = ? ORDER BY rank")
    .bind(day).all<TrendingRow>();
  return results;
}

/** A token's links as CoinGecko's token info gave them (see migrations/0016_clues.sql). */
export interface TokenLinks {
  twitter: string | null;
  websites: string; // a JSON array
}

/** mint -> its saved links, for the tokens whose links were looked up. */
export async function tokenLinks(db: Db, mints: string[]): Promise<Map<string, TokenLinks>> {
  const out = new Map<string, TokenLinks>();
  for (let i = 0; i < mints.length; i += CHUNK) {
    const chunk = mints.slice(i, i + CHUNK);
    const rows = await all<TokenLinks & { mint: string }>(db,
      `SELECT mint, twitter, websites FROM token_links WHERE mint IN (${marks(chunk.length)})`, ...chunk);
    for (const r of rows) out.set(r.mint, { twitter: r.twitter, websites: r.websites });
  }
  return out;
}

/** lowercase handle -> 1 (may be named) or 0, for the X accounts judged. */
export async function xAccounts(db: Db, handles: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < handles.length; i += CHUNK) {
    const chunk = handles.slice(i, i + CHUNK);
    const rows = await all<{ handle: string; public: number }>(db,
      `SELECT handle, public FROM x_accounts WHERE handle IN (${marks(chunk.length)})`, ...chunk);
    for (const r of rows) out.set(r.handle, r.public);
  }
  return out;
}

/** id -> the lowercase handle X gave as its author (null when X did not return it), for the posts checked. */
export async function xPosts(db: Db, ids: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const rows = await all<{ id: string; author: string | null }>(db,
      `SELECT id, author FROM x_posts WHERE id IN (${marks(chunk.length)})`, ...chunk);
    for (const r of rows) out.set(r.id, r.author);
  }
  return out;
}

/** id -> its author's display name on X (null when X gave none), for the posts checked. */
export async function xPostNames(db: Db, ids: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const rows = await all<{ id: string; name: string | null }>(db,
      `SELECT id, name FROM x_posts WHERE id IN (${marks(chunk.length)})`, ...chunk);
    for (const r of rows) out.set(r.id, r.name);
  }
  return out;
}

/** A web search for what a story's names refer to (see migrations/0017_story_checks.sql). */
export interface StoryCheck {
  story_id: string;
  theme: string;
  url: string | null;
  title: string | null;
  source: string | null;
  published: string | null;
  sensitive: number;
}

/** story key -> its web search, for the covered day's stories searched. */
export async function storyChecks(db: Db, day: Day): Promise<Map<string, StoryCheck>> {
  const rows = await all<StoryCheck & { story_key: string }>(db,
    "SELECT story_key, story_id, theme, url, title, source, published, sensitive FROM story_checks WHERE covers = ?", day);
  return new Map(rows.map(({ story_key, ...c }) => [story_key, c]));
}

/** Whether CoinGecko lists a coin with a story's name (see migrations/0018_listed_checks.sql). */
export interface ListedCheck {
  story_id: string;
  name: string | null; // the name and symbol searched
  symbol: string | null;
  coin_id: string | null;
  coin_name: string | null;
  coin_symbol: string | null;
  coin_rank: number | null;
  coin_mint: string | null;
}

/** story key -> its listed-coin check, for the covered day's stories checked. */
export async function listedChecks(db: Db, day: Day): Promise<Map<string, ListedCheck>> {
  const rows = await all<ListedCheck & { story_key: string }>(db,
    "SELECT story_key, story_id, name, symbol, coin_id, coin_name, coin_symbol, coin_rank, coin_mint FROM listed_checks WHERE covers = ?", day);
  return new Map(rows.map(({ story_key, ...c }) => [story_key, c]));
}

export const DROPPED_DAYS = 7; // a story found sensitive stays off the front page this many days after

/** The ids (storyId) of stories kept off the front page as sensitive: found so on the covered day
 * or the DROPPED_DAYS before it. */
export async function droppedStories(db: Db, day: Day): Promise<Set<string>> {
  const rows = await all<{ story_id: string }>(db,
    `SELECT DISTINCT story_id FROM story_checks WHERE sensitive = 1 AND covers BETWEEN date(?, '-${DROPPED_DAYS} days') AND ?`, day, day);
  return new Set(rows.map((r) => r.story_id));
}

/** lowercase handle -> the display names it was judged with, for the X accounts judged. */
export async function xAccountNames(db: Db, handles: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < handles.length; i += CHUNK) {
    const chunk = handles.slice(i, i + CHUNK);
    const rows = await all<{ handle: string; names: string | null }>(db,
      `SELECT handle, names FROM x_accounts WHERE handle IN (${marks(chunk.length)})`, ...chunk);
    for (const r of rows) {
      let names: unknown = [];
      try {
        names = JSON.parse(r.names ?? "[]");
      } catch {
        // judged before names were kept
      }
      out.set(r.handle, Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : []);
    }
  }
  return out;
}

/** Each exact name and symbol among the mints: its count, the UTC hours it launched in, and its
 * first token as "launch time mint", counted in SQL. */
export async function pairCounts(db: Db, mints: string[]): Promise<{ name: string | null; symbol: string | null; count: number; hours: number; first: string }[]> {
  const pairs = new Map<string, { name: string | null; symbol: string | null; count: number; hours: Set<string>; first: string }>();
  for (let i = 0; i < mints.length; i += CHUNK) {
    const chunk = mints.slice(i, i + CHUNK);
    const rows = await all<{ name: string | null; symbol: string | null; h: string; n: number; first: string }>(db,
      "SELECT name, symbol, substr(first_pool_created_at, 12, 2) AS h, COUNT(*) AS n, MIN(first_pool_created_at || ' ' || mint) AS first " +
      `FROM tokens WHERE mint IN (${marks(chunk.length)}) GROUP BY name, symbol, h`, ...chunk);
    for (const r of rows) {
      const k = JSON.stringify([r.name, r.symbol]);
      let p = pairs.get(k);
      if (!p) pairs.set(k, p = { name: r.name, symbol: r.symbol, count: 0, hours: new Set(), first: r.first });
      p.count += r.n;
      p.hours.add(r.h);
      if (r.first < p.first) p.first = r.first;
    }
  }
  return [...pairs.values()].map((p) => ({ name: p.name, symbol: p.symbol, count: p.count, hours: p.hours.size, first: p.first }));
}
