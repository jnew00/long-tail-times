/** Grouping and ranking (PRD pipeline steps 5 and 6), without embeddings.
 *
 * Exact: tokens whose normalised keys are equal form one group.
 * Near-exact: exact groups are walked largest first; each one attaches to an existing root
 * group whose key is one typo away, or becomes a root itself. Only roots are matched
 * against, so a chain of one-edit steps never merges. An edit at either end is not a typo:
 * it usually changes the name (popcat/opcat, pumpkin/pumpkinu, dogecoin/cogecoin). Only
 * doubling or undoubling a letter is allowed there.
 *
 * Keys are compared as code points, as Python indexes them. */
import { display, printableTheme } from "./normalise.ts";
import { Counter, cmpTuple, sortedBy } from "./py.ts";
import { cmp, isDigit } from "./unicode.ts";

export const MIN_STORY = 5;
export const NEAR_STRETCH_MIN = 4; // a doubled or undoubled letter (moneyy/moneyyy): shorter key length
export const NEAR_INDEL_MIN = 7; // any other letter added or dropped, not at either end: shorter key length
export const NEAR_SUB_MIN = 8; // one substitution or adjacent swap, not at either end: key length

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
  const index = new Map<string, Set<string>>(); // deletion variant -> root keys
  const cps = new Map<string, string[]>();
  const keys = sortedBy(exact.keys(), (k) => [-exact.get(k)!, k]);
  for (const k of keys) cps.set(k, Array.from(k));
  for (const k of keys) {
    const kc = cps.get(k)!;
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
      for (const v of deletions(kc)) {
        if (!index.has(v)) index.set(v, new Set());
        index.get(v)!.add(k);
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

/** tokens: key, name, launched, mint. Kept tokens only. Returns every group of MIN_STORY
 * or more, ranked, without headlines. */
export function buildStories<T extends GroupToken>(tokens: T[]): Story<T>[] {
  const keyed = byKey(tokens);
  const stories: Omit<Story<T>, "rank">[] = [];
  for (const [root, keys] of merge(tokens)) {
    const group = byTime(keys.flatMap((k) => keyed.get(k) ?? []));
    if (group.length < MIN_STORY) continue;
    const variants = sortedBy(
      keys.map((k) => ({
        key: k,
        count: (keyed.get(k) ?? []).length,
        example: example((keyed.get(k) ?? []).map((t) => t.name)),
      })),
      (v) => [-v.count, v.key],
    );
    stories.push({
      root_key: root,
      theme: theme(group.map((t) => t.name)),
      count: group.length,
      span80_seconds: span80(group.map((t) => t.launched)),
      variants,
      tokens: group,
    });
  }
  return sortedBy(stories, (s) => [-s.count, s.span80_seconds, s.theme ?? "", s.root_key])
    .map((s, i) => ({ ...s, rank: i + 1 }));
}

/** The largest exact-key group with a printable name: [name, count]. Ties go to the key. */
export function mostCopied(tokens: GroupToken[]): [string | null, number] {
  const keyed = byKey(tokens);
  for (const k of sortedBy(keyed.keys(), (k) => [-keyed.get(k)!.length, k])) {
    const t = theme(keyed.get(k)!.map((x) => x.name));
    if (t) return [t, keyed.get(k)!.length];
  }
  return [null, 0];
}
