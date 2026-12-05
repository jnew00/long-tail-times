/** Validator: an edition is written only if every field matches a fresh database read.
 *
 * Two layers:
 * 1. The whole edition is rebuilt from a fresh read and compared field by field, so no
 *    value can be altered or added without detection.
 * 2. Independent SQL checks re-derive the numbers a reader sees (tokens seen, busiest hour,
 *    each story's count, first and last launch, every token row) without the grouping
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
import { ATTRIBUTION, FIRST_EDITION_DAY, FRONT_PAGE_STORIES, build } from "./edition.ts";
import * as headline from "./headline.ts";
import { near } from "./group.ts";
import { NEWS_PER_STORY, candidates, mentions, newsTerm, printable } from "../news/match.ts";
import { reportsDeath } from "./edition.ts";
import { hasQuotation, key, normalise, printableTheme } from "./normalise.ts";
import { ValueError, eq, int, isDict, repr } from "./py.ts";
import { RE_DECIMAL, cmp } from "./unicode.ts";

const D = RE_DECIMAL;
// Python's PRINTED, with re's Unicode \d and "." (anything but a newline).
const PRINTED = new RegExp(
  `^(?<count>[1-9]${D}{0,2}(?:,${D}{3})*) tokens named for (?<theme>[^\\n]+) launched in ` +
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
  const [expected] = await build(conn, day, blocklist, keep, generated);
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
    p.push(...(await checkStories(conn, day, at(edition, "stories"), blocklist)));
    if (requireNsfw) p.push(...(await checkNsfw(conn, at(edition, "stories"))));
  } catch (e) {
    if (e instanceof Malformed) p.push(`malformed story: ${e.message}`);
    else if (e instanceof TypeError) p.push(`malformed story: TypeError(${repr(e.message)})`);
    else throw e;
  }
  return p;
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

async function checkStories(conn: Db, day: db.Day, stories: unknown, full: Blocklist): Promise<string[]> {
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
      p.push(...checkHeadline(at(s, "headline"), count, at(s, "theme"), minutes).map((x) => `${label}: headline ${x}`));
    }

    const stored = await db.tokensByMint(conn, mints);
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
    if (death.hit(at(s, "theme")) && !reportsDeath(news.map((n) => ({ title: String(at(n, "title")) })), full)) {
      p.push(`${label}: theme has a death word but no news headline reports a death`);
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
  }
  return p;
}
