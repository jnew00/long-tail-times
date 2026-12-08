/** Each edition posted once to X when it is anchored: its first headline without a death word,
 * its share card, and its link. X turned off OAuth 1.0a for new apps, so the job signs in with
 * OAuth 2.0: a refresh token, which X replaces on every use, is kept in KV (never in D1, whose
 * exports leave the account), and each run trades it for an access token and the next one.
 * tools/x_auth.ts saves the first. */
import type { Db } from "../db/types.ts";
import { deathWords, type Blocklist } from "../builder/blocklist.ts";
import * as db from "../builder/db.ts";
import { bodyKey } from "../site/data.ts";
import { SITE_URL, n, shortDate } from "../site/format.ts";

export const TOKEN_KEY = "x_refresh_token";
export const MAX_ATTEMPTS = 3;
const RECENT_MS = 12 * 3600_000; // an edition published longer ago than this is not posted
const API = "https://api.x.com";

export interface Tokens {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

export interface X {
  clientId: string;
  clientSecret: string;
  tokens: Tokens;
  fetch?: typeof fetch;
}

interface Bodies {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
}

interface EditionBody {
  edition_number: number;
  edition_date: string;
  covers: string;
  numbers: { tokens_seen: number };
  stories: { theme: string; headline: string }[];
}

/** The post: the first headline whose theme has no death word (a post shows no news beside it),
 * the edition, the attribution and the link. */
export function postText(e: EditionBody, blocklist: Blocklist): string {
  const death = deathWords(blocklist);
  const s = e.stories.find((x) => death.hit(x.theme) === null);
  const lead = s?.headline ?? `${n(e.numbers.tokens_seen)} Solana tokens launched on ${shortDate(e.covers)}, UTC.`;
  return `${lead}\n\nThe Long Tail Times, No. ${e.edition_number}: the names of the Solana tokens launched on ` +
    `${shortDate(e.covers)}, as a front page. Data by Coingecko API.\n\n${SITE_URL}/edition/${e.edition_date}`;
}

/** An access token for this run, from the saved refresh token; the new refresh token is saved first. */
export async function accessToken(x: X): Promise<string> {
  const refresh = await x.tokens.get(TOKEN_KEY);
  if (!refresh) throw new Error("no X refresh token is saved; run tools/x_auth.ts");
  const r = await (x.fetch ?? fetch)(`${API}/2/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${btoa(`${x.clientId}:${x.clientSecret}`)}`,
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: x.clientId }).toString(),
  });
  if (!r.ok) throw new Error(`X token refresh: HTTP ${r.status}`);
  const j = await r.json() as { access_token?: string; refresh_token?: string };
  if (!j.access_token || !j.refresh_token) throw new Error("X token refresh: no tokens in the answer");
  await x.tokens.put(TOKEN_KEY, j.refresh_token);
  return j.access_token;
}

async function call<T>(x: X, token: string, path: string, init: RequestInit): Promise<T> {
  const r = await (x.fetch ?? fetch)(`${API}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  const text = await r.text();
  if (!r.ok) throw new Error(`X ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text) as T;
}

/** Post every anchored edition published in the last RECENT_MS that X does not have yet. A row is
 * claimed first, so a run posts an edition at most once; a failure leaves it for the next run, up
 * to MAX_ATTEMPTS tries. */
export async function postPending(conn: Db, store: Bodies, blocklist: Blocklist, x: X, now: Date, log: (l: string) => void): Promise<void> {
  const { results } = await conn.prepare(
    "SELECT edition_date, edition_number FROM editions e WHERE signature IS NOT NULL AND published_at >= ? " +
    "AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.edition_date = e.edition_date AND p.network = 'x' " +
    "AND (p.post_id IS NOT NULL OR p.attempts >= ?)) ORDER BY covers",
  ).bind(db.iso(new Date(now.getTime() - RECENT_MS)), MAX_ATTEMPTS).all<{ edition_date: string; edition_number: number }>();
  for (const { edition_date: date, edition_number: number } of results) {
    await conn.prepare("INSERT OR IGNORE INTO posts (edition_date, network, attempts, started_at) VALUES (?, 'x', 0, ?)").bind(date, db.iso(now)).run();
    const claim = await conn.prepare("UPDATE posts SET attempts = attempts + 1, started_at = ? " +
      "WHERE edition_date = ? AND network = 'x' AND post_id IS NULL AND attempts < ?").bind(db.iso(now), date, MAX_ATTEMPTS).run();
    if (!claim.meta.changes) continue;
    try {
      const body = await (await store.get(bodyKey(date)))?.text();
      if (body === undefined) throw new Error("no stored body");
      const text = postText(JSON.parse(body) as EditionBody, blocklist);
      const card = await (x.fetch ?? fetch)(`${SITE_URL}/edition/${date}/card.png`);
      if (!card.ok || !card.headers.get("content-type")?.startsWith("image/png")) throw new Error(`share card: HTTP ${card.status}`);
      const token = await accessToken(x);
      const form = new FormData();
      form.append("media", new Blob([await card.arrayBuffer()], { type: "image/png" }), "card.png");
      form.append("media_category", "tweet_image");
      const media = await call<{ data?: { id?: string } }>(x, token, "/2/media/upload", { method: "POST", body: form });
      if (!media.data?.id) throw new Error("X media upload: no id in the answer");
      const post = await call<{ data?: { id?: string } }>(x, token, "/2/tweets", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, media: { media_ids: [media.data.id] } }),
      });
      if (!post.data?.id) throw new Error("X post: no id in the answer");
      await conn.prepare("UPDATE posts SET post_id = ?, posted_at = ? WHERE edition_date = ? AND network = 'x'")
        .bind(post.data.id, db.iso(new Date()), date).run();
      log(`x: No. ${number} posted as ${post.data.id}`);
    } catch (e) {
      log(`x: No. ${number} not posted: ${(e as Error).message}`);
    }
  }
}
