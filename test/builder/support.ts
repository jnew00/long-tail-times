/** Shared test helpers: load the real-data fixture into SQLite with the D1 schema. */
import { readFileSync } from "node:fs";
import { Blocklist } from "../../src/builder/blocklist.ts";
import { BLOCKLIST } from "../../src/builder/cli.ts";
import { localDb } from "../../src/db/local.ts";

const ROOT = new URL("../../", import.meta.url);
const SCHEMA = ["0001_schema.sql", "0002_editions.sql", "0003_news.sql", "0004_news_links.sql", "0005_news_fixes.sql", "0006_nsfw_checks.sql", "0007_story_counts.sql", "0008_followups.sql", "0009_trending.sql", "0011_image_checks.sql", "0012_word_counts.sql", "0016_clues.sql", "0017_story_checks.sql", "0018_listed_checks.sql", "0019_solana_trending.sql", "0020_followup_stories.sql", "0021_posts.sql", "0022_followup_launched.sql"]
  .map((f) => readFileSync(new URL(`migrations/${f}`, ROOT), "utf8")).join("\n");
export const FIXTURE = new URL("tests/fixtures/tokens_2026-12-03.json", ROOT);
export const DAY = "2026-12-03";

type Row = Record<string, string | number | null>;

export const fixture = (): { tokens: Row[]; polls: Row[] } => JSON.parse(readFileSync(FIXTURE, "utf8"));

export type TestDb = ReturnType<typeof localDb>;

export async function loadInto(d: TestDb): Promise<TestDb> {
  const data = fixture();
  d.exec(SCHEMA);
  const insert = (table: string, r: Row) =>
    d.prepare(`INSERT INTO ${table} (${Object.keys(r).join(",")}) VALUES (${Object.keys(r).map(() => "?").join(",")})`)
      .bind(...Object.values(r));
  await d.batch([...data.tokens.map((t) => insert("tokens", t)), ...data.polls.map((p) => insert("polls", p))]);
  return d;
}

export const memoryDb = () => loadInto(localDb(":memory:"));

export async function fileDb(path: string): Promise<string> {
  (await loadInto(localDb(path))).close();
  return path;
}

export const loadBlocklist = () => Blocklist.fromText(readFileSync(BLOCKLIST, "utf8"));
