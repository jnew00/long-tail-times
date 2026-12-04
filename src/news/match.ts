/** Which saved headlines may stand beside a story: the deterministic half of news matching.
 * A model then chooses among these candidates (pick.ts); it never adds one. */
import { deathWords, namesBlocklist, type Blocklist } from "../builder/blocklist.ts";
import { webUrl } from "../collector/news.ts";
import { normalise, key } from "../builder/normalise.ts";

export const NEWS_PER_STORY = 3;
export const CANDIDATES_PER_STORY = 60;

/** Headlines use the same blocklist as token names: death words allowed, self-harm not. */
export const newsBlocklist = namesBlocklist;

/** A price or a percentage, with a symbol or currency code on either side: the page shows no prices. */
const CODES = "usd|usdt|usdc|eur|gbp|jpy|cny|aud|cad|chf|inr|krw";
const PRICE = new RegExp(`[$€£¥₿]\\s?\\d|\\b(${CODES})\\s?\\d|\\d\\s?(%|percent\\b|(${CODES})\\b|dollars?\\b|bucks\\b)`, "i");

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

/** Fit to print beside a story: an http(s) link, a named outlet, no price in the headline,
 * and nothing on the blocklist in the headline or the outlet's name. */
export function printable(n: { url: string; title: string; source_name: string | null }, blocklist: Blocklist): boolean {
  return webUrl(n.url) !== null && !!n.source_name && !PRICE.test(n.title) && newsBlocklist(blocklist).hit(n.title, n.source_name) === null;
}

/** The headlines a model may choose from for one story, earliest first. */
export function candidates<T extends { url: string; title: string; source_name: string | null }>(
  news: T[], term: string[] | null, blocklist: Blocklist,
): T[] {
  if (!term) return [];
  return news.filter((n) => mentions(n.title, term) && printable(n, blocklist)).slice(0, CANDIDATES_PER_STORY);
}
