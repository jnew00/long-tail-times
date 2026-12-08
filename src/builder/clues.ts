/** R24 clues: what a reader can follow up about a front-page story's names, from the database
 * alone, beside its news (src/news):
 * - web: the page a web search returned for what the names refer to (story_checks);
 * - listed: a coin CoinGecko already lists with the story's most common name and symbol, the
 *   token they copy (listed_checks);
 * - posts on X: posts its tokens link to in their CoinGecko token info (token_links), by an
 *   account judged a public figure or organisation (x_accounts) that X gives as its author
 *   (x_posts). A post's time is read from its id, which X builds from the time it was posted;
 * - series: one exact name and symbol launched SERIES_MIN or more times. */
import { deathWords, type Blocklist } from "./blocklist.ts";
import { printable } from "../news/match.ts";
import * as db from "./db.ts";

export const SERIES_MIN = 10; // launches of one exact name and symbol that make a series
export const SERIES_SHOWN = 3;
export const X_POSTS_SHOWN = 3;
export const LOOKUPS_PER_STORY = 40; // the story's most common name and symbol pairs looked up

export const CLUES_RULE =
  "a front-page story's clues are the page a web search by a model returned for what its names refer to, shown " +
  "with the page's own title and the date the search engine gives for it; a coin CoinGecko already lists with its " +
  "most common name and symbol on another address, from CoinGecko's search; the posts on X its tokens link to in " +
  "CoinGecko's token info, read for the first token of each of its " +
  `${LOOKUPS_PER_STORY} most common names and symbols; and the exact names and symbols launched ${SERIES_MIN} or more times. ` +
  "A post is shown only when a model has judged its account a public figure or organisation and X's oEmbed " +
  "endpoint gives that account as its author; its time is read from the post's id. A story whose page or names the " +
  "model finds racist or hateful, sexually explicit, sexualising a minor, or naming a private individual is left off the " +
  "front page. Clues are shown beside the tokens, not as claims about why they were launched";

export interface Series {
  name: string | null;
  symbol: string | null;
  count: number;
  hours: number; // UTC hours of the covered day with one of its launches
}

export interface XPost {
  handle: string; // as the first token linking it gave it
  name: string | null; // the account's display name on X, as oEmbed gave it
  id: string;
  url: string;
  posted_at: string;
  linked_by: number; // the story's looked-up tokens that link it
  first_link_at: string; // launch time of the first of them
}

export interface WebPage {
  title: string; // the page's own title, as the search engine gave it
  url: string;
  source: string; // the page's host
  published: string | null; // YYYY-MM-DD, as the search engine gave it
}

export interface ListedCoin {
  id: string; // CoinGecko's coin id
  name: string;
  symbol: string;
}

export interface StoryClues {
  looked_up: number; // the story's tokens whose links were looked up
  web: WebPage | null;
  listed: ListedCoin | null;
  series: Series[];
  x_posts: XPost[];
}

// Sites whose pages are posts by anyone, or that list, trade or chart tokens: a web clue is a
// news or reference page, and a person's post is shown only by the checks above.
const BARRED_HOSTS = [
  "x.com", "twitter.com", "t.co", "tiktok.com", "instagram.com", "facebook.com", "threads.net", "threads.com",
  "reddit.com", "youtube.com", "youtu.be", "t.me", "telegram.org", "discord.com", "discord.gg", "linkedin.com",
  "medium.com", "quora.com", "pinterest.com", "tumblr.com", "bsky.app", "truthsocial.com", "kick.com", "twitch.tv",
  "pump.fun", "letsbonk.fun", "bonk.fun", "etchy.fun", "moonshot.money", "dexscreener.com", "geckoterminal.com",
  "coingecko.com", "coinmarketcap.com", "birdeye.so", "solscan.io", "solana.fm", "phantom.com", "phantom.app",
  "jup.ag", "raydium.io", "meteora.ag", "dextools.io", "gmgn.ai", "bullx.io", "axiom.trade", "photon-sol.tinyastro.io",
  "binance.com", "coinbase.com", "kraken.com", "okx.com", "bybit.com", "mexc.com", "gate.com", "gate.io", "kucoin.com",
  "bitget.com", "coinpaprika.com", "livecoinwatch.com", "cryptorank.io", "coinstats.app", "coincarp.com",
];
export const barredHost = (host: string): boolean =>
  BARRED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));

/** The page a story's web search returned, when it may be shown. */
export function webPage(check: db.StoryCheck | undefined, blocklist: Blocklist): WebPage | null {
  if (!check || check.sensitive || !check.url || !check.title || !check.source) return null;
  if (barredHost(check.source)) return null;
  // As for a news headline: an http(s) link, a named source, no price, and the blocklist passed.
  if (!printable({ url: check.url, title: check.title, source_name: check.source }, blocklist)) return null;
  if (blocklist.hit(check.title) !== null || blocklist.hit(check.source) !== null) return null;
  return { title: check.title, url: check.url, source: check.source, published: check.published };
}

/** The listed coin a story's check found, when it may be shown: only for the name and symbol the
 * story still has most often, as the check searched them. */
export function listedCoin(check: db.ListedCheck | undefined, top: { name: string | null; symbol: string | null } | undefined, blocklist: Blocklist): ListedCoin | null {
  if (!check?.coin_id || !check.coin_name || !check.coin_symbol || !check.coin_mint) return null;
  if (!top || check.name !== top.name || check.symbol !== top.symbol) return null;
  if (blocklist.hit(check.coin_name, check.coin_symbol) !== null) return null;
  return { id: check.coin_id, name: check.coin_name, symbol: check.coin_symbol };
}

/** A display name, when the blocklist passes it. */
export const shownName = (name: string | null | undefined, blocklist: Blocklist): string | null =>
  name && blocklist.hit(name) === null ? name : null;

const X_EPOCH = 1288834974657n; // X's ids count milliseconds from 4 Nov 2010 01:42:54.657 UTC
// X and the mirrors people paste its posts from.
export const X_HOSTS = new Set(["x.com", "twitter.com", "fxtwitter.com", "vxtwitter.com", "fixupx.com", "fixvx.com"]);
const NOT_ACCOUNTS = new Set(["i", "intent", "home", "search", "share", "hashtag", "explore"]);
const PATH = /^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{15,20})(?:\/.*)?$/i;
const BARE = /^@?([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{15,20})(?:[/?#].*)?$/i;

/** When a post was published, from its id; null for an id X did not build from a time. */
export function postedAt(id: string): string | null {
  const ms = (BigInt(id) >> 22n) + X_EPOCH;
  return ms > X_EPOCH ? db.iso(new Date(Number(ms))) : null;
}

/** A token's links as texts: its twitter_handle and each of its websites. */
export function linkTexts(l: db.TokenLinks): { text: string; handleField: boolean }[] {
  let sites: unknown;
  try {
    sites = JSON.parse(l.websites);
  } catch {
    sites = [];
  }
  return [
    ...(l.twitter ? [{ text: l.twitter.trim(), handleField: true }] : []),
    ...(Array.isArray(sites) ? sites.filter((x): x is string => typeof x === "string").map((text) => ({ text: text.trim(), handleField: false })) : []),
  ];
}

/** The post a link names: a post URL on X or a mirror, or, in the twitter_handle field, HANDLE/status/ID. */
function postOf(text: string, handleField: boolean): { handle: string; id: string } | null {
  let m: RegExpExecArray | null = null;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
    if (X_HOSTS.has(u.hostname.toLowerCase().replace(/^(?:www|mobile)\./, ""))) m = PATH.exec(u.pathname);
  } catch {
    // not a URL
  }
  m ??= handleField ? BARE.exec(text) : null;
  return m && !NOT_ACCOUNTS.has(m[1].toLowerCase()) ? { handle: m[1], id: m[2] } : null;
}

/** The posts on X a token's info links to, each once: a post is its handle (any case) and id. */
export function linkedPosts(l: db.TokenLinks): { handle: string; id: string }[] {
  const out = new Map<string, { handle: string; id: string }>();
  for (const { text, handleField } of linkTexts(l)) {
    const p = postOf(text, handleField);
    if (p && !out.has(`${p.handle.toLowerCase()}/${p.id}`)) out.set(`${p.handle.toLowerCase()}/${p.id}`, p);
  }
  return [...out.values()];
}

/** Every lowercase handle linked by these tokens' looked-up links. */
export const linkedHandles = (links: Iterable<db.TokenLinks>) =>
  [...new Set([...links].flatMap((l) => linkedPosts(l).map((p) => p.handle.toLowerCase())))];

type Token = { mint: string; name: string | null; symbol: string | null; launched_at: string };
const order = (t: Token) => `${t.launched_at} ${t.mint}`;

/** Each exact name and symbol among the tokens: its count, the UTC hours it launched in and its
 * first token, most common first, then by first launch. */
/** A story's exact names and symbols, most common first, then by first launch. */
export function namePairs(tokens: Token[]) {
  const out = new Map<string, { name: string | null; symbol: string | null; count: number; hours: Set<string>; first: Token }>();
  for (const t of tokens) {
    const k = JSON.stringify([t.name, t.symbol]);
    let p = out.get(k);
    if (!p) out.set(k, p = { name: t.name, symbol: t.symbol, count: 0, hours: new Set(), first: t });
    p.count++;
    p.hours.add(t.launched_at.slice(11, 13));
    if (order(t) < order(p.first)) p.first = t;
  }
  return [...out.values()].sort((a, b) => b.count - a.count || (order(a.first) < order(b.first) ? -1 : 1));
}

/** The first token of each of the story's LOOKUPS_PER_STORY most common exact names and
 * symbols: the ones whose links are looked up and counted. */
export const lookupMints = (tokens: Token[]): string[] => namePairs(tokens).slice(0, LOOKUPS_PER_STORY).map((p) => p.first.mint);

/** The posts whose author is to be checked: those linked by the sample under a handle that may be named. */
export function postsToVerify(tokens: Token[], links: Map<string, db.TokenLinks>, publicHandles: Map<string, number>): string[] {
  return [...new Set(lookupMints(tokens).flatMap((m) => {
    const l = links.get(m);
    return l ? linkedPosts(l).filter((p) => publicHandles.get(p.handle.toLowerCase()) === 1).map((p) => p.id) : [];
  }))];
}

/** A story's clues. tokens are in launch order; links are the looked-up tokens' links; public
 * maps a lowercase handle to its judgment and authors a post id to its author's lowercase handle;
 * dayEnd is the end of the covered day. */
export function storyClues(
  tokens: Token[], links: Map<string, db.TokenLinks>, publicHandles: Map<string, number>, authors: Map<string, string | null>,
  blocklist: Blocklist, dayEnd: string, names: Map<string, string | null> = new Map(), check?: db.StoryCheck,
  listed?: db.ListedCheck,
): StoryClues {
  const death = deathWords(blocklist);
  const all = namePairs(tokens);
  const series = all
    .filter((p) => p.count >= SERIES_MIN && death.hit(p.name, p.symbol) === null)
    .slice(0, SERIES_SHOWN)
    .map(({ name, symbol, count, hours }) => ({ name, symbol, count, hours: hours.size }));

  const posts = new Map<string, { handle: string; id: string; linked: number; first: Token }>();
  let lookedUp = 0;
  for (const t of all.slice(0, LOOKUPS_PER_STORY).map((p) => p.first)) {
    const l = links.get(t.mint);
    if (!l) continue;
    lookedUp++;
    for (const p of linkedPosts(l)) {
      const k = `${p.handle.toLowerCase()}/${p.id}`;
      const x = posts.get(k);
      if (!x) posts.set(k, { handle: p.handle, id: p.id, linked: 1, first: t });
      else {
        x.linked++;
        if (order(t) < order(x.first)) x.first = t;
      }
    }
  }
  const shown = new Set<string>();
  const x_posts = [...posts.values()]
    .map((x) => ({ x, posted: postedAt(x.id) }))
    .filter(({ x, posted }) =>
      posted !== null && posted < dayEnd && publicHandles.get(x.handle.toLowerCase()) === 1 &&
      authors.get(x.id) === x.handle.toLowerCase() && blocklist.hit(x.handle) === null)
    .sort((a, b) => b.x.linked - a.x.linked || (order(a.x.first) < order(b.x.first) ? -1 : 1))
    .filter(({ x }) => !shown.has(x.id) && shown.add(x.id))
    .slice(0, X_POSTS_SHOWN)
    .map(({ x, posted }) => ({
      handle: x.handle, name: shownName(names.get(x.id), blocklist), id: x.id, url: `https://x.com/${x.handle}/status/${x.id}`,
      posted_at: posted!, linked_by: x.linked, first_link_at: x.first.launched_at,
    }));
  return { looked_up: lookedUp, web: webPage(check, blocklist), listed: listedCoin(listed, all[0], blocklist), series, x_posts };
}
