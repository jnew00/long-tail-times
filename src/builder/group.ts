/** Grouping and ranking (PRD pipeline steps 5 and 6), without embeddings.
 *
 * Exact: tokens whose normalised keys are equal form one group.
 * Near-exact: exact groups are walked largest first; each one attaches to an existing root
 * group whose key is one typo away, or becomes a root itself. Only roots are matched
 * against, so a chain of one-edit steps never merges. An edit at either end is not a typo:
 * it usually changes the name (popcat/opcat, pumpkin/pumpkinu, dogecoin/cogecoin). Only
 * doubling or undoubling a letter is allowed there.
 *
 * Keys are compared as code points, as Python indexes them.
 *
 * Themes: names that share a word merge into one story about that word ("Quantum Coin",
 * "Post-Quantum Cat" and "Quantum Inu" become Quantum) when the word has at least
 * THEME_MIN_LETTERS letters, at least THEME_MIN_NAMES names of MIN_STORY or more tokens use
 * it, and the merged count is at least THEME_SPREAD times its largest name, so one big name
 * with a few hangers-on stays a story about that name. A word glued to "coin" or "token"
 * (BuffettCoin) counts. The largest theme forms first and claims its names; a name joins at
 * most one theme. Names of any size join, so the count is every kept token named with the word. */
import { display, normalise, printableTheme } from "./normalise.ts";
import { Counter, cmpTuple, sortedBy } from "./py.ts";
import { cmp, isDigit } from "./unicode.ts";

export const MIN_STORY = 5;
export const NEAR_STRETCH_MIN = 4; // a doubled or undoubled letter (moneyy/moneyyy): shorter key length
export const NEAR_INDEL_MIN = 7; // any other letter added or dropped, not at either end: shorter key length
export const NEAR_SUB_MIN = 8; // one substitution or adjacent swap, not at either end: key length
export const THEME_MIN_LETTERS = 5;
export const THEME_MIN_NAMES = 3; // names of MIN_STORY or more tokens that share the word
export const THEME_SPREAD = 2; // merged count at least this many times its largest name
export const THEME_STOPWORDS = new Set(
  ("about there their these those which where would could should being every other never first today again really " +
    "still after before going gonna getting solana crypto memes token tokens coins official community project launch").split(" "),
);

export interface GroupToken {
  key: string;
  name: string | null;
  launched: Date;
  mint: string;
}

export interface Variant {
  key: string;
  count: number;
  example: string;
}

export interface Story<T extends GroupToken = GroupToken> {
  root_key: string;
  word: string | null; // the shared word, for a theme; null for a single name
  theme: string | null;
  count: number;
  span80_seconds: number;
  variants: Variant[];
  tokens: T[];
  rank: number;
}

export function method() {
  return {
    unit: "distinct base-token mint, dated by its first pool's pool_created_at",
    min_story_tokens: MIN_STORY,
    near_exact:
      `one letter doubled or undoubled when the shorter key has >= ${NEAR_STRETCH_MIN} chars; ` +
      `one letter added or dropped, not at either end, when the shorter key has >= ${NEAR_INDEL_MIN} chars; ` +
      `one substitution or adjacent swap, not at either end, when the keys have >= ${NEAR_SUB_MIN} chars; ` +
      "digits must be identical; no chaining",
    themes:
      `names sharing a word of >= ${THEME_MIN_LETTERS} letters (alone, or glued to coin or token) merge into one story ` +
      `about the word when >= ${THEME_MIN_NAMES} names of >= ${MIN_STORY} tokens use it and the merged count is ` +
      `>= ${THEME_SPREAD} times its largest name; larger themes form first; a name joins at most one theme; ` +
      `common words never form a theme: ${[...THEME_STOPWORDS].join(", ")}`,
    rank: "token count, then the 10th-90th percentile launch span (shorter first), then theme",
  };
}

const chars = (k: string | string[]) => (typeof k === "string" ? Array.from(k) : k);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c === b[i]);
const digits = (k: string[]) => k.filter(isDigit).join("");

function deletions(k: string[]): Set<string> {
  const out = new Set([k.join("")]);
  for (let i = 0; i < k.length; i++) out.add(k.slice(0, i).join("") + k.slice(i + 1).join(""));
  return out;
}

/** "indel", "sub" or "swap" if a and b are exactly one such edit apart, else null. */
export function oneEdit(x: string | string[], y: string | string[]): "indel" | "sub" | "swap" | null {
  const a = chars(x);
  const b = chars(y);
  if (same(a, b) || Math.abs(a.length - b.length) > 1) return null;
  if (a.length === b.length) {
    const diff = a.flatMap((c, i) => (c !== b[i] ? [i] : []));
    if (diff.length === 1) return "sub";
    if (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]) {
      return "swap";
    }
    return null;
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  return same(short.slice(i), long.slice(i + 1)) ? "indel" : null;
}

export function near(x: string | string[], y: string | string[]): boolean {
  const a = chars(x);
  const b = chars(y);
  const kind = oneEdit(a, b);
  if (kind === null || digits(a) !== digits(b)) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (kind !== "indel") {
    const diff = a.flatMap((c, i) => (c !== b[i] ? [i] : []));
    return short.length >= NEAR_SUB_MIN && diff[0] > 0 && diff[diff.length - 1] < a.length - 1;
  }
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  const doubled = (i > 0 && long[i] === long[i - 1]) || (i + 1 < long.length && long[i] === long[i + 1]);
  if (doubled) return short.length >= NEAR_STRETCH_MIN;
  return 0 < i && i < long.length - 1 && short.length >= NEAR_INDEL_MIN;
}

/** tokens: objects with key. Returns root key -> member keys, root first, in root order. */
export function merge(tokens: Iterable<{ key: string }>): Map<string, string[]> {
  const exact = new Map<string, number>();
  for (const t of tokens) exact.set(t.key, (exact.get(t.key) ?? 0) + 1);
  const size = new Map<string, number>(); // root key -> tokens so far
  const members = new Map<string, string[]>(); // root key -> keys
  // deletion variant -> root keys, in the order they became roots. A variant is added once
  // per root, so a list holds no repeats; lists (not Sets) keep a Worker's memory in bounds.
  const index = new Map<string, string[]>();
  const cps = new Map<string, string[]>(); // root key -> its characters
  const keys = sortedBy(exact.keys(), (k) => [-exact.get(k)!, k]);
  for (const k of keys) {
    const kc = Array.from(k);
    let best: string | null = null;
    if (kc.length >= NEAR_STRETCH_MIN) {
      const candidates = new Set<string>();
      for (const v of deletions(kc)) for (const r of index.get(v) ?? []) candidates.add(r);
      for (const r of candidates) {
        if (!near(kc, cps.get(r)!)) continue;
        if (best === null || cmpTuple([-size.get(r)!, r], [-size.get(best)!, best]) < 0) best = r;
      }
    }
    if (best === null) {
      members.set(k, [k]);
      size.set(k, exact.get(k)!);
      cps.set(k, kc);
      for (const v of deletions(kc)) {
        const roots = index.get(v);
        if (roots) roots.push(k);
        else index.set(v, [k]);
      }
    } else {
      members.get(best)!.push(k);
      size.set(best, size.get(best)! + exact.get(k)!);
    }
  }
  return members;
}

/** Seconds between the 10th and 90th percentile launch (nearest rank). */
function span80(times: Date[]): number {
  const n = times.length;
  const lo = times[Math.floor(0.1 * (n - 1))];
  const hi = times[Math.ceil(0.9 * (n - 1))];
  return Math.trunc((hi.getTime() - lo.getTime()) / 1000);
}

/** Most common display form; ties go to the earliest (names are time-ordered). */
/** A name as it was launched, spelled as the most common display() spelling: theme words come
 * from it, so they split where the grouping keys split (display() joins words an invisible
 * character parted). */
function rawExample(names: (string | null)[]): string | null {
  const shown = example(names);
  return names.find((n) => display(n) === shown) ?? null;
}

function example(names: Iterable<string | null>): string {
  const counts = new Counter<string>();
  for (const n of names) counts.add(display(n));
  counts.delete("");
  return counts.size ? counts.mostCommon(1)[0][0] : "";
}

/** Most common name that prints as a headline theme, or null if none does. */
function theme(names: Iterable<string | null>): string | null {
  const counts = new Counter<string | null>();
  for (const n of names) counts.add(printableTheme(n));
  counts.delete(null);
  return counts.size ? counts.mostCommon(1)[0][0] : null;
}

const byTime = <T extends GroupToken>(tokens: Iterable<T>) =>
  sortedBy(tokens, (t) => [t.launched.getTime(), t.mint]);

function byKey<T extends GroupToken>(tokens: Iterable<T>): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const t of byTime(tokens)) {
    if (!out.has(t.key)) out.set(t.key, []);
    out.get(t.key)!.push(t);
  }
  return out;
}

const LETTERS = /^\p{L}+$/u;

/** The words a name is filed under for themes: its normalised words, and each word with a
 * glued "coin" or "token" taken off. */
export function themeWords(name: string | null): Set<string> {
  const out = new Set<string>();
  for (const w of normalise(name).split(" ")) {
    if (!w) continue;
    out.add(w);
    for (const tail of ["coin", "token"]) if (w.endsWith(tail) && w.length > tail.length) out.add(w.slice(0, -tail.length));
  }
  return out;
}

const candidate = (w: string) => Array.from(w).length >= THEME_MIN_LETTERS && LETTERS.test(w) && !THEME_STOPWORDS.has(w);

interface Group<T> {
  root: string;
  keys: string[];
  tokens: T[];
  words: Set<string>;
}

/** Choose themes greedily, largest first. Returns [word, member group indexes] in that order.
 * allow screens a word before it can become a theme (the blocklist, since a word taken off a
 * glued coin or token can read differently from any name). */
export function chooseThemes(groups: { count: number; words: Set<string> }[], allow: (w: string) => boolean = () => true): [string, number[]][] {
  const index = new Map<string, number[]>();
  groups.forEach((g, i) => {
    if (g.count < MIN_STORY) return;
    for (const w of g.words) if (candidate(w) && !index.has(w) && allow(w)) index.set(w, []);
  });
  groups.forEach((g, i) => { for (const w of g.words) index.get(w)?.push(i); });
  const claimed = new Set<number>();
  const themes: [string, number[]][] = [];
  for (;;) {
    let best: [number, string, number[]] | null = null;
    for (const [w, idx] of index) {
      const free = idx.filter((i) => !claimed.has(i));
      if (free.filter((i) => groups[i].count >= MIN_STORY).length < THEME_MIN_NAMES) continue;
      const total = free.reduce((a, i) => a + groups[i].count, 0);
      const largest = Math.max(...free.map((i) => groups[i].count));
      if (total < THEME_SPREAD * largest) continue;
      if (!best || total > best[0] || (total === best[0] && w < best[1])) best = [total, w, free];
    }
    if (!best) return themes;
    for (const i of best[2]) claimed.add(i);
    themes.push([best[1], best[2]]);
    index.delete(best[1]);
  }
}

/** How the word is most often written in the names, or capitalised if it never stands alone. */
function themeLabel(word: string, names: (string | null)[]): string {
  const counts = new Counter<string>();
  for (const n of names) {
    for (const piece of display(n).split(/[^\p{L}\p{N}]+/u)) if (piece && normalise(piece) === word && printableTheme(piece) === piece) counts.add(piece);
  }
  return counts.size ? counts.mostCommon(1)[0][0] : word[0].toUpperCase() + word.slice(1);
}

/** tokens: key, name, launched, mint. Kept tokens only. Returns every story of MIN_STORY
 * or more, themes included, ranked, without headlines. */
export function buildStories<T extends GroupToken>(tokens: T[], allowWord: (w: string) => boolean = () => true): Story<T>[] {
  const keyed = byKey(tokens);
  const groups: Group<T>[] = [];
  for (const [root, keys] of merge(tokens)) {
    const group = byTime(keys.flatMap((k) => keyed.get(k) ?? []));
    // A group is filed under its root key's words: every other key in it is one typo from the
    // root, so every token of a theme is named with the word or one typo from a name that is.
    groups.push({ root, keys, tokens: group, words: themeWords(rawExample((keyed.get(root) ?? []).map((t) => t.name))) });
  }
  const variant = (k: string) => ({
    key: k,
    count: (keyed.get(k) ?? []).length,
    example: example((keyed.get(k) ?? []).map((t) => t.name)),
  });
  const stories: Omit<Story<T>, "rank">[] = [];
  const themed = new Set<number>();
  // A shared word that would not print as a theme (letters of two scripts, too long) is no theme.
  const printable = (w: string) => allowWord(w) && printableTheme(w[0].toUpperCase() + w.slice(1)) !== null;
  for (const [word, members] of chooseThemes(groups.map((g) => ({ count: g.tokens.length, words: g.words })), printable)) {
    for (const i of members) themed.add(i);
    const group = byTime(members.flatMap((i) => groups[i].tokens));
    stories.push({
      root_key: `theme:${word}`, // keys are letters and digits only, so this never meets a name's key
      word,
      theme: themeLabel(word, group.map((t) => t.name)),
      count: group.length,
      span80_seconds: span80(group.map((t) => t.launched)),
      // one entry per exact key in the theme, with its own count and most common spelling
      variants: sortedBy(members.flatMap((i) => groups[i].keys.map(variant)), (v) => [-v.count, v.key]),
      tokens: group,
    });
  }
  groups.forEach((g, i) => {
    if (themed.has(i) || g.tokens.length < MIN_STORY) return;
    stories.push({
      root_key: g.root,
      word: null,
      theme: theme(g.tokens.map((t) => t.name)),
      count: g.tokens.length,
      span80_seconds: span80(g.tokens.map((t) => t.launched)),
      variants: sortedBy(g.keys.map(variant), (v) => [-v.count, v.key]),
      tokens: g.tokens,
    });
  });
  return sortedBy(stories, (s) => [-s.count, s.span80_seconds, s.theme ?? "", s.root_key])
    .map((s, i) => ({ ...s, rank: i + 1 }));
}

/** The largest exact-key group with a printable name: [name, its tokens]. Ties go to the key. */
export function mostCopied<T extends GroupToken>(tokens: T[]): [string | null, T[]] {
  const keyed = byKey(tokens);
  for (const k of sortedBy(keyed.keys(), (k) => [-keyed.get(k)!.length, k])) {
    const t = theme(keyed.get(k)!.map((x) => x.name));
    if (t) return [t, keyed.get(k)!];
  }
  return [null, []];
}
