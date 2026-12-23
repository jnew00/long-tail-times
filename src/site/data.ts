/** Read published editions from D1. The site never calls CoinGecko. */
import type { Db } from "../db/types.ts";

export interface Token {
  mint: string;
  name: string | null;
  symbol: string | null;
  launched_at: string;
  dex: string | null;
  pool: string | null;
}

export interface Story {
  rank: number;
  word?: string | null; // set when the story is a theme: names sharing this word
  theme: string;
  count: number;
  first_launch: string;
  last_launch: string;
  window_minutes: number;
  headline: string;
  span80_seconds: number;
  // From No. 4: the shortest span holding half the tokens (the headline's time), and the
  // comparison with earlier days.
  half_start?: string;
  half_end?: string;
  half_window_minutes?: number;
  days_running?: number;
  previous?: { covers: string; count: number } | null;
  // From No. 4: the story's busiest UTC hour, and the names printed with it on the front page.
  busiest_hour?: { hour: number; tokens: number };
  variants: Variant[];
  names?: Variant[];
  tokens: Token[];
  news?: News[];
  // From No. 4: the strip of token images, each an 80-pixel PNG at /img/SHA256.png.
  images?: { mint: string; sha256: string }[];
  // R24, from schema 8: null in the regulars strip.
  clues?: Clues | null;
}

/** A front-page story's clues (src/builder/clues.ts). */
export interface Clues {
  looked_up: number;
  // From schema 9: the page a web search returned for what the names refer to.
  web?: { title: string; url: string; source: string; published: string | null } | null;
  // From schema 9: the coin CoinGecko already lists with the story's most common name and symbol.
  listed?: { id: string; name: string; symbol: string } | null;
  // From schema 9: for a story named for its own symbol, the day's names that spell it out.
  spelled?: { symbol: string; symbol_tokens: number; names: { name: string; symbol: string | null; pool: string | null; count: number }[] } | null;
  // Up to schema 8: names launched again and again, no longer shown.
  series?: { name: string | null; symbol: string | null; count: number; hours: number }[];
  x_posts: XPost[];
}

export interface XPost {
  handle: string;
  name?: string | null; // from schema 9
  id: string;
  url: string;
  posted_at: string;
  linked_by: number;
  first_link_at: string;
}

export interface Variant {
  key: string;
  count: number;
  example: string;
}

/** The story's busiest UTC hour and its count, the earlier hour on a tie. Editions before
 * No. 4 did not save it, so it is counted from the story's tokens. */
export function storyPeak(s: Story): { hour: number; tokens: number } {
  if (s.busiest_hour) return s.busiest_hour;
  const hours = storyHourly(s);
  const tokens = Math.max(...hours);
  return { hour: hours.indexOf(tokens), tokens };
}

/** The story's launches per UTC hour, 24 counts from 00:00, from its tokens. */
export function storyHourly(s: Story): number[] {
  const hours = new Array<number>(24).fill(0);
  for (const t of s.tokens) hours[Number(t.launched_at.slice(11, 13))]++;
  return hours;
}

/** The names printed with a story on the front page. Editions before No. 4 did not save them;
 * their first three names were checked by hand on 5 Dec and carry no death word. */
export const frontNames = (s: Story): Variant[] => s.names ?? (s.variants.length > 1 ? s.variants.slice(0, 3) : []);

/** A saved headline chosen for a story: the outlet's own words. */
export interface News {
  title: string;
  url: string;
  source: string | null;
  posted_at: string;
  before_first_seconds: number;
}

/** A token of the follow-up with a pool above the threshold; name and symbol null when withheld. */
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
  theme: string | null; // null, with the headline, for a story withheld that day
  headline: string | null;
  tokens: number;
  tokens_with_pool_over: number;
  held: Held[];
}

/** The stories of the edition before, looked up again a day later. Up to schema 9 only its
 * lead, in theme, headline, tokens and tokens_with_pool_over; from schema 10 every story. */
export interface Followup {
  covers: string;
  edition_date: string;
  edition_number: number;
  pools_checked: number;
  threshold_usd: number;
  checked_at: string;
  theme?: string;
  headline?: string;
  tokens?: number;
  tokens_with_pool_over?: number;
  stories?: FollowupStory[];
}

/** The trending Solana tokens beside the day's launches (from No. 7). */
export interface Trending {
  taken_at: string;
  tokens: { rank: number; mint: string; name: string; symbol: string | null; same_day: boolean; launched: number; story: number | null }[];
}

/** CoinGecko's most searched coins and categories beside the day's launches (Nos. 5 and 6). */
export interface Searched {
  taken_at: string;
  coins: { rank: number; id: string; name: string; symbol: string | null; launched: number; story: number | null }[];
  categories: { rank: number; name: string }[];
}

export interface Edition {
  covers: string;
  edition_date: string;
  edition_number: number;
  backfilled: boolean;
  generated_at: string;
  attribution: string;
  numbers: {
    tokens_seen: number;
    stories: number;
    tokens_in_stories: number;
    share_in_stories: number;
    most_copied: { name: string | null; count: number };
    busiest_hour_utc: { hour: number; tokens: number };
    hourly_utc?: number[]; // 24 counts from 00:00; editions before No. 4 lack it
  };
  filtered: { blocklisted: number; nsfw?: number; unnamed: number };
  method: {
    unit: string;
    min_story_tokens: number;
    near_exact: string;
    themes?: string;
    rank: string;
    news?: { rule: string; chosen_by: string; chosen_at: string } | null;
    death_names?: string;
    nsfw?: string;
    headline_window?: string;
    compare?: string;
    followup?: string;
    names?: string;
    searched?: string;
    trending?: string;
    images?: string;
    clues?: string;
    blocklist_sha256: string;
    collection_started: string;
    first_live_poll: string | null;
    first_dex: Record<string, number>;
    with_coingecko_coin_id: number;
  };
  stories: Story[];
  // From No. 4. compared: the earlier days the stories were compared with, nearest first.
  compared?: string[];
  followup?: Followup | null;
  searched?: Searched | null;
  trending?: Trending | null;
  regulars?: Story[];
}

/** Every story with a page: the front-page list, then the regulars. */
export const allStories = (e: Edition): Story[] => [...e.stories, ...(e.regulars ?? [])];

export interface Published {
  edition: Edition;
  body: string;
  sha256: string;
  signature: string | null;
  published_at: string;
  collectable?: boolean; // the site can mint copies of it (R13)
  freeDaily?: number; // copies a day the paper pays for, across editions
}

/** Where edition bodies live: R2Bucket satisfies this. */
export interface Store {
  get(key: string): Promise<{ text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> } | null>;
}

export const bodyKey = (editionDate: string) => `editions/${editionDate}.json`;

interface Row {
  edition_date: string;
  sha256: string;
  signature: string | null;
  published_at: string;
}

const COLUMNS = "edition_date, sha256, signature, published_at";

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The last few bodies read, by SHA-256, so a warm Worker does not fetch, hash and parse a
 * 2 MB body for every page. A body is kept only after it hashed to its key, and editions never
 * change, so a kept one is the body its row names. */
const KEPT = 3;
const kept = new Map<string, { edition: Edition; body: string }>();

/** Forget the kept bodies (tests that swap what storage holds). */
export const forget = () => kept.clear();

/** The body from R2, refused unless it hashes to the published SHA-256. */
async function load(store: Store, row: Row | null): Promise<Published | null> {
  if (!row) return null;
  let have = kept.get(row.sha256);
  if (have) kept.delete(row.sha256); // put back below as the newest
  else {
    const obj = await store.get(bodyKey(row.edition_date));
    if (!obj) throw new Error(`edition ${row.edition_date}: body missing from storage`);
    const body = await obj.text();
    if ((await sha256Hex(body)) !== row.sha256) throw new Error(`edition ${row.edition_date}: body does not match its SHA-256`);
    have = { edition: JSON.parse(body) as Edition, body };
  }
  kept.set(row.sha256, have);
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT) break;
    kept.delete(oldest);
  }
  return { ...have, sha256: row.sha256, signature: row.signature, published_at: row.published_at };
}

/** The last edition: the paper stopped publishing after it. */
export const FINAL = { edition_number: 21, edition_date: "2026-12-23" };

export async function latest(db: Db, store: Store): Promise<Published | null> {
  return load(store, await db.prepare(`SELECT ${COLUMNS} FROM editions ORDER BY covers DESC LIMIT 1`).first<Row>());
}

/** The latest edition and the one before it, from one query. */
export async function latestAround(db: Db, store: Store): Promise<{ p: Published; around: Around } | null> {
  const { results: [row, before] } = await db.prepare(`SELECT ${COLUMNS}, edition_number, lead FROM editions ORDER BY covers DESC LIMIT 2`).all<Row & ArchiveEntry>();
  const p = await load(store, row ?? null);
  if (!p) return null;
  const prev = before ? { edition_date: before.edition_date, edition_number: before.edition_number, lead: before.lead } : null;
  return { p, around: { prev, next: null } };
}

/** An edition by date and its neighbours, the lookups sent together. */
export async function byDateAround(db: Db, store: Store, editionDate: string): Promise<{ p: Published; around: Around } | null> {
  const [p, a] = await Promise.all([byDate(db, store, editionDate), around(db, editionDate)]);
  return p ? { p, around: a } : null;
}

export async function byDate(db: Db, store: Store, editionDate: string): Promise<Published | null> {
  return load(store, await db.prepare(`SELECT ${COLUMNS} FROM editions WHERE edition_date = ?`).bind(editionDate).first<Row>());
}

export interface ArchiveEntry {
  edition_date: string;
  edition_number: number;
  lead: string | null;
  covers?: string; // the UTC day it reports
}

/** The editions published either side of this one, by date. */
export interface Around {
  prev: ArchiveEntry | null;
  next: ArchiveEntry | null;
}

export async function around(db: Db, editionDate: string): Promise<Around> {
  const one = (sql: string) => db.prepare(`SELECT edition_date, edition_number, lead FROM editions ${sql} LIMIT 1`).bind(editionDate).first<ArchiveEntry>();
  const [prev, next] = await Promise.all([
    one("WHERE edition_date < ? ORDER BY edition_date DESC"),
    one("WHERE edition_date > ? ORDER BY edition_date ASC"),
  ]);
  return { prev: prev ?? null, next: next ?? null };
}

export async function archive(db: Db): Promise<ArchiveEntry[]> {
  const { results } = await db.prepare(
    "SELECT edition_date, edition_number, lead, covers FROM editions ORDER BY covers DESC",
  ).all<ArchiveEntry>();
  return results;
}

/** A word's count on one published day (R15); null when that day's words are not counted yet. */
export interface WordDay {
  covers: string;
  edition_date: string;
  edition_number: number;
  count: number | null;
}

export async function wordDays(db: Db, word: string): Promise<WordDay[]> {
  const { results } = await db.prepare(
    "SELECT e.covers, e.edition_date, e.edition_number, " +
    "(SELECT w.count FROM word_counts w WHERE w.covers = e.covers AND w.word = ?) AS count, " +
    "EXISTS (SELECT 1 FROM word_counts w WHERE w.covers = e.covers) AS counted " +
    "FROM editions e ORDER BY e.covers",
  ).bind(word).all<WordDay & { counted: number }>();
  return results.map(({ counted, ...r }) => ({ ...r, count: counted ? (r.count ?? 0) : null }));
}

export interface Correction {
  edition_date: string;
  what: string;
  noted_at: string;
}

export async function corrections(db: Db): Promise<Correction[]> {
  const { results } = await db.prepare(
    "SELECT edition_date, what, noted_at FROM corrections ORDER BY noted_at DESC, id DESC",
  ).all<Correction>();
  return results;
}
