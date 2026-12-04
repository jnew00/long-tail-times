/** Blocklist (PRD pipeline step 4). Runs on name and symbol before grouping.
 *
 * blocklist.txt lines are `category  match  term`:
 *   word  the term (one or more words) appears as whole words in the normalised text
 *   stem  the term appears anywhere in the text with spaces removed
 *
 * The file stays at builder/blocklist.txt, where the Python builder reads it. This module
 * takes its text, so a Worker can import it as a Text module. */
import { display, key, normalise } from "./normalise.ts";
import { split, strip } from "./unicode.ts";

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

  /** Blocklist.load(): parse the file's text; sha256 is the SHA-256 of its UTF-8 bytes. */
  static async fromText(text: string): Promise<Blocklist> {
    return new Blocklist(parse(text), await sha256Hex(text));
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

  /** The first (category, term) matched in any text, or null. Each text is checked three
   * ways: quotation marks as spaces (Moon“Death”), quotation marks deleted
   * (as"sassination), and as display() shows it. */
  hit(...texts: (string | null | undefined)[]): Hit | null {
    for (const text of texts) {
      // Python checks a set of the three forms, in hash order; this checks them in this order.
      const forms = new Set([normalise(text), normalise(text, true), normalise(display(text))]);
      for (const norm of forms) {
        if (!norm) continue;
        const padded = ` ${norm} `;
        for (const [category, term] of this.words) if (padded.includes(` ${term} `)) return [category, term];
        const compact = key(norm);
        for (const [category, stem] of this.stems) if (compact.includes(stem)) return [category, stem];
      }
    }
    return null;
  }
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
