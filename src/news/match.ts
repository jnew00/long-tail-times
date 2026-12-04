/** Which saved headlines may stand beside a story: the deterministic half of news matching.
 * A model then chooses among these candidates (pick.ts); it never adds one. */
import { deathWords, namesBlocklist, type Blocklist } from "../builder/blocklist.ts";
import { normalise, key } from "../builder/normalise.ts";

export const NEWS_PER_STORY = 3;
export const CANDIDATES_PER_STORY = 60;

/** Headlines use the same blocklist as token names: death words allowed, self-harm not. */
export const newsBlocklist = namesBlocklist;

/** A price or a percentage: the front page shows no prices. */
const PRICE = /[$€£¥₿]\s?\d|\d\s?(%|percent\b|usd\b|dollars?\b)/i;

/** The words a headline must contain for a story: its theme word, or its theme's words in
 * order, less any death words (RIP Buffett -> buffett). Null when what is left is too short
 * to match safely. */
export function newsTerm(story: { word?: string | null; theme: string | null }, blocklist: Blocklist): string[] | null {
  let text = ` ${story.word ?? normalise(story.theme)} `;
  for (const [, term] of deathWords(blocklist).words) text = text.split(` ${term} `).join(" ");
  const words = text.split(" ").filter(Boolean);
  return words.length && key(words.join(" ")).length >= 4 ? words : null;
}

/** The term's words appear together, in order, as whole words of the headline. */
export function mentions(title: string, term: string[]): boolean {
  return ` ${normalise(title)} `.includes(` ${term.join(" ")} `);
}

/** No price, and nothing on the headline blocklist. */
export function printable(title: string, blocklist: Blocklist): boolean {
  return !PRICE.test(title) && newsBlocklist(blocklist).hit(title) === null;
}

export function candidates<T extends { title: string }>(news: T[], term: string[] | null, blocklist: Blocklist): T[] {
  if (!term) return [];
  const nb = newsBlocklist(blocklist);
  return news.filter((n) => mentions(n.title, term) && !PRICE.test(n.title) && nb.hit(n.title) === null)
    .slice(0, CANDIDATES_PER_STORY);
}
