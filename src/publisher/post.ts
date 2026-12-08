/** Each edition posted once to X when it is anchored: its first headline without a death word,
 * its share card, and its link. X turned off OAuth 1.0a for new apps, so the job signs in with
 * OAuth 2.0: a refresh token, which X replaces on every use, is kept in KV (never in D1, whose
 * exports leave the account), and each run trades it for an access token and the next one.
 * tools/x_auth.ts saves the first. */
import type { Db } from "../db/types.ts";
import { deathWords, type Blocklist } from "../builder/blocklist.ts";
import * as db from "../builder/db.ts";
import { bodyKey, sha256Hex } from "../site/data.ts";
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

const LIMIT = 280; // X's weighted length
const URL_WEIGHT = 23; // X counts every link as 23

// What X may turn into a link: each counts 23, and a theme that holds one is not posted, as X
// would link a token's site.
const LINKISH = /(?:https?:\/\/)?(?:[\p{L}\p{N}_-]+\.)+\p{L}{2,}(?:\/\S*)?/giu;

/** X's weighted length: a link 23, most Latin, Greek, Cyrillic and punctuation 1, anything else 2. */
export function weighted(text: string): number {
  let w = 0;
  text = text.replace(LINKISH, () => {
    w += URL_WEIGHT;
    return "";
  });
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    w += c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037) ? 1 : 2;
  }
  return w;
}

/** The post: the first headline whose theme has no death word (a post shows no news beside it),
 * the edition, the attribution and the link. A headline too long for the post gives way to the
 * day's count; a headline is never cut. */
export function postText(e: EditionBody, blocklist: Blocklist): string {
  const death = deathWords(blocklist);
  const s = e.stories.find((x) => death.hit(x.theme) === null && !new RegExp(LINKISH.source, "iu").test(x.theme));
  const tail = `\n\nThe Long Tail Times, No. ${e.edition_number}: Solana launches of ${shortDate(e.covers)}. Data by Coingecko API.\n\n`;
  const link = `${SITE_URL}/edition/${e.edition_date}`;
  const count = `${n(e.numbers.tokens_seen)} Solana tokens launched on ${shortDate(e.covers)}, UTC.`;
  const lead = s && weighted(s.headline + tail + link) <= LIMIT ? s.headline : count;
  return lead + tail + link;
}

/** An access token for this run, from the saved refresh token; the new refresh token is saved
 * first. X has already retired the old one, so a failed save is tried again before giving up. */
export async function accessToken(x: X, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<string> {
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
  for (let i = 0; ; i++) {
    try {
      await x.tokens.put(TOKEN_KEY, j.refresh_token);
      return j.access_token;
    } catch (e) {
      if (i >= 3) throw new Error(`X refresh token not saved (${(e as Error).message}); X has retired the old one, so run tools/x_auth.ts again`);
      await sleep(1500 * (i + 1));
    }
  }
}

async function call<T>(x: X, token: string, path: string, init: RequestInit): Promise<T> {
  const r = await (x.fetch ?? fetch)(`${API}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  const text = await r.text();
  if (!r.ok) throw new Error(`X ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text) as T;
}

/** Post every anchored edition published in the last RECENT_MS that X does not have yet. A row is
 * claimed first, so a run posts an edition at most once; a failure leaves it for the next run, up
 * to MAX_ATTEMPTS tries. run: shared by a publish run's calls, so it refreshes the token once. */
export async function postPending(
  conn: Db, store: Bodies, blocklist: Blocklist, x: X, now: Date, log: (l: string) => void, run: { token?: string } = {},
): Promise<void> {
  // Not signed in yet: post nothing and spend no attempt.
  if (!run.token && !(await x.tokens.get(TOKEN_KEY))) return log("x: not signed in (run tools/x_auth.ts); nothing posted");
  const { results } = await conn.prepare(
    "SELECT edition_date, edition_number, sha256 FROM editions e WHERE signature IS NOT NULL AND published_at >= ? " +
    "AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.edition_date = e.edition_date AND p.network = 'x' " +
    "AND (p.post_id IS NOT NULL OR p.attempts >= ?)) ORDER BY covers",
  ).bind(db.iso(new Date(now.getTime() - RECENT_MS)), MAX_ATTEMPTS).all<{ edition_date: string; edition_number: number; sha256: string }>();
  for (const { edition_date: date, edition_number: number, sha256 } of results) {
    await conn.prepare("INSERT OR IGNORE INTO posts (edition_date, network, attempts, started_at) VALUES (?, 'x', 0, ?)").bind(date, db.iso(now)).run();
    const claim = await conn.prepare("UPDATE posts SET attempts = attempts + 1, started_at = ? " +
      "WHERE edition_date = ? AND network = 'x' AND post_id IS NULL AND attempts < ?").bind(db.iso(now), date, MAX_ATTEMPTS).run();
    if (!claim.meta.changes) continue;
    try {
      const body = await (await store.get(bodyKey(date)))?.text();
      if (body === undefined || (await sha256Hex(body)) !== sha256) throw new Error("stored body missing or not its SHA-256");
      const text = postText(JSON.parse(body) as EditionBody, blocklist);
      const card = await (x.fetch ?? fetch)(`${SITE_URL}/edition/${date}/card.png`);
      if (!card.ok || !card.headers.get("content-type")?.startsWith("image/png")) throw new Error(`share card: HTTP ${card.status}`);
      // One refresh a run, shared by its passes: KV takes one write a second to a key.
      const token = (run.token ??= await accessToken(x));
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
