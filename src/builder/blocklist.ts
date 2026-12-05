/** Blocklist (PRD pipeline step 4). Runs on name and symbol before grouping.
 *
 * blocklist.txt lines are `category  match  term`:
 *   word  the term (one or more words) appears as whole words in the normalised text
 *   stem  the term appears anywhere in the text with spaces removed
 *
 * The file stays at builder/blocklist.txt, where the Python builder reads it. This module
 * takes its text, so a Worker can import it as a Text module. */
import { display, key, normalise, visible } from "./normalise.ts";
import { normalize, split, strip } from "./unicode.ts";

/** The file's last line: a list without it may have been cut short. */
export const END_LINE = "# end of blocklist";
/** Fewer entries than this and the file is taken to be damaged. Lower it when the list is
 * shortened on purpose. */
export const MIN_ENTRIES = 150;

/** Letters of other scripts that look like Latin ones (after casefolding), and Latin letters
 * that NFKD does not take apart. */
const LOOKALIKE = new Map(Object.entries({
  "а": "a", "в": "b", "г": "r", "е": "e", "ё": "e", "к": "k", "м": "m", "н": "h", "о": "o", "п": "n", "р": "p", "с": "c",
  "т": "t", "у": "y", "х": "x", "ш": "w", "ъ": "b", "ь": "b", "ѕ": "s", "і": "i", "ї": "i", "ј": "j", "ԁ": "d", "ӏ": "l",
  "ԛ": "q", "ԝ": "w", "ү": "y", "һ": "h", "ѵ": "v", "ҫ": "c", "ӧ": "o",
  "α": "a", "β": "b", "γ": "y", "ε": "e", "η": "n", "ι": "i", "κ": "k", "μ": "u", "ν": "v", "ο": "o", "π": "n", "ρ": "p",
  "σ": "o", "ς": "c", "τ": "t", "υ": "u", "χ": "x", "ω": "w",
  "օ": "o", "ս": "u", "ո": "n",
  "ı": "i", "ł": "l", "ø": "o", "đ": "d", "ħ": "h", "ŧ": "t", "ƀ": "b", "ɑ": "a", "ɡ": "g", "ɪ": "i", "ʏ": "y", "ᴀ": "a",
}));
/** Digits and signs used as letters. 1 reads as i or l: each 1 both ways (see lettersForms). */
const DIGIT = new Map(Object.entries({ "0": "o", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g" }));
const SIGN = new Map(Object.entries({ "@": "a", "$": "s", "!": "i", "|": "l" }));
const SIGNS_IN_WORD = /[@$!|]+(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}])[@$!|]+/gu;
const LETTER = /\p{L}/u;
/** Endings glued onto a term to dodge a whole-word match: token-name endings for any term of
 * four letters or more (three for slurs, sexual terms and profanity), and plurals too for slurs
 * and sexual terms. Never for death words: DeadCat is a market phrase, and a death word in a
 * headline is taken as a report of a death. */
const TOKEN_ENDINGS = ["coin", "token", "inu", "ai", "dog", "cat", "sol", "moon"];
const PLURAL_ENDINGS = ["s", "es", "z", "x"];
const PLURAL_CATEGORIES = new Set(["slur", "sexual"]);
/** Categories whose terms are also matched with letters stretched (fuuck, niggger): each run of a
 * letter at least as long as in the term. Violence and minors terms are everyday words that
 * stretch into names (shot, shoot; kid, Kidd), so they match only as spelled. */
const STRETCH_CATEGORIES = new Set(["slur", "sexual", "profanity"]);

const collapse = (s: string) => s.replace(/(\p{L})\1+/gu, "$1");

/** How many times each letter repeats in a row: "boob" is [1, 2, 1]. */
function runs(s: string): number[] {
  const out: number[] = [];
  let prev = "";
  for (const c of s) {
    if (c === prev) out[out.length - 1]++;
    else out.push(1);
    prev = c;
  }
  return out;
}

interface Term {
  hit: Hit;
  term: string;
  runs: number[];
  stretch: boolean;
  glue: boolean;
  plural: boolean;
}

/** Single letters in a row as one word: "f u c k" (dots or spaces between) as "fuck". */
function joinSingles(norm: string): string {
  const out: string[] = [];
  let run = "";
  for (const w of norm.split(" ")) {
    if (Array.from(w).length === 1) run += w;
    else {
      if (run) out.push(run);
      run = "";
      out.push(w);
    }
  }
  if (run) out.push(run);
  return out.join(" ");
}

const ONE = "\u0001"; // a 1 to read as i or l
const MAX_ONES = 4; // more 1s than this are read all as i, then all as l

/** The text read as plain letters: signs inside words, look-alike letters and digits in words
 * that have letters, as the Latin letters they stand for; one form for each reading of the 1s.
 * Full-width and other compatibility forms are folded first, as display() shows them. */
function lettersForms(text: string): string[] {
  const signed = normalize("NFKC", visible(text)).replace(SIGNS_IN_WORD, (m) => Array.from(m, (c) => SIGN.get(c)!).join(""));
  const base = normalise(signed).split(" ")
    .map((w) => (LETTER.test(w) ? Array.from(w, (c) => LOOKALIKE.get(c) ?? (c === "1" ? ONE : DIGIT.get(c)) ?? c).join("") : w))
    .join(" ");
  const parts = base.split(ONE);
  if (parts.length === 1) return [base];
  if (parts.length - 1 > MAX_ONES) return [parts.join("i"), parts.join("l")];
  let forms = [parts[0]];
  for (const p of parts.slice(1)) forms = forms.flatMap((f) => [f + "i" + p, f + "l" + p]);
  return forms;
}

export type Entry = [category: string, match: string, term: string];

/** Self-harm terms stay blocked everywhere. */
export const SELF_HARM = ["kys", "kill yourself", "suicide"];

/** As token names and news headlines use it: everything except death words, which may
 * describe a public figure's death (RIP Buffett). */
export const namesBlocklist = (b: Blocklist) => b.except("death", SELF_HARM);

/** Death words alone, without the self-harm terms namesBlocklist still blocks. */
export const deathWords = (b: Blocklist) => b.only("death", SELF_HARM);
export type Hit = [category: string, term: string];

export class Blocklist {
  sha256: string | null;
  words: Hit[] = [];
  stems: Hit[] = [];
  private index: { shapes: Map<string, Term[]>; stems: [Hit, RegExp][] } | null = null;

  constructor(entries: Iterable<Entry>, sha256: string | null = null) {
    this.sha256 = sha256;
    for (const [category, match, raw] of entries) {
      const term = normalise(raw);
      if (!term) continue;
      if (match === "word") this.words.push([category, term]);
      else if (match === "stem") this.stems.push([category, key(term)]);
      else throw new Error(`unknown match type '${match}' for '${term}'`);
    }
  }

  /** Blocklist.load(): parse the file's text; sha256 is the SHA-256 of its UTF-8 bytes. The
   * text must be the whole file (see complete). */
  static async fromText(text: string): Promise<Blocklist> {
    return new Blocklist(parse(complete(text)), await sha256Hex(text));
  }

  /** A copy without one category's entries, apart from the terms in keep. */
  except(category: string, keep: string[] = []): Blocklist {
    const b = new Blocklist([], this.sha256);
    const words = new Set(keep.map((t) => normalise(t)));
    const stems = new Set(keep.map((t) => key(normalise(t))));
    b.words = this.words.filter(([c, t]) => c !== category || words.has(t));
    b.stems = this.stems.filter(([c, t]) => c !== category || stems.has(t));
    return b;
  }

  /** A copy with only one category's entries, less the terms in drop. */
  only(category: string, drop: string[] = []): Blocklist {
    const b = new Blocklist([], this.sha256);
    const words = new Set(drop.map((t) => normalise(t)));
    const stems = new Set(drop.map((t) => key(normalise(t))));
    b.words = this.words.filter(([c, t]) => c === category && !words.has(t));
    b.stems = this.stems.filter(([c, t]) => c === category && !stems.has(t));
    return b;
  }

  /** The first (category, term) matched in any text, or null. Each text is checked as it is:
   * quotation marks as spaces (Moon“Death”), quotation marks deleted (as"sassination), and as
   * display() shows it. Then as respelled: invisible characters dropped, look-alike letters,
   * digits and signs read as letters (f4ck, sh!t), single letters in a row joined (f.u.c.k),
   * doubled letters read once (fuuck), and slurs and sexual terms with an ending glued on. */
  hit(...texts: (string | null | undefined)[]): Hit | null {
    for (const text of texts) {
      if (!text) continue;
      // Python checks a set of the three forms, in hash order; this checks them in this order.
      const forms = new Set([normalise(text), normalise(text, true), normalise(display(text))]);
      for (const norm of forms) {
        if (!norm) continue;
        const padded = ` ${norm} `;
        for (const [category, term] of this.words) if (padded.includes(` ${term} `)) return [category, term];
        const compact = key(norm);
        for (const [category, stem] of this.stems) if (compact.includes(stem)) return [category, stem];
      }
      const respelled = new Set<string>();
      for (const letters of lettersForms(text)) respelled.add(letters).add(joinSingles(letters));
      for (const form of respelled) {
        const h = this.respelledHit(form);
        if (h) return h;
      }
    }
    return null;
  }

  private respelledHit(form: string): Hit | null {
    const ix = (this.index ??= this.buildIndex());
    const padded = ` ${form} `;
    for (const [category, term] of this.words) if (term.includes(" ") && padded.includes(` ${term} `)) return [category, term];
    const compact = key(form);
    for (const [h, stem] of ix.stems) if (stem.test(compact)) return h;
    const lookup = (w: string, need: "glue" | "plural" | null): Hit | null => {
      for (const t of ix.shapes.get(collapse(w)) ?? []) {
        if ((need === "glue" && !t.glue) || (need === "plural" && !t.plural)) continue;
        if (w === t.term) return t.hit;
        const r = runs(w);
        if (t.stretch && r.length === t.runs.length && r.every((n, i) => n >= t.runs[i])) return t.hit;
      }
      return null;
    };
    for (const w of form.split(" ")) {
      if (!w) continue;
      const h = lookup(w, null);
      if (h) return h;
      for (const [ends, need] of [[TOKEN_ENDINGS, "glue"], [PLURAL_ENDINGS, "plural"]] as const) {
        for (const end of ends) {
          // A three-letter term takes only endings of three letters or more (Assai stays).
          if (w.length > end.length + 2 && w.endsWith(end) && (end.length >= 3 || need === "plural" || w.length - end.length > 3)) {
            const g = lookup(w.slice(0, -end.length), need);
            if (g) return g;
          }
        }
      }
    }
    return null;
  }

  private buildIndex() {
    const shapes = new Map<string, Term[]>();
    for (const h of this.words) {
      const [category, term] = h;
      if (term.includes(" ") || Array.from(term).length < 3) continue;
      const t: Term = {
        hit: h, term, runs: runs(term), stretch: STRETCH_CATEGORIES.has(category),
        glue: category !== "death" && (Array.from(term).length >= 4 || STRETCH_CATEGORIES.has(category)),
        plural: PLURAL_CATEGORIES.has(category),
      };
      const k = collapse(term);
      shapes.set(k, [...(shapes.get(k) ?? []), t]);
    }
    const escape = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const stems: [Hit, RegExp][] = this.stems.map((h) => {
      const [category, stem] = h;
      if (!STRETCH_CATEGORIES.has(category)) return [h, new RegExp(escape(stem), "u")];
      const letters = Array.from(collapse(stem));
      return [h, new RegExp(letters.map((c, i) => `${escape(c)}{${runs(stem)[i]},}`).join(""), "u")];
    });
    return { shapes, stems };
  }
}

/** The text, if it is the whole blocklist: it ends with END_LINE and has at least MIN_ENTRIES
 * entries. A file cut short or emptied would let everything through, so this throws instead. */
export function complete(text: string): string {
  const last = text.trimEnd().split(/\r\n|\r|\n/).at(-1)?.trim();
  if (last !== END_LINE) throw new Error(`the blocklist does not end with '${END_LINE}': it may have been cut short`);
  const n = parse(text).length;
  if (n < MIN_ENTRIES) throw new Error(`the blocklist has ${n} entries, fewer than ${MIN_ENTRIES}: it may be damaged`);
  return text;
}

/** The file's lines as entries: `#` starts a comment, blank lines are skipped. */
export function parse(text: string): Entry[] {
  const entries: Entry[] = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = strip(raw.split("#")[0]);
    if (!line) continue;
    const parts = split(line, 2);
    if (parts.length !== 3) throw new Error(`expected 3 fields, got ${parts.length}: ${line}`);
    entries.push(parts as Entry);
  }
  return entries;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
