/** Validator: an edition is written only if every field matches a fresh database read.
 *
 * Two layers:
 * 1. The whole edition is rebuilt from a fresh read and compared field by field, so no
 *    value can be altered or added without detection.
 * 2. Independent SQL checks re-derive the numbers a reader sees (tokens seen, busiest hour,
 *    each story's count, first and last launch, the span holding half its tokens, its busiest
 *    hour, every token row) without the grouping
 *    code, plus the editorial checks: exact headline template, no quotation marks,
 *    nothing that fails the blocklist.
 *
 * P0 has no model restyle, so a headline must equal the template filled with the SQL
 * count, theme and window. A restyle will need its own gate. The printed numbers are also
 * parsed back independently of headline.write(), so a bug in the writer cannot make both
 * sides wrong in the same way. */
import type { Db } from "../db/types.ts";
import { deathWords, namesBlocklist, type Blocklist } from "./blocklist.ts";
import * as db from "./db.ts";
import { ATTRIBUTION, COMPARE_DAYS, FIRST_EDITION_DAY, FOLLOWUP_USD, FRONT_NAMES, FRONT_PAGE_STORIES, IMAGES_SHOWN, IMAGE_CANDIDATES, REGULARS_SHOWN, REGULAR_DAYS, TRENDING_SHOWN, TRENDING_WINDOW_MS, build, sensitiveKeys, trendingKeys } from "./edition.ts";
import * as headline from "./headline.ts";
import { near } from "./group.ts";
import { NEWS_PER_STORY, candidates, mentions, newsTerm, printable } from "../news/match.ts";
import { LOOKUPS_PER_STORY, SPELLED_SHOWN, X_HOSTS, X_POSTS_SHOWN, bareSymbol, linkTexts, listedCoin, shownName, spells, webPage } from "./clues.ts";
import { reportsDeath } from "./edition.ts";
import { hasQuotation, key, normalise, printableTheme } from "./normalise.ts";
import { ValueError, commas, eq, int, isDict, repr } from "./py.ts";
import { RE_DECIMAL, cmp } from "./unicode.ts";

const D = RE_DECIMAL;
// Python's PRINTED, with re's Unicode \d and "." (anything but a newline).
const PRINTED = new RegExp(
  `^(?<count>[1-9]${D}{0,2}(?:,${D}{3})*) tokens named for (?<theme>[^\\n]+) launched, half within ` +
    `(?:(?<hours>[1-9]${D}*) hours?)?(?: (?=${D}))?(?:(?<minutes>[1-9]${D}*) minutes?)?\\.$`,
  "u",
);

/** Problems with a headline; empty means it passes. */
export function checkHeadline(text: string, count: number, theme: string, minutes: number): string[] {
  const problems: string[] = [];
  const expected = headline.write(count, theme, minutes);
  if (text !== expected) problems.push(`differs from the template ${repr(expected)}`);
  const m = PRINTED.exec(text)?.groups;
  if (!m || !(m.hours || m.minutes)) {
    problems.push("does not parse as count, theme and window");
  } else {
    if (int(m.count.replaceAll(",", "")) !== count) problems.push(`printed count ${m.count} is not ${count}`);
    if (m.theme !== theme) problems.push("printed theme differs from the story theme");
    const h = int(m.hours || "0");
    const mins = int(m.minutes || "0");
    if (h !== Math.floor(minutes / 60) || mins !== minutes - Math.floor(minutes / 60) * 60) {
      problems.push(`printed window is not ${minutes} minutes`);
    }
  }
  if (printableTheme(theme) !== theme) problems.push("theme does not print as a single name");
  if (hasQuotation(text)) problems.push("contains a quotation mark");
  return problems;
}

/** Python's type() for the values an edition holds. JavaScript has one number type, so an
 * int and a float of equal value cannot be told apart here. */
const pyType = (x: unknown) => (x === null ? "NoneType" : Array.isArray(x) ? "list" : typeof x);

function diff(want: unknown, got: unknown, path = "edition"): string[] {
  if (isDict(want) && isDict(got)) {
    const out: string[] = [];
    const keys = [...new Set([...Object.keys(want), ...Object.keys(got)])].sort(cmp);
    for (const k of keys) {
      if (!Object.hasOwn(got, k)) out.push(`${path}.${k} missing`);
      else if (!Object.hasOwn(want, k)) out.push(`${path}.${k} is not part of an edition`);
      else out.push(...diff(want[k], got[k], `${path}.${k}`));
    }
    return out;
  }
  if (Array.isArray(want) && Array.isArray(got)) {
    if (want.length !== got.length) return [`${path} has ${got.length} items, recomputed ${want.length}`];
    return want.flatMap((a, i) => diff(a, got[i], `${path}[${i}]`));
  }
  if (eq(want, got) && pyType(want) === pyType(got)) return [];
  return [`${path} ${repr(got)} != recomputed ${repr(want)}`];
}

/** Raised for an edition whose stories are not shaped like stories (Python's KeyError or
 * IndexError inside _check_stories; a TypeError is caught as well). */
class Malformed extends Error {}

/** s[k] as Python subscripts it: a missing key or a non-container raises. */
function at(s: unknown, k: string): any {
  if (isDict(s)) {
    if (!Object.hasOwn(s, k)) throw new Malformed(`KeyError(${repr(k)})`);
    return s[k];
  }
  throw new Malformed(`TypeError(${repr(`${pyTypeName(s)} indices must be integers or slices, not str`)})`);
}

const pyTypeName = (x: unknown) =>
  ({ NoneType: "NoneType", list: "list", string: "str", number: "int", boolean: "bool" } as Record<string, string>)[pyType(x)] ?? "object";

function list(x: unknown): unknown[] {
  if (Array.isArray(x)) return x;
  if (typeof x === "string") return Array.from(x);
  if (isDict(x)) return Object.keys(x);
  throw new Malformed(`TypeError(${repr(`'${pyTypeName(x)}' object is not iterable`)})`);
}

/** Problems with an edition; empty means it may be written. keep is the builder's
 * setting, never read from the edition itself. */
/** requireNsfw: every shown token's name and symbol must have a clean is_nsfw check, as
 * publishing requires; a local draft is built without checks. */
export async function validate(
  conn: Db, edition: Record<string, any>, blocklist: Blocklist, keep = FRONT_PAGE_STORIES, requireNsfw = false,
): Promise<string[]> {
  const p: string[] = [];
  const day = db.parseDay(edition.covers);
  let generated: Date | null;
  try {
    generated = db.parse(edition.generated_at);
  } catch (e) {
    if (!(e instanceof TypeError || e instanceof ValueError)) throw e;
    generated = null;
  }
  const dayEnd = db.parse(db.dayBounds(day)[1]);
  if (generated === null || !(dayEnd <= generated && generated.getTime() <= Date.now() + 60_000)) {
    p.push(`generated_at ${repr(edition.generated_at)} is not between the end of the day and now`);
  }
  const [expected, analysis] = await build(conn, day, blocklist, keep, generated);
  const { validation: _, ...candidate } = edition;
  p.push(...diff(expected, candidate));

  if (edition.attribution !== ATTRIBUTION) p.push("attribution missing or altered");
  if (edition.edition_date !== db.addDays(day, 1)) p.push("edition_date is not the day after the covered day");
  if (!eq(edition.edition_number, db.daysBetween(day, FIRST_EDITION_DAY) + 1)) {
    p.push("edition_number does not follow from the covered day");
  }

  const n = Object.hasOwn(edition, "numbers") ? edition.numbers : {};
  const seen = await db.countForDay(conn, day);
  if (!eq(n.tokens_seen, seen)) p.push(`tokens_seen ${repr(n.tokens_seen)} != SQL count ${seen}`);
  const [hour, hourTokens] = (await db.busiestHour(conn, day)) ?? ["00", 0];
  if (!eq(n.busiest_hour_utc, { hour: int(hour), tokens: hourTokens })) {
    p.push(`busiest_hour_utc ${repr(n.busiest_hour_utc)} != SQL ${hour}:00 (${hourTokens})`);
  }
  // The hourly counts are rebuilt above; here they must also agree with the day's total and the busiest hour.
  const hourly = n.hourly_utc;
  if (!Array.isArray(hourly) || hourly.length !== 24 || !hourly.every((c: unknown) => Number.isInteger(c) && (c as number) >= 0)) {
    p.push(`hourly_utc ${repr(hourly)} is not 24 counts`);
  } else {
    const sum = hourly.reduce((x: number, c: number) => x + c, 0);
    if (sum !== seen) p.push(`hourly_utc sums to ${sum}, SQL count is ${seen}`);
    if (hourly[int(hour)] !== hourTokens || Math.max(...hourly) !== hourTokens) {
      p.push(`hourly_utc does not peak at the busiest hour ${hour}:00 (${hourTokens})`);
    }
  }
  if (deathWords(blocklist).hit(n.most_copied?.name)) p.push("most_copied name has a death word, printed without news");
  try {
    const stories = list(at(edition, "stories"));
    const regulars = list(at(edition, "regulars"));
    p.push(...(await checkStories(conn, day, [...stories, ...regulars], blocklist, stories.length)));
    p.push(...(await checkCompared(conn, day, at(edition, "compared"), stories, regulars)));
    p.push(...(await checkFollowup(conn, day, at(edition, "followup"), blocklist)));
    p.push(...(await checkTrending(conn, day, at(edition, "trending"), blocklist, analysis.stories)));
    const spelt = stories.flatMap((s) => {
      const sp = at(at(s, "clues"), "spelled");
      return sp === null ? [] : list(at(sp, "names"));
    });
    const f = at(edition, "followup");
    const held = f === null ? [] : list(at(f, "stories")).flatMap((s) => list(at(s, "held")).filter((h) => at(h, "name") !== null));
    if (requireNsfw) p.push(...(await checkNsfw(conn, [...stories, ...regulars, { tokens: analysis.mostCopied }, { tokens: spelt }, { tokens: held }])));
    p.push(...(await checkImages(conn, stories, regulars)));
    p.push(...(await checkClues(conn, day, stories, regulars, blocklist)));
    // The regulars strip prints no headlines, so no theme with a death word may stand in it.
    for (const s of regulars) if (deathWords(blocklist).hit(at(s, "theme"))) p.push(`regular ${repr(at(s, "theme"))} has a death word`);
  } catch (e) {
    if (e instanceof Malformed) p.push(`malformed story: ${e.message}`);
    else if (e instanceof TypeError) p.push(`malformed story: TypeError(${repr(e.message)})`);
    else throw e;
  }
  return p;
}

/** R24, re-derived apart from src/builder/clues.ts: the sample of tokens looked up, from SQL
 * counts of each exact name and symbol; the spelled-out names, from an SQL read of the day's
 * tokens with the story's symbol; the looked-up count
 * from the saved links; each post's account judged public and given by X as its author, its
 * link count and first linking launch matched against the sample's saved links, and its time
 * from its id. None in the regulars strip. */
async function checkClues(conn: Db, day: db.Day, stories: unknown[], regulars: unknown[], blocklist: Blocklist): Promise<string[]> {
  const p: string[] = [];
  for (const s of regulars) if (at(s, "clues") !== null) p.push(`regular ${repr(at(s, "theme"))} has clues`);
  const dayEnd = db.dayBounds(day)[1];
  const names = namesBlocklist(blocklist);
  const death = deathWords(blocklist);
  // A story a web search found sensitive is never shown; a page shown is the one its search saved.
  // Saved by story key, which an edition does not carry: two stories can share an id, but not
  // an id and a theme, nor an id and a most common name and symbol.
  const checks = new Map([...(await db.storyChecks(conn, day)).values()].map((c) => [JSON.stringify([c.story_id, c.theme]), c]));
  const dropped = await db.droppedStories(conn, day);
  const listed = new Map([...(await db.listedChecks(conn, day)).values()].map((c) => [JSON.stringify([c.story_id, c.name, c.symbol]), c]));
  for (const s of [...stories, ...regulars]) {
    if (dropped.has(at(s, "id") as string)) p.push(`story ${repr(at(s, "theme"))} was found sensitive but is shown`);
  }
  for (const s of stories) {
    const label = `story ${repr(at(s, "rank"))} clues`;
    const c = at(s, "clues");
    const want = webPage(checks.get(JSON.stringify([at(s, "id"), at(s, "theme")])), blocklist);
    if (!eq(at(c, "web"), want)) p.push(`${label}: web ${repr(at(c, "web"))} != saved ${repr(want)}`);
    const mints = list(at(s, "tokens")).map((t) => at(t, "mint") as string);
    const pairs = (await db.pairCounts(conn, mints)).sort((a, b) => b.count - a.count || cmp(a.first, b.first));
    const top = pairs[0];
    const wantListed = top ? listedCoin(listed.get(JSON.stringify([at(s, "id"), top.name, top.symbol])), top, blocklist) : null;
    if (!eq(at(c, "listed"), wantListed)) p.push(`${label}: listed ${repr(at(c, "listed"))} != saved ${repr(wantListed)}`);
    // Spelled out: a story named for its own symbol, and the day's tokens with that symbol.
    const symbol = bareSymbol(top?.symbol);
    let wantSpelled: unknown = null;
    if (/^[A-Z0-9]{3,10}$/.test(symbol) && bareSymbol(at(s, "theme")) === symbol) {
      const { results } = await conn.prepare(
        "SELECT name, symbol, first_pool_address AS pool FROM tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ? " +
        "AND upper(ltrim(symbol, '$')) = ? ORDER BY first_pool_created_at, mint").bind(...db.dayBounds(day), symbol)
        .all<{ name: string | null; symbol: string; pool: string | null }>();
      const groups = new Map<string, { name: string | null; symbol: string; pool: string | null; count: number }>();
      for (const r of results) {
        const k = spells(r.name, symbol);
        if (k !== null) groups.set(k, { ...(groups.get(k) ?? { ...r, count: 0 }), count: (groups.get(k)?.count ?? 0) + 1 });
      }
      const ranked = [...groups.values()].sort((a, b) => b.count - a.count);
      const flags = await db.nsfwChecks(conn, ranked.map((g) => [g.name ?? "", g.symbol]));
      const shown = ranked.filter((g) => g.name && names.hit(g.name, g.symbol) === null && death.hit(g.name, g.symbol) === null &&
        flags.get(db.pairKey(g.name, g.symbol)) === 0).slice(0, SPELLED_SHOWN);
      if (shown.length) wantSpelled = { symbol, symbol_tokens: results.length, names: shown };
    }
    if (!eq(at(c, "spelled"), wantSpelled)) p.push(`${label}: spelled ${repr(at(c, "spelled"))} != SQL ${repr(wantSpelled)}`);
    // The sample: the first token of each of the most common pairs, as "launch time mint".
    const sample = pairs.slice(0, LOOKUPS_PER_STORY).map((x) => x.first.split(" ")).sort((a, b) => cmp(a.join(" "), b.join(" ")));
    const links = await db.tokenLinks(conn, sample.map(([, m]) => m));
    if (!eq(at(c, "looked_up"), links.size)) p.push(`${label}: looked_up ${repr(at(c, "looked_up"))} != ${links.size} saved`);


    const posts = list(at(c, "x_posts"));
    if (posts.length > X_POSTS_SHOWN) p.push(`${label}: ${posts.length} posts, more than ${X_POSTS_SHOWN}`);
    const accounts = await db.xAccounts(conn, posts.map((x) => String(at(x, "handle")).toLowerCase()));
    const authors = await db.xPosts(conn, posts.map((x) => String(at(x, "id"))));
    const shownNames = await db.xPostNames(conn, posts.map((x) => String(at(x, "id"))));
    const judgedNames = await db.xAccountNames(conn, posts.map((x) => String(at(x, "handle")).toLowerCase()));
    for (const x of posts) {
      const [handle, id] = [String(at(x, "handle")), String(at(x, "id"))];
      const what = `${label}: post ${repr(id)}`;
      if (!/^\d{15,20}$/.test(id) || !/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
        p.push(`${what} has a malformed id or handle`);
        continue;
      }
      if (accounts.get(handle.toLowerCase()) !== 1) p.push(`${what}: @${handle} is not judged public`);
      if (authors.get(id) !== handle.toLowerCase()) p.push(`${what}: X does not give @${handle} as its author`);
      if (blocklist.hit(handle)) p.push(`${what}: @${handle} fails the blocklist`);
      const name = shownNames.get(id) ?? null;
      const judged = name !== null && (judgedNames.get(handle.toLowerCase()) ?? []).includes(name);
      if (at(x, "name") !== (judged ? shownName(name, blocklist) : null)) p.push(`${what}: name is not one X gave and the account was judged with, or fails the blocklist`);
      if (at(x, "url") !== `https://x.com/${handle}/status/${id}`) p.push(`${what}: url does not follow from its handle and id`);
      const ms = Number(BigInt(id) / 4194304n) + 1288834974657;
      if (at(x, "posted_at") !== db.iso(new Date(ms)) || !(cmp(at(x, "posted_at"), dayEnd) < 0)) p.push(`${what}: posted_at does not follow from its id`);
      // A link names the post if its path, on X or a mirror, or the bare handle field, is HANDLE/status/ID.
      const path = new RegExp(`^/${handle}/status(?:es)?/${id}(?:/.*)?$`, "i");
      const bare = new RegExp(`^@?${handle}/status(?:es)?/${id}(?:[/?#].*)?$`, "i");
      const names = ({ text, handleField }: { text: string; handleField: boolean }) => {
        try {
          const u = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
          if (X_HOSTS.has(u.hostname.toLowerCase().replace(/^(?:www|mobile)\./, ""))) return path.test(u.pathname);
        } catch {
          // not a URL
        }
        return handleField && bare.test(text);
      };
      const linking = sample.filter(([, m]) => links.has(m) && linkTexts(links.get(m)!).some(names));
      if (!eq(at(x, "linked_by"), linking.length)) p.push(`${what}: linked_by ${repr(at(x, "linked_by"))} != ${linking.length} saved links`);
      if (linking.length && at(x, "first_link_at") !== linking[0][0]) p.push(`${what}: first_link_at is not its first linking launch`);
    }
  }
  return p.slice(0, 50);
}

/** Every shown token's name and symbol has an is_nsfw check that came back 0. */
async function checkNsfw(conn: Db, stories: unknown): Promise<string[]> {
  const pairs = new Map<string, [string, string]>();
  for (const s of list(stories)) {
    for (const t of list(at(s, "tokens"))) pairs.set(db.pairKey(at(t, "name"), at(t, "symbol")), [at(t, "name") ?? "", at(t, "symbol") ?? ""]);
  }
  const checks = await db.nsfwChecks(conn, [...pairs.values()]);
  const p: string[] = [];
  for (const [k, [name, symbol]] of pairs) {
    if (!checks.has(k)) p.push(`token ${repr(name)} (${repr(symbol)}) was not checked for is_nsfw`);
    else if (checks.get(k) !== 0) p.push(`token ${repr(name)} (${repr(symbol)}) is shown but not cleared by is_nsfw`);
  }
  return p.slice(0, 50);
}

/** Each strip from the saved image checks alone: at most IMAGES_SHOWN images, of the story's own
 * tokens, in launch order, among its first IMAGE_CANDIDATES with an image, each one passed with
 * that SHA-256 and shown once; and none in the regulars strip. */
async function checkImages(conn: Db, stories: unknown[], regulars: unknown[]): Promise<string[]> {
  const p: string[] = [];
  for (const s of regulars) if (list(at(s, "images")).length) p.push(`regular ${repr(at(s, "theme"))} has images`);
  for (const s of stories) {
    const images = list(at(s, "images"));
    if (!images.length) continue;
    const label = `story ${repr(at(s, "rank"))}`;
    if (images.length > IMAGES_SHOWN) p.push(`${label} has ${images.length} images, more than ${IMAGES_SHOWN}`);
    const order = list(at(s, "tokens")).map((t) => at(t, "mint") as string);
    const urls = await db.imageUrls(conn, order);
    const allowed = order.filter((m) => urls.has(m)).slice(0, IMAGE_CANDIDATES);
    const mints = images.map((i) => at(i, "mint") as string);
    const checks = await db.imageChecks(conn, mints);
    let last = -1;
    for (const [k, mint] of mints.entries()) {
      const at_ = allowed.indexOf(mint);
      if (at_ < 0) p.push(`${label} image ${repr(mint)} is not among its first ${IMAGE_CANDIDATES} tokens with an image`);
      else if (at_ <= last) p.push(`${label} images are not in launch order`);
      last = Math.max(last, at_);
      const c = checks.get(mint);
      if (!c || c.ok !== 1) p.push(`${label} image ${repr(mint)} did not pass the image check`);
      else if (c.sha256 !== at(images[k], "sha256")) p.push(`${label} image ${repr(mint)} is not the image that passed`);
      else if (images.slice(0, k).some((i) => at(i, "sha256") === c.sha256)) p.push(`${label} shows image ${c.sha256} twice`);
    }
  }
  return p.slice(0, 50);
}

/** The day-over-day fields, from the saved story counts alone: which earlier days were
 * compared, each story's days running and its count the day before, and that the regulars
 * strip holds the stories on REGULAR_DAYS days running and the front-page list none of them. */
async function checkCompared(conn: Db, day: db.Day, compared: unknown, stories: unknown[], regulars: unknown[]): Promise<string[]> {
  const p: string[] = [];
  const days: db.Day[] = [];
  const saved: Map<unknown, number>[] = [];
  for (let i = 1; i <= COMPARE_DAYS; i++) {
    const d = db.addDays(day, -i);
    if (d < FIRST_EDITION_DAY) break;
    const { results } = await conn.prepare("SELECT story, count FROM story_counts WHERE covers = ?").bind(d).all<{ story: string; count: number }>();
    if (!results.length) break;
    days.push(d);
    saved.push(new Map(results.map((r) => [r.story, r.count])));
  }
  if (!eq(compared, days)) p.push(`compared ${repr(compared)} != the earlier days with saved counts ${repr(days)}`);
  if (regulars.length > REGULARS_SHOWN) p.push(`${regulars.length} regulars, more than ${REGULARS_SHOWN}`);
  for (const [s, regular] of [...stories.map((x) => [x, false] as const), ...regulars.map((x) => [x, true] as const)]) {
    const label = `story ${repr(at(s, "rank"))} (${repr(at(s, "theme"))})`;
    const id = at(s, "id");
    if (id !== (at(s, "word") ?? at(list(at(s, "variants"))[0], "key"))) p.push(`${label}: id ${repr(id)} is not its word or its main name`);
    let running = 1;
    let before: { covers: db.Day; count: number } | null = null;
    for (const [j, counts] of saved.entries()) {
      const count = counts.get(id);
      if (count === undefined) break;
      if (j === 0) before = { covers: days[0], count };
      running++;
    }
    if (!eq(at(s, "days_running"), running)) p.push(`${label}: days_running ${repr(at(s, "days_running"))} != ${running} from the saved counts`);
    if (!eq(at(s, "previous"), before)) p.push(`${label}: previous ${repr(at(s, "previous"))} != ${repr(before)} from the saved counts`);
    if (regular !== (running >= REGULAR_DAYS)) p.push(`${label}: ${running} days running, so it is ${regular ? "not a regular" : "a regular"}`);
  }
  return p;
}

/** The trending box, from the saved list alone: its tokens are the saved rows in GeckoTerminal's
 * order less those flagged by is_nsfw or stopped by the blocklist, the list was taken in the hour
 * after the day, and each token's same-day launch and namesakes are recounted in SQL. */
async function checkTrending(conn: Db, day: db.Day, s: unknown, blocklist: Blocklist, stories: Parameters<typeof sensitiveKeys>[0]): Promise<string[]> {
  type Row = { rank: number; mint: string; name: string; symbol: string | null; taken_at: string };
  const { results: rows } = await conn.prepare("SELECT rank, mint, name, symbol, taken_at FROM solana_trending WHERE covers = ? ORDER BY rank")
    .bind(day).all<Row>();
  if (!rows.length) return s === null || s === undefined ? [] : ["trending: no trending list is saved for this day"];
  if (s === null || s === undefined) return ["trending: left out, though a trending list is saved for this day"];
  const p: string[] = [];
  const taken = rows[0].taken_at;
  const end = db.parse(db.dayBounds(day)[1]).getTime();
  const t = db.parse(taken).getTime();
  if (rows.some((r) => r.taken_at !== taken)) p.push("trending: the saved list was taken at more than one time");
  if (!(t >= end && t <= end + TRENDING_WINDOW_MS)) p.push("trending: the list was not taken in the hour after the day");
  if (at(s, "taken_at") !== taken) p.push("trending: taken_at differs from the saved list");
  const names = namesBlocklist(blocklist);
  const death = deathWords(blocklist);
  const checks = await db.nsfwChecks(conn, rows.map((r) => [r.name, r.symbol ?? ""]));
  const sensitive = sensitiveKeys(stories, await db.droppedStories(conn, day));
  const allowed = (r: Row) => checks.get(db.pairKey(r.name, r.symbol)) === 0 && names.hit(r.name, r.symbol) === null &&
    death.hit(r.name, r.symbol) === null && !trendingKeys(r).some((k) => sensitive.has(k));
  const coins = list(at(s, "tokens"));
  const want = rows.filter(allowed).slice(0, TRENDING_SHOWN);
  if (!eq(coins.map((c) => [at(c, "rank"), at(c, "mint"), at(c, "name"), at(c, "symbol")]), want.map((r) => [r.rank, r.mint, r.name, r.symbol]))) {
    p.push("trending: tokens are not the saved list less the flagged and blocked ones");
  }
  // Launched on the covered day: the token's own row in the day's tokens.
  const mints = coins.map((c) => at(c, "mint") as string);
  const { results: same } = mints.length
    ? await conn.prepare(`SELECT mint FROM tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ? AND mint IN (${mints.map(() => "?").join(",")})`)
      .bind(...db.dayBounds(day), ...mints).all<{ mint: string }>()
    : { results: [] };
  const sameDay = new Set(same.map((r) => r.mint));
  for (const c of coins) {
    if (at(c, "same_day") !== sameDay.has(at(c, "mint") as string)) p.push(`trending: ${repr(at(c, "name"))} same_day ${repr(at(c, "same_day"))} != SQL`);
  }
  // Launches per name, counted in SQL per name and symbol, then summed per normalised name over
  // the pairs that are not blocked or flagged by is_nsfw.
  const hidden = await db.nsfwHidden(conn);
  const { results: pairs } = await conn.prepare(
    "SELECT name, symbol, COUNT(*) AS n FROM tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ? GROUP BY name, symbol",
  ).bind(...db.dayBounds(day)).all<{ name: string | null; symbol: string | null; n: number }>();
  const perKey = new Map<string, number>();
  for (const t of pairs) {
    if (names.hit(t.name, t.symbol) !== null || hidden.has(db.pairKey(t.name, t.symbol))) continue;
    const k = key(normalise(t.name));
    perKey.set(k, (perKey.get(k) ?? 0) + t.n);
  }
  for (const c of coins) {
    const keys = new Set([key(normalise(at(c, "name"))), key(normalise(at(c, "symbol")))].filter(Boolean));
    const launched = [...keys].reduce((n, k) => n + (perKey.get(k) ?? 0), 0);
    if (!eq(at(c, "launched"), launched)) p.push(`trending: ${repr(at(c, "name"))} launched ${repr(at(c, "launched"))} != SQL count ${launched}`);
  }
  return p;
}

/** The follow-up box, from the saved checks alone: it follows the edition before, its first
 * story is that edition's published lead and every story's count is that day's saved story
 * count, each story's tokens launched that day in the saved launch order, every token's pools
 * were checked after this day ended, and the counts and tokens above the threshold are those of
 * the saved pool checks, each with its pool holding the most. */
async function checkFollowup(conn: Db, day: db.Day, f: unknown, blocklist: Blocklist): Promise<string[]> {
  if (f === null) return [];
  const p: string[] = [];
  const about = db.addDays(day, -1);
  const one = async <T>(sql: string, ...args: (string | number)[]) => conn.prepare(sql).bind(...args).first<T>();
  const rows = async <T>(sql: string, ...args: (string | number)[]) => (await conn.prepare(sql).bind(...args).all<T>()).results;
  const row = await one<{ about: string; completed_at: string | null }>("SELECT about, completed_at FROM followups WHERE covers = ?", day);
  const ed = await one<{ edition_date: string; edition_number: number; lead: string | null }>(
    "SELECT edition_date, edition_number, lead FROM editions WHERE covers = ?", about);
  if (!row || !row.completed_at || !ed) return ["followup: no completed follow-up of a published edition is saved for this day"];
  if (at(f, "covers") !== about || row.about !== about) p.push("followup: does not follow the edition before");
  if (at(f, "edition_date") !== ed.edition_date || !eq(at(f, "edition_number"), ed.edition_number)) p.push("followup: edition date or number differs from the published edition");
  if (!eq(at(f, "threshold_usd"), FOLLOWUP_USD)) p.push("followup: threshold altered");
  if (at(f, "checked_at") !== row.completed_at) p.push("followup: checked_at is not when the checks were completed");

  const saved = await rows<{ rank: number; story_id: string; theme: string; headline: string; tokens: number; members: number; launched: number; counted: number | null }>(
    "SELECT s.rank, s.story_id, s.theme, s.headline, s.tokens, " +
    "(SELECT COUNT(*) FROM followup_members m WHERE m.covers = s.covers AND m.rank = s.rank) AS members, " +
    // Launched on the day as published, and a token whose first pool is no later: the collector
    // only ever moves a launch time earlier.
    "(SELECT COUNT(*) FROM followup_members m WHERE m.covers = s.covers AND m.rank = s.rank AND m.launched_at >= ? AND m.launched_at < ? " +
    " AND EXISTS (SELECT 1 FROM tokens t WHERE t.mint = m.mint AND t.first_pool_created_at <= m.launched_at)) AS launched, " +
    "(SELECT c.count FROM story_counts c WHERE c.covers = ? AND c.story = s.story_id) AS counted " +
    "FROM followup_stories s WHERE s.covers = ? ORDER BY s.rank", ...db.dayBounds(about), about, day);
  const stories = list(at(f, "stories"));
  if (stories.length !== saved.length) p.push(`followup: ${stories.length} stories, but ${saved.length} are saved`);
  // An edition of regulars alone has no lead.
  if (saved[0]?.rank !== 1 || (ed.lead !== null && saved[0].headline !== ed.lead)) p.push("followup: its first story is not the published lead of the edition before");
  // Held tokens by story, recounted apart from the builder's query: each token's best pool by a join.
  const over = await rows<{ rank: number; position: number; mint: string; name: string | null; symbol: string | null; launched_at: string; pool: string }>(
    "SELECT m.rank, m.position, m.mint, t.name, t.symbol, m.launched_at, b.pool_address AS pool " +
    "FROM followup_members m JOIN tokens t ON t.mint = m.mint JOIN (" +
    " SELECT mint, pool_address, ROW_NUMBER() OVER (PARTITION BY mint ORDER BY reserve_in_usd DESC NULLS LAST, pool_address) AS n, " +
    " MAX(reserve_in_usd) OVER (PARTITION BY mint) AS top FROM followup_pools WHERE covers = ?" +
    ") b ON b.mint = m.mint AND b.n = 1 WHERE m.covers = ? AND b.top > ? ORDER BY m.rank, m.position", day, day, FOLLOWUP_USD);
  const names = namesBlocklist(blocklist);
  const dropped = await db.droppedStories(conn, day);
  const checks = await db.nsfwChecks(conn, over.map((h) => [h.name ?? "", h.symbol ?? ""]));
  saved.forEach((r, i) => {
    const s = stories[i];
    const label = `followup story ${r.rank}`;
    if (s === undefined) return;
    const withheld = dropped.has(r.story_id) || names.hit(r.theme) !== null;
    if (!eq(at(s, "rank"), r.rank) || at(s, "theme") !== (withheld ? null : r.theme) ||
      at(s, "headline") !== (withheld ? null : r.headline) || !eq(at(s, "tokens"), r.tokens)) {
      p.push(`${label}: rank, theme, headline or tokens differ from the saved follow-up`);
    }
    const said = /^([\d,]+) tokens named for /.exec(r.headline);
    if (!said || Number(said[1].replaceAll(",", "")) !== r.tokens) p.push(`${label}: its headline does not count its ${r.tokens} tokens`);
    if (r.members !== r.tokens || r.launched !== r.tokens) p.push(`${label}: ${r.tokens} tokens, but ${r.members} are saved, ${r.launched} of them launched on ${about}`);
    // A day saves one count an id, the higher-ranked story's: more than this story's when two share it.
    if (r.counted === null || r.counted < r.tokens) p.push(`${label}: ${r.tokens} tokens, but ${about} saved ${repr(r.counted)} for story ${repr(r.story_id)}`);
    const want = over.filter((h) => h.rank === r.rank).map((h) => {
      const shown = !withheld && checks.get(db.pairKey(h.name, h.symbol)) === 0 && blocklist.hit(h.name ?? "", h.symbol ?? "") === null;
      return { position: h.position, mint: h.mint, name: shown ? h.name : null, symbol: shown ? h.symbol : null, launched_at: h.launched_at, pool: h.pool };
    });
    if (!eq(at(s, "tokens_with_pool_over"), want.length)) p.push(`${label}: tokens_with_pool_over ${repr(at(s, "tokens_with_pool_over"))} != SQL count ${want.length}`);
    if (!eq(at(s, "held"), want)) p.push(`${label}: held tokens differ from the saved pool checks`);
  });
  // Launch order: no member launched before the one placed ahead of it.
  const disorder = (await one<{ c: number }>(
    "SELECT COUNT(*) AS c FROM (SELECT launched_at AS at, LAG(launched_at) OVER (PARTITION BY rank ORDER BY position) AS prev " +
    "FROM followup_members WHERE covers = ?) WHERE prev > at", day))!.c;
  if (disorder) p.push(`followup: ${disorder} tokens are placed after one launched later`);
  const n = (await one<{ pools: number; first: string | null; unchecked: number; strays: number; repeats: number }>(
    "SELECT COUNT(*) AS pools, MIN(checked_at) AS first, " +
    "(SELECT COUNT(*) - COUNT(DISTINCT mint) FROM followup_members WHERE covers = ?) AS repeats, " +
    "(SELECT COUNT(*) FROM followup_members m WHERE m.covers = ? AND NOT EXISTS " +
    " (SELECT 1 FROM followup_pools f WHERE f.covers = m.covers AND f.mint = m.mint)) AS unchecked, " +
    "(SELECT COUNT(*) FROM followup_pools f WHERE f.covers = ? AND NOT EXISTS " +
    " (SELECT 1 FROM followup_members m WHERE m.covers = f.covers AND m.mint = f.mint)) AS strays " +
    "FROM followup_pools WHERE covers = ?", day, day, day, day))!;
  if (n.repeats) p.push(`followup: ${n.repeats} of its tokens are placed more than once`);
  if (n.unchecked) p.push(`followup: ${n.unchecked} of its tokens have no pool checked`);
  if (n.strays) p.push(`followup: ${n.strays} pools checked belong to no token of its stories`);
  if (!eq(at(f, "pools_checked"), n.pools)) p.push(`followup: pools_checked ${repr(at(f, "pools_checked"))} != SQL count ${n.pools}`);
  if (n.first === null || cmp(n.first, db.dayBounds(day)[1]) < 0) p.push("followup: a pool was checked before the covered day ended");
  return p;
}

async function checkStories(conn: Db, day: db.Day, stories: unknown, full: Blocklist, front: number): Promise<string[]> {
  const p: string[] = [];
  const blocklist = namesBlocklist(full);
  const death = deathWords(full);
  let dayNews: db.NewsRow[] | undefined;
  const used = new Set<unknown>();
  let previous: unknown = null;
  let i = 0;
  for (const s of list(stories)) {
    i += 1;
    const label = `story ${i} (${repr(at(s, "theme"))})`;
    const tokens = list(at(s, "tokens"));
    const mints = tokens.map((t) => at(t, "mint")) as string[];
    if (!eq(at(s, "rank"), i)) p.push(`${label}: rank ${repr(at(s, "rank"))} out of order`);
    if (new Set(mints).size !== mints.length) p.push(`${label}: duplicate mints`);
    if (mints.some((m) => used.has(m))) p.push(`${label}: mints shared with an earlier story`);
    for (const m of mints) used.add(m);
    if (i === front + 1) previous = null; // the regulars strip is ranked on its own
    if (previous !== null && at(s, "count") > (previous as number)) {
      p.push(`${label}: count ${repr(at(s, "count"))} above the story ranked before it`);
    }
    previous = at(s, "count");

    const [count, first, last] = await db.storyStats(conn, day, mints);
    if (!eq(at(s, "count"), count) || mints.length !== count) {
      p.push(`${label}: count ${repr(at(s, "count"))} with ${mints.length} tokens != SQL count ${count}`);
    }
    if (!eq([at(s, "first_launch"), at(s, "last_launch")], [first, last])) {
      p.push(`${label}: first/last ${at(s, "first_launch") ?? "None"}/${at(s, "last_launch") ?? "None"} ` +
        `!= SQL ${first ?? "None"}/${last ?? "None"}`);
    }
    if (first && last) {
      const minutes = headline.windowMinutes(db.parse(first), db.parse(last));
      if (!eq(at(s, "window_minutes"), minutes)) {
        p.push(`${label}: window_minutes ${repr(at(s, "window_minutes"))} != ${minutes} from SQL`);
      }
    }
    const hours = await db.hourlyForMints(conn, day, mints);
    const peak = Math.max(...hours);
    if (!eq(at(s, "busiest_hour"), { hour: hours.indexOf(peak), tokens: peak })) {
      p.push(`${label}: busiest_hour ${repr(at(s, "busiest_hour"))} != SQL ${hours.indexOf(peak)}:00 (${peak})`);
    }

    const stored = await db.tokensByMint(conn, mints);
    // The headline's window: the shortest span holding half of the stored launch times,
    // found here by trying every span, apart from headline.halfWindow.
    const secs = [...stored.values()].map((r) => db.parse(r.launched_at).getTime() / 1000).sort((a, b) => a - b);
    if (secs.length) {
      const k = Math.ceil(secs.length / 2);
      const spans = secs.slice(0, secs.length - k + 1).map((t, j) => secs[j + k - 1] - t);
      const j = spans.indexOf(Math.min(...spans));
      const halfMinutes = Math.max(1, Math.ceil(spans[j] / 60));
      const want = [db.iso(new Date(secs[j] * 1000)), db.iso(new Date(secs[j + k - 1] * 1000)), halfMinutes];
      if (!eq([at(s, "half_start"), at(s, "half_end"), at(s, "half_window_minutes")], want)) {
        p.push(`${label}: half window ${repr(at(s, "half_start"))} to ${repr(at(s, "half_end"))} != ${want[0]} to ${want[1]} (${halfMinutes} minutes) from SQL`);
      }
      p.push(...checkHeadline(at(s, "headline"), count, at(s, "theme"), halfMinutes).map((x) => `${label}: headline ${x}`));
    }
    for (const t of tokens) {
      const row = stored.get(at(t, "mint")) as Record<string, unknown> | undefined;
      if (row === undefined || ["name", "symbol", "launched_at", "dex", "pool"].some((k) => !eq(at(t, k), row[k]))) {
        p.push(`${label}: token ${at(t, "mint")} differs from the database`);
      }
      if (blocklist.hit(at(t, "name"), at(t, "symbol"))) p.push(`${label}: token ${at(t, "mint")} fails the blocklist`);
    }
    // A theme is named for its word: the theme prints as the word, and every token's key (its
    // normalised name without spaces) contains the word or is one typo from a key that does.
    const word = at(s, "word");
    if (word !== null) {
      if (typeof word !== "string" || normalise(at(s, "theme")) !== word) p.push(`${label}: theme does not print its word ${repr(word)}`);
      const tokenKeys = [...new Set(tokens.map((t) => key(normalise(at(t, "name")))))];
      const named = tokenKeys.filter((k) => k.includes(word as string));
      const stray = tokenKeys.filter((k) => !k.includes(word as string) && !named.some((n) => near(k, n)));
      if (stray.length) p.push(`${label}: names not named with ${repr(word)}: ${stray.slice(0, 5).map(repr).join(", ")}`);
    }
    // News: each headline is a saved row, names the story's theme, shows no price, passes
    // the headline blocklist, was posted in the lookback window, and its timing follows.
    const news = list(at(s, "news"));
    if (news.length > NEWS_PER_STORY) p.push(`${label}: ${news.length} news headlines, more than ${NEWS_PER_STORY}`);
    const saved = await db.newsByUrl(conn, news.map((n) => at(n, "url")) as string[]);
    const term = newsTerm({ word: at(s, "word"), theme: at(s, "theme") }, full);
    // Each headline must be one the model could have been offered for this story, once.
    const offered = new Set(candidates(dayNews ??= await db.newsForDay(conn, day), term, full).map((n) => n.url));
    const urls = news.map((n) => at(n, "url"));
    if (new Set(urls).size !== urls.length) p.push(`${label}: a news headline appears twice`);
    for (const u of urls) if (!offered.has(u)) p.push(`${label}: news ${repr(u)} was not a candidate for this story`);
    const [, dayEndIso] = db.dayBounds(day);
    const dayEndMs = db.parse(dayEndIso).getTime();
    for (const n of news) {
      const row = saved.get(at(n, "url"));
      const what = `${label}: news ${repr(at(n, "url"))}`;
      if (!row || row.title !== at(n, "title") || row.source_name !== at(n, "source") || row.posted_at !== at(n, "posted_at")) {
        p.push(`${what} differs from the saved headline`);
        continue;
      }
      if (!term || !mentions(row.title, term)) p.push(`${what} does not name the theme`);
      if (!printable(row, full)) p.push(`${what} shows a price or fails the blocklist`);
      const posted = db.parse(row.posted_at).getTime();
      if (!(posted < dayEndMs && posted >= dayEndMs - db.NEWS_LOOKBACK_HOURS * 3_600_000)) p.push(`${what} is outside the lookback window`);
      if (first && !eq(at(n, "before_first_seconds"), Math.round((db.parse(first).getTime() - posted) / 1000))) {
        p.push(`${what} timing does not follow from SQL`);
      }
    }
    if (death.hit(at(s, "theme")) && !reportsDeath(news.slice(0, 1).map((n) => ({ title: String(at(n, "title")) })), full)) {
      p.push(`${label}: theme has a death word but its first news headline does not report a death`);
    }
    // Each listed name's count is the number of the story's tokens with that key.
    const perKey = new Map<string, number>();
    for (const t of tokens) {
      const k = key(normalise(at(t, "name")));
      perKey.set(k, (perKey.get(k) ?? 0) + 1);
    }
    for (const v of list(at(s, "variants"))) {
      if (!eq(at(v, "count"), perKey.get(at(v, "key")) ?? 0)) p.push(`${label}: name ${repr(at(v, "example"))} count ${repr(at(v, "count"))} != its tokens`);
    }
    if (blocklist.hit(at(s, "theme"), ...list(at(s, "variants")).map((v) => at(v, "example")))) {
      p.push(`${label}: theme or a variant name fails the blocklist`);
    }
    // The front page's names: listed variants, at most FRONT_NAMES, most common first, and
    // none with a death word.
    const names = list(at(s, "names"));
    const variants = list(at(s, "variants"));
    if (names.length > FRONT_NAMES) p.push(`${label}: ${names.length} front-page names, more than ${FRONT_NAMES}`);
    if (names.some((v) => !variants.some((w) => eq(v, w)))) p.push(`${label}: a front-page name is not one of its names`);
    if (names.some((v, j) => j > 0 && at(v, "count") > at(names[j - 1], "count"))) p.push(`${label}: front-page names out of order`);
    if (names.some((v) => death.hit(at(v, "example")))) p.push(`${label}: a front-page name has a death word`);
  }
  return p;
}
