/** The daily publish job, one step per run: anchor editions still waiting for a memo, then
 * take the oldest unpublished complete day through the is_nsfw checks, the news choice, the
 * follow-up checks, the build and the validator, store its JSON in R2 and its row in D1, and
 * anchor it. Every run
 * starts from what the database holds, so a run that stops part-way is finished by the next. */
import type { Db } from "../db/types.ts";
import { sha256Hex, type Blocklist } from "../builder/blocklist.ts";
import * as db from "../builder/db.ts";
import { COMPARE_DAYS, FIRST_EDITION_DAY, FRONT_PAGE_STORIES, NotReady, analyse, build, checkKeep, checkReady, storyCounts, wordCounts } from "../builder/edition.ts";
import { validate } from "../builder/validate.ts";
import type { Api, Options } from "../collector/feed.ts";
import { pickNews, type Ask } from "../news/pick.ts";
import { bodyKey } from "../site/data.ts";
import * as followup from "./followup.ts";
import { check, unchecked } from "./nsfw.ts";
import { look, unlooked, type ImageStore, type See, type Thumb } from "./images.ts";
import * as trending from "./trending.ts";
import * as clues from "./clues.ts";
import { anchor, memoText, type Rpc, type Signer } from "./solana.ts";
import { postPending, type X } from "./post.ts";

const LEASE_MS = 16 * 60_000; // longer than the 15 minutes a scheduled run may last, so runs never overlap
const NSFW_PER_RUN = 1500; // token info calls per run, about 4 minutes at 3 at a time
const NEWS_GRACE_MS = 3 * 3600_000; // after the day ends, keep retrying a failed news choice, follow-up or image check this long
const IMAGE_GROUPS_PER_RUN = 24; // image checks per run, one Claude request each
const WORD_DAYS_PER_RUN = 3;
const LINKS_PER_RUN = 400; // token info calls for clues per run
const CLUE_LOOKUPS_MS = 4 * 60_000; // no clue lookup starts later than this into a run
const SEARCH_MS = 4 * 60_000; // no story search starts later than this into a run
const FOLLOWUP_MS = 8 * 60_000; // no follow-up pool lookup starts later than this into a run

/** Where edition bodies go: R2Bucket satisfies this. */
export interface Store {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(key: string, value: string, options: { onlyIf?: Headers; httpMetadata: { contentType: string } }): Promise<unknown>;
}

export interface Deps {
  db: Db;
  store: Store;
  blocklist: Blocklist;
  cg: Api | null; // CoinGecko, for is_nsfw
  ask: Ask | null; // the news choice; null publishes without news
  images?: { store: ImageStore; see: See; thumb: Thumb; fetch?: typeof fetch } | null; // the image strips; null publishes without them
  judge?: clues.Judge | null; // which X accounts may be named; null names none
  find?: clues.Find | null; // a web search for what each story is named for; null searches none
  xFetch?: typeof fetch; // X's oEmbed endpoint, for post authors
  solana: { rpc: Rpc; signer: Signer; sleep?: (ms: number) => Promise<void> } | null; // null leaves editions unanchored
  x?: X | null; // posts each anchored edition to X; null posts nothing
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

/** Send the memo for editions without a signature, oldest first. Failures wait for the next run.
 * sent: editions whose memo this run has sent unconfirmed, which it does not send again. */
async function anchorPending(d: Deps, log: (l: string) => void, sent: Set<string>): Promise<void> {
  if (!d.solana || d.dryRun) return;
  const { results } = await d.db.prepare(
    "SELECT covers, edition_date, edition_number, sha256 FROM editions WHERE signature IS NULL ORDER BY covers LIMIT 3",
  ).all<{ covers: string; edition_date: string; edition_number: number; sha256: string }>();
  for (const e of results) {
    if (sent.has(e.covers)) continue;
    // Marked before sending: a memo sent before a status check failed is not sent twice in a run.
    sent.add(e.covers);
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

/** Save the story counts of earlier published days that have none: the editions from before
 * counts were saved. Counted as the builder groups those days now. */
async function ensureCounts(d: Deps, day: db.Day, log: (l: string) => void): Promise<void> {
  for (let i = 1; i <= COMPARE_DAYS; i++) {
    const covers = db.addDays(day, -i);
    if (!(await db.editionRow(d.db, covers))) break;
    if ((await db.storyCounts(d.db, covers)).size) continue;
    const a = analyse(await db.tokensForDay(d.db, covers), d.blocklist, await db.nsfwHidden(d.db));
    await db.saveStoryCounts(d.db, covers, storyCounts(a.stories));
    log(`${covers}: saved the counts of ${a.stories.length} stories`);
  }
}

/** Word counts (R15) for published days that have none: days published before the table.
 * Each day is read with the is_nsfw checks saved by the time its edition was published, so its
 * counts come from the tokens the edition kept. At most WORD_DAYS_PER_RUN a run, since each
 * takes a pass over a day's tokens. */
async function countWords(d: Deps, log: (l: string) => void): Promise<void> {
  for (const { covers, published_at } of (await db.uncountedDays(d.db)).slice(0, WORD_DAYS_PER_RUN)) {
    const a = analyse(await db.tokensForDay(d.db, covers), d.blocklist, await db.nsfwHidden(d.db, published_at));
    const counts = wordCounts(a.kept, d.blocklist);
    const statements = db.wordCountStatements(d.db, covers, counts);
    if (statements.length) await d.db.batch(statements);
    log(`${covers}: saved the counts of ${counts.size} words`);
  }
}

/** Post anchored editions to X. A failure is logged and never stops the run. */
async function post(d: Deps, log: (l: string) => void, run: { token?: string }): Promise<void> {
  if (!d.x || d.dryRun) return;
  try {
    await postPending(d.db, d.store, d.blocklist, d.x, d.now?.() ?? new Date(), log, run);
  } catch (e) {
    log(`x: posting failed: ${(e as Error).message}`);
  }
}

/** One run. Returns a line saying what it did or what it waits for. */
export async function runOnce(d: Deps): Promise<string> {
  const started = Date.now();
  const now = d.now?.() ?? new Date();
  const log = d.log ?? console.log;
  const keep = checkKeep(d.keep ?? FRONT_PAGE_STORIES);
  const holder = crypto.randomUUID();
  if (!(await acquire(d.db, holder, now))) return "skipped: another run holds the lease";
  const sent = new Set<string>();
  const xRun = {}; // the X token, refreshed once a run
  try {
    await anchorPending(d, log, sent);
    await post(d, log, xRun);
    if (!d.dryRun) await countWords(d, log);
    // GeckoTerminal's trending Solana pools cover the past 24 hours and keep no history, so the list
    // for the day that just ended is taken in the hour after midnight, whichever day is being
    // published. A failed call holds that day's edition for the next run while the hour lasts.
    const ended = trending.justEnded(now);
    const caught = d.cg ? await trending.capture(d.db, d.cg, ended, () => d.now?.() ?? new Date(), d.fetchOptions) : null;

    const day = await nextDay(d.db, now, d.from ?? FIRST_EDITION_DAY);
    if (!day) return "up to date";
    if (day === ended && caught === "failed") return `${day}: trending pools failed; next run tries again`;
    try {
      await checkReady(d.db, day);
    } catch (e) {
      if (e instanceof NotReady) return `${day}: waiting (${e.message})`;
      throw e;
    }

    await ensureCounts(d, day, log);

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

    // R24: a web search for what each story that could lead a row is named for, before the news
    // choice, since a sensitive story is dropped and the next one moves up; past the grace
    // period it is skipped.
    // The coin CoinGecko lists with each story's name is a clue and a lead for the search. It is
    // optional: a story CoinGecko gives no answer for goes on without one.
    if (d.cg && now.getTime() < db.parse(db.dayBounds(day)[1]).getTime() + NEWS_GRACE_MS) {
      const unlisted = await clues.unlisted(d.db, day, await clues.candidates(d.db, day, d.blocklist, keep));
      if (unlisted.length) {
        const [saved, failed] = await clues.checkListed(d.db, d.cg, day, unlisted, { ...d.fetchOptions, now: () => d.now?.() ?? new Date(), until: Date.now() + SEARCH_MS });
        log(`${day}: listed coins checked for ${saved} stories${failed ? `, ${failed} failed` : ""}`);
      }
    }
    if (d.find && now.getTime() < db.parse(db.dayBounds(day)[1]).getTime() + NEWS_GRACE_MS) {
      const todo = await clues.unsearched(d.db, day, await clues.candidates(d.db, day, d.blocklist, keep));
      // The links its tokens give are leads for the search: look them up first.
      if (todo.length && d.cg) {
        const need = await clues.unlooked(d.db, todo);
        if (need.length) {
          const [saved, failed] = await clues.lookUp(d.db, d.cg, need.slice(0, LINKS_PER_RUN), { ...d.fetchOptions, now: () => d.now?.() ?? new Date(), until: Date.now() + SEARCH_MS });
          log(`${day}: links looked up for ${saved} tokens${failed ? `, ${failed} failed` : ""}`);
          if (saved < need.length) return `${day}: ${need.length - saved} tokens' links left to look up before the story searches`;
        }
      }
      if (todo.length) {
        const [saved, failed, dropped] = await clues.search(d.db, d.find, day, todo, () => d.now?.() ?? new Date(), Date.now() + SEARCH_MS);
        log(`${day}: searched ${saved} stories${dropped ? `, ${dropped} found sensitive` : ""}${failed ? `, ${failed} failed` : ""}`);
        // A dropped story moves another up, whose names may still need is_nsfw: the next run checks them.
        if (saved < todo.length || dropped) return `${day}: story searches continue next run`;
      }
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

    // The follow-up: the stories of the edition before, looked up again. Past the grace period
    // an unfinished follow-up is left out.
    if (d.cg) {
      const f = await followup.check(d.db, d.store, d.cg, day, { ...d.fetchOptions, now: () => d.now?.() ?? new Date(), until: started + FOLLOWUP_MS });
      if (f) log(`${day}: follow-up checked ${f.saved} pools, ${f.left} left`);
      if (f && f.left > 0) {
        if (now.getTime() < db.parse(db.dayBounds(day)[1]).getTime() + NEWS_GRACE_MS) return `${day}: follow-up has ${f.left} pools left to check next run`;
        log(`${day}: follow-up still unfinished; publishing without it`);
      }
    }

    // The image strips (R16): each story's first images, fetched and looked at by Claude. Past
    // the grace period a failing check is skipped and the strips show what passed so far.
    if (d.images) {
      const im = d.images;
      let groups = IMAGE_GROUPS_PER_RUN;
      images: for (;;) {
        const todo = await unlooked(d.db, day, d.blocklist, keep);
        if (!todo.length) break;
        if (groups <= 0) return `${day}: ${todo.length} image strips left to check next run`;
        for (const g of todo.slice(0, groups)) {
          groups--;
          try {
            const [looked, passed] = await look(d.db, im.store, im.see, im.thumb, g, { fetch: im.fetch, now: d.now?.() });
            log(`${day}: images looked at ${looked}, passed ${passed}`);
          } catch (e) {
            if (now.getTime() < db.parse(db.dayBounds(day)[1]).getTime() + NEWS_GRACE_MS) {
              return `${day}: image check failed (${(e as Error).message}); next run tries again`;
            }
            log(`${day}: image check failed again (${(e as Error).message}); publishing the strips as they are`);
            break images;
          }
        }
      }
    }

    // The clues (R24): the links of each candidate story's tokens, which X accounts they name
    // may be named, and who wrote the posts linked under those names. Each step is optional:
    // within the grace period a failure holds the edition for the next run; past it, the steps
    // are skipped and the clues show what was saved.
    if (now.getTime() < db.parse(db.dayBounds(day)[1]).getTime() + NEWS_GRACE_MS) {
      const until = Date.now() + CLUE_LOOKUPS_MS;
      const stories = await clues.candidates(d.db, day, d.blocklist, keep);
      // Each step works on what the steps before it saved; what is left waits for the next run.
      const left: string[] = [];
      if (d.cg) {
        const todo = await clues.unlooked(d.db, stories);
        if (todo.length) {
          const [saved, failed] = await clues.lookUp(d.db, d.cg, todo.slice(0, LINKS_PER_RUN), { ...d.fetchOptions, now: () => d.now?.() ?? new Date(), until });
          log(`${day}: links looked up for ${saved} tokens${failed ? `, ${failed} failed` : ""}`);
          if (saved < todo.length) left.push(`${todo.length - saved} tokens' links`);
        }
      }
      if (d.judge) {
        // Authors first: the judge sees each account's display name, and only an account X gives
        // as the author of a post linked under its own handle can be named.
        const ids = await clues.unverified(d.db, stories);
        if (ids.length) {
          const [saved, failed] = await clues.verify(d.db, ids, { fetch: d.xFetch, now: () => d.now?.() ?? new Date(), until });
          log(`${day}: authors checked for ${saved} posts${failed ? `, ${failed} failed` : ""}`);
          if (saved < ids.length) left.push(`${ids.length - saved} posts' authors`);
        }
        const accounts = await clues.unjudged(d.db, stories);
        if (accounts.length) {
          try {
            log(`${day}: ${accounts.length} X accounts judged, ${await clues.judge(d.db, d.judge, accounts, now)} may be named`);
          } catch (e) {
            log(`${day}: account check failed (${(e as Error).message})`);
            left.push(`${accounts.length} X accounts`);
          }
        }
      }
      if (left.length) return `${day}: clues wait for ${left.join(", ")}; next run tries again`;
    }

    const [edition, analysis] = await build(d.db, day, d.blocklist, keep, now);
    const problems = await validate(d.db, edition, d.blocklist, keep, true);
    if (problems.length) {
      for (const p of problems.slice(0, 20)) log(`${day}: ${p}`);
      return `${day}: validation failed with ${problems.length} problems; nothing published`;
    }
    edition.validation = { passed: true, checked_at: db.iso(now) };
    // One line: indented, an edition is half as large again, and the site reads the whole body.
    const body = JSON.stringify(edition) + "\n";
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
      // No row names that body, so it was never published or anchored. If the rows it was built
      // from have changed since, it no longer validates: replace it rather than stop for good.
      published = (await (await d.store.get(key))?.text()) ?? "";
      let again: string[];
      try {
        again = await validate(d.db, JSON.parse(published), d.blocklist, keep, true);
      } catch (e) {
        again = [`unreadable: ${(e as Error).message}`];
      }
      // Runs never overlap (LEASE_MS), and this run found no row for the day, so nothing
      // published names this body.
      if (again.length) {
        log(`${day}: R2 held an unpublished body for ${key} that fails the validator (${again[0]}); replacing it`);
        await d.store.put(key, body, { httpMetadata: { contentType: "application/json; charset=utf-8" } });
        published = body;
      } else log(`${day}: R2 already held ${key}; publishing that body`);
    }
    const sha = await sha256Hex(published);
    const kept = JSON.parse(published);
    // The counts and the row in one transaction: counts saved without a row would stand (they are
    // fixed) after a replaced body changed them.
    await d.db.batch([
      ...db.storyCountStatements(d.db, day, storyCounts(analysis.stories)),
      ...db.wordCountStatements(d.db, day, wordCounts(analysis.kept, d.blocklist)),
      d.db.prepare("INSERT INTO editions (covers, edition_date, edition_number, lead, sha256, signature, published_at) VALUES (?,?,?,?,?,NULL,?)")
        .bind(day, kept.edition_date, kept.edition_number, kept.stories[0]?.headline ?? null, sha, db.iso(now)),
    ]);
    log(`${day}: published ${label}, sha256 ${sha}`);
    await anchorPending(d, log, sent);
    await post(d, log, xRun);
    return `published ${label}`;
  } finally {
    await release(d.db, holder);
  }
}
