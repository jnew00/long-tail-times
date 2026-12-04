/** The daily publish job, one step per run: anchor editions still waiting for a memo, then
 * take the oldest unpublished complete day through the is_nsfw checks, the news choice, the
 * build and the validator, store its JSON in R2 and its row in D1, and anchor it. Every run
 * starts from what the database holds, so a run that stops part-way is finished by the next. */
import type { Db } from "../db/types.ts";
import { sha256Hex, type Blocklist } from "../builder/blocklist.ts";
import * as db from "../builder/db.ts";
import { FIRST_EDITION_DAY, FRONT_PAGE_STORIES, NotReady, build, checkKeep, checkReady } from "../builder/edition.ts";
import { validate } from "../builder/validate.ts";
import type { Api, Options } from "../collector/feed.ts";
import { pickNews, type Ask } from "../news/pick.ts";
import { bodyKey } from "../site/data.ts";
import { check, unchecked } from "./nsfw.ts";
import { anchor, memoText, type Rpc, type Signer } from "./solana.ts";

const LEASE_MS = 14 * 60_000; // a scheduled run lasts at most 15 minutes
const NSFW_PER_RUN = 1500; // token info calls per run, about 4 minutes at 3 at a time
const NEWS_GRACE_MS = 3 * 3600_000; // after the day ends, keep retrying a failed news choice this long

/** Where edition bodies go: R2Bucket satisfies this. */
export interface Store {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(key: string, value: string, options: { onlyIf: Headers; httpMetadata: { contentType: string } }): Promise<unknown>;
}

export interface Deps {
  db: Db;
  store: Store;
  blocklist: Blocklist;
  cg: Api | null; // CoinGecko, for is_nsfw
  ask: Ask | null; // the news choice; null publishes without news
  solana: { rpc: Rpc; signer: Signer; sleep?: (ms: number) => Promise<void> } | null; // null leaves editions unanchored
  dryRun: boolean; // do everything but write the edition and its memo
  keep?: number;
  from?: db.Day; // the first day to publish when there are no editions yet
  now?: () => Date;
  log?: (line: string) => void;
  fetchOptions?: Options;
}

async function acquire(conn: Db, holder: string, now: Date): Promise<boolean> {
  const r = await conn.prepare(
    "INSERT INTO lease (name, holder, until) VALUES ('publish', ?, ?) " +
    "ON CONFLICT(name) DO UPDATE SET holder = excluded.holder, until = excluded.until WHERE lease.until < ?",
  ).bind(holder, db.iso(new Date(now.getTime() + LEASE_MS)), db.iso(now)).run();
  return r.meta.changes > 0;
}

const release = (conn: Db, holder: string) =>
  conn.prepare("UPDATE lease SET until = '' WHERE name = 'publish' AND holder = ?").bind(holder).run();

/** The day after the latest edition (or the first day), if it has ended. */
async function nextDay(conn: Db, now: Date, from: db.Day): Promise<db.Day | null> {
  const row = await conn.prepare("SELECT MAX(covers) AS last FROM editions").first<{ last: string | null }>();
  const day = row?.last ? db.addDays(row.last, 1) : from;
  return db.parse(db.dayBounds(day)[1]) <= now ? day : null;
}

/** Send the memo for editions without a signature, oldest first. Failures wait for the next run. */
async function anchorPending(d: Deps, log: (l: string) => void): Promise<void> {
  if (!d.solana || d.dryRun) return;
  const { results } = await d.db.prepare(
    "SELECT covers, edition_date, edition_number, sha256 FROM editions WHERE signature IS NULL ORDER BY covers LIMIT 3",
  ).all<{ covers: string; edition_date: string; edition_number: number; sha256: string }>();
  for (const e of results) {
    try {
      const signature = await anchor(d.solana.rpc, d.solana.signer, memoText(e.edition_number, e.edition_date, e.sha256), { sleep: d.solana.sleep });
      if (!signature) {
        log(`anchor: No. ${e.edition_number} sent, not confirmed yet`);
        continue;
      }
      await d.db.prepare("UPDATE editions SET signature = ? WHERE covers = ? AND signature IS NULL").bind(signature, e.covers).run();
      log(`anchor: No. ${e.edition_number} in ${signature}`);
    } catch (err) {
      log(`anchor: No. ${e.edition_number} failed: ${(err as Error).message}`);
    }
  }
}

/** One run. Returns a line saying what it did or what it waits for. */
export async function runOnce(d: Deps): Promise<string> {
  const now = d.now?.() ?? new Date();
  const log = d.log ?? console.log;
  const keep = checkKeep(d.keep ?? FRONT_PAGE_STORIES);
  const holder = crypto.randomUUID();
  if (!(await acquire(d.db, holder, now))) return "skipped: another run holds the lease";
  try {
    await anchorPending(d, log);
    const day = await nextDay(d.db, now, d.from ?? FIRST_EDITION_DAY);
    if (!day) return "up to date";
    try {
      await checkReady(d.db, day);
    } catch (e) {
      if (e instanceof NotReady) return `${day}: waiting (${e.message})`;
      throw e;
    }

    // is_nsfw for every token that could be shown. A flag can move other stories up, so
    // check again until nothing that could be shown is unchecked.
    let budget = NSFW_PER_RUN;
    for (;;) {
      const todo = await unchecked(d.db, day, d.blocklist, keep);
      if (!todo.length) break;
      if (!d.cg) return `${day}: ${todo.length} names to check for is_nsfw, but no CoinGecko key`;
      if (budget <= 0) return `${day}: ${todo.length} names left to check for is_nsfw next run`;
      const batch = todo.slice(0, budget);
      budget -= batch.length;
      const [saved, failed] = await check(d.db, d.cg, batch, { ...d.fetchOptions, now: () => d.now?.() ?? new Date() });
      log(`${day}: is_nsfw checked for ${saved} names${failed ? `, ${failed} failed` : ""}`);
      if (saved === 0) return `${day}: is_nsfw checks are failing; next run tries again`;
    }

    // The news choice, once per day; past the grace period a failing model is skipped.
    const pick = await db.newsPick(d.db, day);
    if (!pick || pick.stories_kept !== keep) {
      let chosen = false;
      if (d.ask) {
        try {
          const r = await pickNews(d.db, day, d.blocklist, d.ask, keep, now);
          log(`${day}: news chosen by ${r.model} for ${r.links.length} stories`);
          chosen = true;
        } catch (e) {
          if (now.getTime() < db.parse(db.dayBounds(day)[1]).getTime() + NEWS_GRACE_MS) {
            return `${day}: news choice failed (${(e as Error).message}); next run tries again`;
          }
          log(`${day}: news choice failed again (${(e as Error).message}); publishing without news`);
        }
      }
      if (!chosen && pick) {
        await d.db.batch([
          d.db.prepare("DELETE FROM news_links WHERE covers = ?").bind(day),
          d.db.prepare("DELETE FROM news_picks WHERE covers = ?").bind(day),
        ]);
      }
    }

    const [edition] = await build(d.db, day, d.blocklist, keep, now);
    const problems = await validate(d.db, edition, d.blocklist, keep, true);
    if (problems.length) {
      for (const p of problems.slice(0, 20)) log(`${day}: ${p}`);
      return `${day}: validation failed with ${problems.length} problems; nothing published`;
    }
    edition.validation = { passed: true, checked_at: db.iso(now) };
    const body = JSON.stringify(edition, null, 2) + "\n";
    const label = `No. ${edition.edition_number} (${day})`;
    if (d.dryRun) {
      for (const s of edition.stories) log(`  ${s.rank}. ${s.headline}${s.news.length ? ` [${s.news.length} news]` : ""}`);
      return `dry run: ${label} passed the validator, sha256 ${await sha256Hex(body)}; nothing written`;
    }

    // R2 first, then the row the site reads. If an earlier run stored a body but stopped
    // before the row, publish that body, after checking it the same way.
    const key = bodyKey(edition.edition_date);
    let published = body;
    const put = await d.store.put(key, body, {
      onlyIf: new Headers({ "If-None-Match": "*" }),
      httpMetadata: { contentType: "application/json; charset=utf-8" },
    });
    if (put === null) {
      published = (await (await d.store.get(key))?.text()) ?? "";
      const again = await validate(d.db, JSON.parse(published), d.blocklist, keep, true);
      if (again.length) throw new Error(`${key} already holds a body that fails the validator: ${again[0]}`);
      log(`${day}: R2 already held ${key}; publishing that body`);
    }
    const sha = await sha256Hex(published);
    const kept = JSON.parse(published);
    await d.db.prepare("INSERT INTO editions (covers, edition_date, edition_number, lead, sha256, signature, published_at) VALUES (?,?,?,?,?,NULL,?)")
      .bind(day, kept.edition_date, kept.edition_number, kept.stories[0]?.headline ?? null, sha, db.iso(now)).run();
    log(`${day}: published ${label}, sha256 ${sha}`);
    await anchorPending(d, log);
    return `published ${label}`;
  } finally {
    await release(d.db, holder);
  }
}
