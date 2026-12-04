/** Python's str and unicodedata semantics, as the builder uses them. Properties come from
 * tables generated from Python (unicode_data.ts), so they do not depend on the runtime's
 * ICU; only normalize() does. Strings are handled as code points, as Python indexes them. */
import {
  ALNUM, CASEFOLD_MULTI, CASEFOLD_RUNS, COMBINING, DECIMAL, DIGIT, NFKD_OVERRIDES, QUOTE, SPACE,
} from "./unicode_data.ts";

function decode(enc: readonly number[]): Uint32Array {
  const out = new Uint32Array(enc.length);
  let end = -1;
  for (let i = 0; i < enc.length; i += 2) {
    const start = end + 1 + enc[i];
    end = start + enc[i + 1] - 1;
    out[i] = start;
    out[i + 1] = end;
  }
  return out;
}

function has(r: Uint32Array, cp: number): boolean {
  let lo = 0;
  let hi = r.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cp < r[2 * mid]) hi = mid - 1;
    else if (cp > r[2 * mid + 1]) lo = mid + 1;
    else return true;
  }
  return false;
}

const R_ALNUM = decode(ALNUM);
const R_DECIMAL = decode(DECIMAL);
const R_DIGIT = decode(DIGIT);
const R_SPACE = decode(SPACE);
const R_COMBINING = decode(COMBINING);
const R_QUOTE = decode(QUOTE);

const FOLD = new Map<number, string>();
for (let i = 0; i < CASEFOLD_RUNS.length; i += 4) {
  const [start, count, step, delta] = CASEFOLD_RUNS.slice(i, i + 4);
  for (let k = 0; k < count; k++) FOLD.set(start + k * step, String.fromCodePoint(start + k * step + delta));
}
for (let i = 0; i < CASEFOLD_MULTI.length; i += 2) FOLD.set(CASEFOLD_MULTI[i] as number, CASEFOLD_MULTI[i + 1] as string);

const OVERRIDE = new Map<string, string>();
for (let i = 0; i < NFKD_OVERRIDES.length; i += 2) {
  OVERRIDE.set(String.fromCodePoint(NFKD_OVERRIDES[i] as number), NFKD_OVERRIDES[i + 1] as string);
}
const OVERRIDE_RE = OVERRIDE.size
  ? new RegExp(`[${[...OVERRIDE.keys()].map((c) => `\\u{${c.codePointAt(0)!.toString(16)}}`).join("")}]`, "gu")
  : null;

const cp = (c: string) => c.codePointAt(0)!;

/** str.isalnum() on one character. */
export const isAlnum = (c: string) => has(R_ALNUM, cp(c));
/** str.isdecimal() on one character: what re's \d matches. */
export const isDecimal = (c: string) => has(R_DECIMAL, cp(c));
/** str.isdigit() on one character. */
export const isDigit = (c: string) => has(R_DIGIT, cp(c));
/** str.isspace() on one character: what re's \s matches. */
export const isSpace = (c: string) => has(R_SPACE, cp(c));
/** unicodedata.combining(c) != 0. */
export const isCombining = (c: string) => has(R_COMBINING, cp(c));
/** builder.normalise._is_quote(c). */
export const isQuote = (c: string) => has(R_QUOTE, cp(c));

/** The value of a decimal digit (any script), as int() reads it. */
export function decimalValue(c: string): number {
  const x = cp(c);
  let lo = 0;
  let hi = R_DECIMAL.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (x < R_DECIMAL[2 * mid]) hi = mid - 1;
    else if (x > R_DECIMAL[2 * mid + 1]) lo = mid + 1;
    else return (x - R_DECIMAL[2 * mid]) % 10;
  }
  return -1;
}

/** A character class source (for a u-flag RegExp) matching the same code points as a table. */
function charClass(r: Uint32Array, negate: boolean): string {
  const hex = (n: number) => `\\u{${n.toString(16)}}`;
  let body = "";
  for (let i = 0; i < r.length; i += 2) body += r[i] === r[i + 1] ? hex(r[i]) : `${hex(r[i])}-${hex(r[i + 1])}`;
  return `[${negate ? "^" : ""}${body}]`;
}
/** re's \s, \S and \d (str patterns) as RegExp source for the u flag. */
export const RE_SPACE = charClass(R_SPACE, false);
export const RE_NONSPACE = charClass(R_SPACE, true);
export const RE_DECIMAL = charClass(R_DECIMAL, false);

/** str.casefold(). */
export function casefold(s: string): string {
  let out = "";
  for (const c of s) out += FOLD.get(cp(c)) ?? c;
  return out;
}

/** unicodedata.normalize(form, s). */
export function normalize(form: "NFC" | "NFKC" | "NFKD", s: string): string {
  if (OVERRIDE_RE && form !== "NFC") s = s.replace(OVERRIDE_RE, (c) => OVERRIDE.get(c)!);
  return s.normalize(form);
}

/** str.split() with no separator, optionally with maxsplit. */
export function split(s: string, maxsplit = -1): string[] {
  const out: string[] = [];
  const cs = Array.from(s);
  let i = 0;
  while (i < cs.length) {
    while (i < cs.length && isSpace(cs[i])) i++;
    if (i >= cs.length) break;
    if (maxsplit >= 0 && out.length === maxsplit) {
      out.push(cs.slice(i).join(""));
      break;
    }
    const start = i;
    while (i < cs.length && !isSpace(cs[i])) i++;
    out.push(cs.slice(start, i).join(""));
  }
  return out;
}

/** str.strip() with no argument. */
export function strip(s: string): string {
  const cs = Array.from(s);
  let i = 0;
  let j = cs.length;
  while (i < j && isSpace(cs[i])) i++;
  while (j > i && isSpace(cs[j - 1])) j--;
  return cs.slice(i, j).join("");
}

/** str.rstrip(chars). */
export function rstrip(s: string, chars: string): string {
  const set = new Set(chars);
  const cs = Array.from(s);
  let j = cs.length;
  while (j > 0 && set.has(cs[j - 1])) j--;
  return cs.slice(0, j).join("");
}

/** len(s): code points, not UTF-16 units. */
export function len(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** Python's string order (by code point), where JavaScript's < compares UTF-16 units. */
export function cmp(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    let x = a.charCodeAt(i);
    let y = b.charCodeAt(i);
    if (x === y) continue;
    // Surrogates (astral code points) sort after U+E000..U+FFFF.
    if (x >= 0xd800 && y >= 0xd800) {
      x = x >= 0xe000 ? x - 0x800 : x + 0x2000;
      y = y >= 0xe000 ? y - 0x800 : y + 0x2000;
    }
    return x - y;
  }
  return a.length - b.length;
}
