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
  variants: { key: string; count: number; example: string }[];
  tokens: Token[];
  news?: News[];
}

/** A saved headline chosen for a story: the outlet's own words. */
export interface News {
  title: string;
  url: string;
  source: string | null;
  posted_at: string;
  before_first_seconds: number;
}

/** The lead story of the edition before, looked up again a day later. */
export interface Followup {
  covers: string;
  edition_date: string;
  edition_number: number;
  theme: string;
  headline: string;
  tokens: number;
  pools_checked: number;
  tokens_with_pool_over: number;
  threshold_usd: number;
  checked_at: string;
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
}

/** Where edition bodies live: R2Bucket satisfies this. */
export interface Store {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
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

/** The body from R2, refused unless it hashes to the published SHA-256. */
async function load(store: Store, row: Row | null): Promise<Published | null> {
  if (!row) return null;
  const obj = await store.get(bodyKey(row.edition_date));
  if (!obj) throw new Error(`edition ${row.edition_date}: body missing from storage`);
  const body = await obj.text();
  if ((await sha256Hex(body)) !== row.sha256) throw new Error(`edition ${row.edition_date}: body does not match its SHA-256`);
  return { edition: JSON.parse(body) as Edition, body, sha256: row.sha256, signature: row.signature, published_at: row.published_at };
}

export async function latest(db: Db, store: Store): Promise<Published | null> {
  return load(store, await db.prepare(`SELECT ${COLUMNS} FROM editions ORDER BY covers DESC LIMIT 1`).first<Row>());
}

export async function byDate(db: Db, store: Store, editionDate: string): Promise<Published | null> {
  return load(store, await db.prepare(`SELECT ${COLUMNS} FROM editions WHERE edition_date = ?`).bind(editionDate).first<Row>());
}

export interface ArchiveEntry {
  edition_date: string;
  edition_number: number;
  lead: string | null;
}

export async function archive(db: Db): Promise<ArchiveEntry[]> {
  const { results } = await db.prepare(
    "SELECT edition_date, edition_number, lead FROM editions ORDER BY covers DESC",
  ).all<ArchiveEntry>();
  return results;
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
