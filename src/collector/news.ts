/** CoinGecko's crypto news feed: read from page 1 until a page holds nothing new, store what is new. */
import type { Db } from "../db/types.ts";
import { get, type Api, type Options } from "./feed.ts";
import { nowIso } from "./poll.ts";

export const NEWS = "/news";
export const NEWS_PER_PAGE = 20;
export const MAX_NEWS_PAGES = 20; // the feed keeps its latest 400 headlines

export interface NewsItem {
  url: string;
  title: string;
  source_name: string | null;
  author: string | null;
  posted_at: string;
  related_coin_ids: string[];
}

const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);

/** An absolute http(s) URL; anything else (javascript:, relative) is never saved or linked. */
export function webUrl(x: unknown): string | null {
  const s = str(x);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? s : null;
  } catch {
    return null;
  }
}

/** Items with a url, a title and a parseable posted_at, posted_at as YYYY-MM-DDTHH:MM:SSZ. */
export function parseNews(body: unknown): NewsItem[] {
  const list = Array.isArray(body) ? body : (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(list)) return [];
  const out: NewsItem[] = [];
  for (const i of list as Record<string, unknown>[]) {
    const url = webUrl(i?.url), title = str(i?.title), posted = str(i?.posted_at);
    const t = posted ? Date.parse(posted) : NaN;
    if (!url || !title || Number.isNaN(t)) continue;
    out.push({
      url, title,
      source_name: str(i.source_name),
      author: str(i.author),
      posted_at: nowIso(new Date(t)),
      related_coin_ids: Array.isArray(i.related_coin_ids) ? i.related_coin_ids.filter((c): c is string => typeof c === "string") : [],
    });
  }
  return out;
}

/** Insert what is new; return how many were new. */
export async function storeNews(db: Db, items: NewsItem[], stamp: string): Promise<number> {
  if (!items.length) return 0;
  const results = await db.batch(items.map((n) =>
    db.prepare("INSERT OR IGNORE INTO news VALUES (?,?,?,?,?,?,?)").bind(
      n.url, n.title, n.source_name, n.author, n.posted_at, JSON.stringify(n.related_coin_ids), stamp)));
  return results.reduce((a, r) => a + (r.meta?.changes ?? 0), 0);
}

/** A poll that stopped early: the next one reads every page instead of stopping at saved headlines. */
export const INCOMPLETE = /^(HTTP|WARNING|ERROR)/;

/** Read from page 1 until a whole page is already saved (or, after an incomplete poll, until
 * the feed ends), and log the poll in news_polls even when it fails. */
export async function pollNews(db: Db, a: Api, o: Options & { maxPages?: number } = {}) {
  const started = nowIso();
  const max = o.maxPages ?? MAX_NEWS_PAGES;
  const last = await db.prepare("SELECT note FROM news_polls ORDER BY started_at DESC LIMIT 1").first<{ note: string | null }>();
  const rescan = INCOMPLETE.test(last?.note ?? "");
  let pages = 0, newItems = 0, note = "";
  try {
    for (let page = 1; page <= max; page++) {
      const [status, body] = await get(a, NEWS, { page, per_page: NEWS_PER_PAGE, type: "news" }, o);
      if (status !== 200) {
        note = `HTTP ${status} on page ${page}: ${String(body).slice(0, 120)}`;
        break;
      }
      pages = page;
      const items = parseNews(body);
      if (!items.length) break;
      const fresh = await storeNews(db, items, nowIso());
      newItems += fresh;
      if (fresh === 0 && !rescan) break; // a whole page already saved
      if (page === max && fresh > 0) note = `WARNING: new headlines on page ${page}, the last; older ones may be missing`;
    }
  } catch (e) {
    note = `ERROR: ${(e as Error).message}`.slice(0, 200);
    throw e;
  } finally {
    await db.prepare("INSERT INTO news_polls VALUES (?,?,?,?)").bind(started, pages, newItems, note).run();
  }
  return { pages, newItems, note };
}
