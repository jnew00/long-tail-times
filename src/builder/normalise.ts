/** Token-name normalisation (PRD pipeline step 3) and the display rules for names. */
import {
  RE_NONSPACE, RE_SPACE, casefold, isAlnum, isCombining, isQuote, len, normalize, rstrip, split,
} from "./unicode.ts";

export const FILLER = new Set(["coin", "token", "official"]);

export const APOSTROPHES = new Set(["'", "’", "`"]);

export const MAX_THEME_WORDS = 8;
export const ABBREVIATIONS = new Set("mr mrs ms dr st jr sr vs mt ft no".split(" "));
// Python: r"(\S*?)([.!?;:])\s", with re's Unicode \s and \S.
const SENTENCE_BREAK = new RegExp(`(${RE_NONSPACE}*?)([.!?;:])${RE_SPACE}`, "gu");

const inWord = (s: string[], i: number) => 0 < i && i < s.length - 1 && isAlnum(s[i - 1]) && isAlnum(s[i + 1]);

/** Lowercase, fold compatibility forms and accents, replace punctuation and emoji with
 * spaces, drop filler words. Returns words joined by single spaces. dropQuotes deletes
 * quotation marks instead, as display() does; the blocklist checks both forms. */
export function normalise(name: string | null | undefined, dropQuotes = false): string {
  if (!name) return "";
  let s = casefold(normalize("NFKC", name));
  let t = "";
  for (const c of normalize("NFKD", s)) if (!isCombining(c)) t += c;
  s = normalize("NFC", t);
  t = "";
  for (const c of s) if (!(dropQuotes && isQuote(c))) t += isAlnum(c) ? c : " ";
  return t.split(" ").filter((w) => w && !FILLER.has(w)).join(" ");
}

/** Exact-match key: the normalised name without spaces. */
export const key = (normalised: string) => normalised.replaceAll(" ", "");

/** True if text has a quotation mark, other than an apostrophe inside a word. */
export function hasQuotation(text: string | null | undefined): boolean {
  const s = Array.from(normalize("NFKC", text || ""));
  return s.some((c, i) => isQuote(c) && !(APOSTROPHES.has(c) && inWord(s, i)));
}

/** A token name as a reader sees it: no quotation marks, single spaces. */
export function display(name: string | null | undefined): string {
  const s = Array.from(normalize("NFKC", name || ""));
  const kept = s.filter((c, i) => !(isQuote(c) && !(APOSTROPHES.has(c) && inWord(s, i))));
  return split(kept.join("")).join(" ");
}

/** The name as a headline theme, or null if it reads as more than a name: over
 * MAX_THEME_WORDS words, or a second sentence (". ", "! ", "? ", "; ", ": "). A full stop
 * after an initial or a common abbreviation (U.S., Mr.) is allowed. Trailing punctuation
 * is dropped. */
export function printableTheme(name: string | null | undefined): string | null {
  const s = rstrip(display(name), ".!?,;: ");
  if (!s || split(s).length > MAX_THEME_WORDS) return null;
  for (const m of s.matchAll(SENTENCE_BREAK)) {
    // re.sub(r"\W", "", ...): keep str.isalnum() characters and the underscore.
    const last = Array.from(m[1].split(".").at(-1)!).filter((c) => c === "_" || isAlnum(c)).join("");
    if (!(m[2] === "." && (len(last) === 1 || ABBREVIATIONS.has(last.toLowerCase())))) return null;
  }
  return s;
}
