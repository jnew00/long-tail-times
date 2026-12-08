/** The Long Tail Times site: pages rendered from published editions in D1. */
import { Hono } from "hono";
import type { Db } from "../db/types.ts";
import { allStories, archive, byDate, byDateAround, corrections, latest, latestAround, wordDays, type Published, type Store } from "./data.ts";
import { hasDeathWord, notCounted } from "./death.ts";
import { MAX_WORD_CHARS, normalise } from "../builder/normalise.ts";
import { cardSvg, squareSvg } from "./card.tsx";
import { ACTION_HEADERS, Refused, collecting, copiesOf, dailyCap, describe, eligible, freeLeft, funded, isLatest, metadata, mintTransaction, network, settle, type CollectEnv } from "./collect.ts";
import { useAssetVersion } from "./layout.tsx";
import { MiniDial, storyHours } from "./dial.tsx";
import { SITE_URL, n, shortDate } from "./format.ts";
import { Archive, CollectPage, Corrections, Failed, FollowupPage, Front, Method, NotFound, Search, StoryPage } from "./pages.tsx";

// CF_VERSION_METADATA: the deployed version, so a deploy starts with an empty edge cache and new asset URLs.
type Env = { Bindings: { DB: Db; EDITIONS: Store; CF_VERSION_METADATA?: { id?: string } } & CollectEnv };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SHORT = "public, max-age=300";
const LONG = "public, max-age=3600";
const DAYLONG = "public, max-age=86400";
const FOREVER = "public, max-age=31536000, immutable";

/** The Workers edge cache (caches.default), absent under Node. */
interface EdgeCache {
  match(r: Request): Promise<Response | undefined>;
  put(r: Request, res: Response): Promise<void>;
}

export const app = new Hono<Env>();

/** The pages load only the site's own script, styles, fonts and images, and Cloudflare Web Analytics'
 * beacon, which Cloudflare adds to pages on the custom domain; verify.js also reads two Solana RPCs.
 * Charts set inline style attributes, so those are allowed. No page may be framed. */
export const CSP = [
  "default-src 'self'", "script-src 'self' https://static.cloudflareinsights.com", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self' https://cloudflareinsights.com https://solana-rpc.publicnode.com https://solana-mainnet.gateway.tatum.io", // verify.js RPCS
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");

const version = (env: Env["Bindings"]) => env.CF_VERSION_METADATA?.id?.slice(0, 8) ?? "";

app.use("*", async (c, next) => {
  useAssetVersion(version(c.env));
  await next();
  // A copy: a response from the edge cache has headers that cannot be changed.
  const res = new Response(c.res.body, c.res);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (res.headers.get("content-type")?.startsWith("text/html")) {
    res.headers.set("Content-Security-Policy", CSP);
    res.headers.set("X-Frame-Options", "DENY");
  }
  c.res = undefined;
  c.res = res;
});

/** An edition by date, marked collectable when the site can mint copies of it. */
async function edition(c: { env: Env["Bindings"] }, day: string) {
  const p = DAY.test(day) ? await byDate(c.env.DB, c.env.EDITIONS, day) : null;
  if (p) collectable(p, c.env, await isLatest(c.env.DB, p.edition.edition_date));
  return p;
}

/** latest: only the latest edition can be collected. */
function collectable(p: Published, env: CollectEnv, latest: boolean) {
  p.collectable = collecting(env) && p.signature !== null && latest;
  p.freeDaily = dailyCap(env) ?? 0;
}

/** What the collect action offers for an edition: the free copies left while it is the latest,
 * the copies that landed once it is closed. */
type Asked = { env: Env["Bindings"]; req: { url: string; header(name: string): string | undefined } };

/** The origin in everything a copy carries: the configured one, so that a copy made through
 * another host of this Worker does not name that host for good. */
const site = (c: Asked) => c.env.SITE_ORIGIN ?? new URL(c.req.url).origin;
const asker = (c: Asked) => network(c.req.header("cf-connecting-ip") ?? "unknown");

async function offer(c: Asked, p: Published) {
  const origin = site(c);
  const date = p.edition.edition_date;
  const open = await isLatest(c.env.DB, date);
  if (!open) return { free: false, action: describe(p, origin, c.env, 0, true, await copiesOf(c.env, c.env.DB, date)) };
  const left = collecting(c.env) ? await freeLeft(c.env, c.env.DB, date) : 0;
  const anchored = left > 0 && p.signature !== null;
  const pays = anchored ? await funded(c.env, c.env.DB) : true;
  const mine = anchored && pays ? await eligible(c.env.DB, asker(c)) : true;
  return { free: left > 0 && pays && mine, action: describe(p, origin, c.env, left, pays, null, mine) };
}

/** The absolute URL of an edition's share card. */
const cardUrl = (requestUrl: string, editionDate: string) => `${new URL(requestUrl).origin}/edition/${editionDate}/card.png`;

type Ctx = { env: Env["Bindings"]; req: { raw: Request }; executionCtx: { waitUntil(p: Promise<unknown>): void } };

/** A response from the edge cache, or made now and kept there for as long as its Cache-Control
 * says. Keyed on the given path, built from checked parts, so no other spelling of the URL (a
 * query string, an encoded character) makes the Worker do the work again, and on the deployed
 * version. Only a 200 is kept. */
async function cached(c: Ctx, path: string, make: () => Promise<Response | null>): Promise<Response | null> {
  const cache = (globalThis as { caches?: { default: EdgeCache } }).caches?.default ?? null;
  const key = new Request(new URL(`${path}?v=${version(c.env)}`, c.req.raw.url).href);
  const hit = await cache?.match(key);
  if (hit) return hit;
  const resp = await make();
  if (cache && resp?.status === 200) c.executionCtx.waitUntil(cache.put(key, resp.clone()));
  return resp;
}

/** An image drawn from an edition, cached. Editions never change, so the body is read only when
 * the image is not in the cache. */
const cachedImage = (c: Ctx, path: string, type: string, draw: () => Promise<string | Uint8Array | ArrayBuffer | null>, keep = DAYLONG) =>
  cached(c, path, async () => {
    const body = await draw();
    return body === null ? null : new Response(body, { headers: { "Content-Type": type, "Cache-Control": keep } });
  });

/** How long a page of an edition is kept: an hour once nothing on it will change, five minutes
 * while it waits for its anchor or for the next edition's link. */
const keepFor = (p: Published, next: unknown) => (p.signature && next ? LONG : SHORT);

app.get("/", async (c) => {
  const resp = await cached(c, "/", async () => {
    const r = await latestAround(c.env.DB, c.env.EDITIONS);
    c.header("Cache-Control", SHORT);
    if (!r) return c.html(<Archive entries={[]} />);
    collectable(r.p, c.env, !r.around.next);
    return c.html(<Front p={r.p} around={r.around} image={cardUrl(c.req.url, r.p.edition.edition_date)} />);
  });
  return resp ?? c.notFound();
});

app.get("/edition/:file", async (c) => {
  const file = c.req.param("file");
  const json = file.endsWith(".json");
  const day = json ? file.slice(0, -5) : file;
  if (!DAY.test(day)) return c.notFound();
  const resp = await cached(c, `/edition/${day}${json ? ".json" : ""}`, async () => {
    if (json) {
      const p = await byDate(c.env.DB, c.env.EDITIONS, day);
      return p && c.body(p.body, 200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": LONG });
    }
    const r = await byDateAround(c.env.DB, c.env.EDITIONS, day);
    if (!r) return c.html(<NotFound what={`There is no edition dated ${shortDate(day)}.`} />, 404);
    collectable(r.p, c.env, !r.around.next);
    c.header("Cache-Control", keepFor(r.p, r.around.next));
    return c.html(<Front p={r.p} around={r.around} image={cardUrl(c.req.url, day)} />);
  });
  return resp ?? c.notFound();
});

/** A token image from a story's strip, named by its SHA-256, so it never changes. */
app.get("/img/:file", async (c) => {
  const file = c.req.param("file");
  if (!/^[0-9a-f]{64}\.png$/.test(file)) return c.notFound();
  const resp = await cachedImage(c, `/img/${file}`, "image/png", async () => (await c.env.EDITIONS.get(`images/${file}`))?.arrayBuffer() ?? null, FOREVER);
  return resp ?? c.notFound();
});

/** The edition's dial as an image, for the archive. */
app.get("/edition/:date/dial.svg", async (c) => {
  const day = c.req.param("date");
  if (!DAY.test(day)) return c.notFound();
  const resp = await cachedImage(c, `/edition/${day}/dial.svg`, "image/svg+xml; charset=utf-8", async () => {
    const p = await byDate(c.env.DB, c.env.EDITIONS, day);
    if (!p) return null;
    return (<MiniDial stories={p.edition.stories} hourly={p.edition.numbers.hourly_utc ?? storyHours(p.edition.stories)} />).toString();
  });
  return resp ?? c.notFound();
});

/** The edition's share card: its front page as one 1200 x 630 PNG. The renderer and its fonts
 * load only here, so other pages never pay for them. */
app.get("/edition/:date/card.png", async (c) => {
  const day = c.req.param("date");
  if (!DAY.test(day)) return c.notFound();
  const resp = await cachedImage(c, `/edition/${day}/card.png`, "image/png", async () => {
    const p = await byDate(c.env.DB, c.env.EDITIONS, day);
    if (!p) return null;
    const [{ toPng }, { WASM, FONTS }] = await Promise.all([import("./png.ts"), import("./card_assets.ts")]);
    return toPng(cardSvg(p), WASM, FONTS);
  });
  return resp ?? c.notFound();
});

/** The collectible's image: the same card as a 1200 x 1200 square, since wallets crop to one. */
app.get("/edition/:date/collect.png", async (c) => {
  const day = c.req.param("date");
  if (!DAY.test(day)) return c.notFound();
  const resp = await cachedImage(c, `/edition/${day}/collect.png`, "image/png", async () => {
    const p = await byDate(c.env.DB, c.env.EDITIONS, day);
    if (!p) return null;
    const [{ toPng }, { WASM, FONTS }] = await Promise.all([import("./png.ts"), import("./card_assets.ts")]);
    return toPng(squareSvg(p), WASM, FONTS);
  });
  return resp ?? c.notFound();
});

/** A story's tokens as CSV, from the stored edition. A cell a spreadsheet would read as a formula
 * starts with an apostrophe. */
const csvCell = (v: string | null) => {
  // A spreadsheet that trims leading space could still read a formula, so space is looked past.
  const s = v === null ? "" : /^\s*[=+\-@\t\r\n]/.test(v) ? `'${v}` : v;
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

app.get("/edition/:date/story/:file{[0-9]{1,3}\\.csv}", async (c) => {
  const day = c.req.param("date");
  const rank = c.req.param("file").slice(0, -4);
  if (!DAY.test(day)) return c.notFound();
  const r = await byDateAround(c.env.DB, c.env.EDITIONS, day);
  const s = r && allStories(r.p.edition).find((x) => String(x.rank) === rank);
  if (!r || !s) return c.notFound();
  const rows = [["order", "mint", "name", "symbol", "launched_utc", "dex", "pool"].join(",")];
  s.tokens.forEach((t, i) => rows.push([String(i + 1), t.mint, t.name, t.symbol, t.launched_at, t.dex, t.pool ?? null].map(csvCell).join(",")));
  c.header("Content-Type", "text/csv; charset=utf-8");
  c.header("Content-Disposition", `attachment; filename="long-tail-times-${day}-story-${rank}.csv"`);
  c.header("Cache-Control", keepFor(r.p, r.around.next));
  return c.body(rows.join("\r\n") + "\r\n");
});

app.get("/edition/:date/story/:rank", async (c) => {
  const day = c.req.param("date");
  const rank = c.req.param("rank");
  if (!DAY.test(day) || !/^\d{1,3}$/.test(rank)) return c.notFound();
  const resp = await cached(c, `/edition/${day}/story/${rank}`, async () => {
    const r = await byDateAround(c.env.DB, c.env.EDITIONS, day);
    if (!r) return c.html(<NotFound what={`There is no edition dated ${shortDate(day)}.`} />, 404);
    const s = allStories(r.p.edition).find((x) => String(x.rank) === rank);
    if (!s) {
      const count = allStories(r.p.edition).length;
      return c.html(<NotFound what={`No. ${r.p.edition.edition_number} has ${count} ${count === 1 ? "story" : "stories"}; there is no story ${Number(rank)}.`} />, 404);
    }
    collectable(r.p, c.env, !r.around.next);
    c.header("Cache-Control", keepFor(r.p, r.around.next));
    return c.html(<StoryPage p={r.p} s={s} around={r.around} image={cardUrl(c.req.url, day)} />);
  });
  return resp ?? c.notFound();
});

app.get("/edition/:date/followup", async (c) => {
  const day = c.req.param("date");
  if (!DAY.test(day)) return c.notFound();
  const resp = await cached(c, `/edition/${day}/followup`, async () => {
    const r = await byDateAround(c.env.DB, c.env.EDITIONS, day);
    if (!r) return c.html(<NotFound what={`There is no edition dated ${shortDate(day)}.`} />, 404);
    const f = r.p.edition.followup;
    if (!f?.stories) return c.html(<NotFound what={`No. ${r.p.edition.edition_number} has no follow-up of every story.`} />, 404);
    collectable(r.p, c.env, !r.around.next);
    c.header("Cache-Control", keepFor(r.p, r.around.next));
    return c.html(<FollowupPage p={r.p} f={f} stories={f.stories} around={r.around} />);
  });
  return resp ?? c.notFound();
});

// Collect this edition (R13): a Solana Action, the protocol behind Blinks.
app.get("/actions.json", (c) =>
  c.json({ rules: [{ pathPattern: "/edition/*/collect", apiPath: "/api/actions/collect/*" }] }, 200, ACTION_HEADERS));
app.options("/actions.json", (c) => c.body(null, 204, ACTION_HEADERS));
app.options("/api/actions/collect/:date", (c) => c.body(null, 204, ACTION_HEADERS));

/** Every answer of the action carries its headers, failures included, so a Blink client can read it. */
async function action(c: { env: Env["Bindings"]; req: { param(k: string): string; url: string } }, run: (p: Published) => Promise<unknown>) {
  try {
    const p = await edition(c, c.req.param("date"));
    if (!p) return Response.json({ message: "No edition was published for that date." }, { status: 404, headers: ACTION_HEADERS });
    return Response.json(await run(p), { headers: ACTION_HEADERS });
  } catch (e) {
    if (e instanceof Refused) return Response.json({ message: e.message }, { status: 400, headers: ACTION_HEADERS });
    console.log(`collect: failed (${(e as Error).name})`); // never the message, which can carry the RPC's URL and key
    return Response.json({ message: "The paper could not prepare the transaction. Try again in a minute." }, { status: 500, headers: ACTION_HEADERS });
  }
}

app.get("/api/actions/collect/:date", (c) => action(c, async (p) => (await offer(c, p)).action));

const MAX_BODY = 2048;

/** The request body as text, or null past MAX_BODY bytes, read no further than that. */
async function smallBody(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  parts.reduce((at, part) => (all.set(part, at), at + part.length), 0);
  return new TextDecoder().decode(all);
}

app.post("/api/actions/collect/:date", async (c) => {
  try {
    const ip = asker(c);
    if (c.env.COLLECT_LIMIT && !(await c.env.COLLECT_LIMIT.limit({ key: ip })).success) {
      return c.json({ message: "Too many requests from here. Try again in a minute." }, 429, ACTION_HEADERS);
    }
    const text = await smallBody(c.req.raw);
    if (text === null) return c.json({ message: "That request is too large." }, 413, ACTION_HEADERS);
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    const account = body !== null && typeof body === "object" ? (body as { account?: unknown }).account : undefined;
    return action(c, (p) => mintTransaction(p, account, site(c), c.env, c.env.DB, ip));
  } catch (e) {
    console.log(`collect: failed (${(e as Error).name})`);
    return c.json({ message: "The paper could not prepare the transaction. Try again in a minute." }, 500, ACTION_HEADERS);
  }
});

/** The link the site shows: the paper's own page for the action, where the reader's wallet signs.
 * (A Blink client that reads actions.json unfurls the same URL.) Not cached: it says how many
 * free copies are left. */
app.get("/edition/:date/collect", async (c) => {
  const p = await edition(c, c.req.param("date"));
  if (!p) return c.notFound();
  const origin = site(c);
  const { free, action } = await offer(c, p);
  c.header("Cache-Control", "no-store");
  return c.html(<CollectPage p={p} page={`${origin}/edition/${p.edition.edition_date}/collect`} image={cardUrl(c.req.url, p.edition.edition_date)} free={free} action={action} />);
});

/** A numbered copy's metadata (N.json) and image (N.png), for a number a reservation holds or a
 * copy has: the copy's own URI points here. */
app.get("/edition/:date/copy/:file", async (c) => {
  const day = c.req.param("date");
  const m = /^([1-9]\d{0,6})\.(json|png)$/.exec(c.req.param("file"));
  if (!DAY.test(day) || !m) return c.notFound();
  const serial = Number(m[1]);
  const draw = async (p: Published) => {
    const [{ toPng }, { WASM, FONTS }] = await Promise.all([import("./png.ts"), import("./card_assets.ts")]);
    return toPng(squareSvg(p, serial), WASM, FONTS);
  };
  const holder = () => c.env.DB.prepare("SELECT landed FROM collect_issues WHERE edition_date = ? AND serial = ? AND landed IS NOT 0 LIMIT 1").bind(day, serial).first<{ landed: number | null }>();
  // A landed copy's image comes from the edge cache without a look at the database: only landed
  // copies are kept there, and neither a landed copy nor its edition changes.
  if (m[2] === "png") {
    const kept = await cachedImage(c, `/edition/${day}/copy/${serial}.png`, "image/png", async () => {
      const p = (await holder())?.landed === 1 ? await byDate(c.env.DB, c.env.EDITIONS, day) : null;
      return p ? draw(p) : null;
    });
    if (kept) return kept;
  }
  let held = await holder();
  // A wallet reads these right after a mint: that is when its reservation can be settled.
  if (held && held.landed === null) {
    await settle(c.env, c.env.DB);
    held = await holder();
  }
  const p = held ? await byDate(c.env.DB, c.env.EDITIONS, day) : null;
  if (!held || !p) return c.notFound();
  // Kept by caches only once the copy exists: a reservation can still give its number back.
  const landed = held.landed === 1;
  if (m[2] === "json") {
    return c.json(metadata(p, site(c), serial), 200, { "Access-Control-Allow-Origin": "*", "Cache-Control": landed ? LONG : "no-store" });
  }
  if (!landed) return new Response(await draw(p), { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
  // Landed while this request was settling it.
  return (await cachedImage(c, `/edition/${day}/copy/${serial}.png`, "image/png", () => draw(p))) ?? c.notFound();
});

app.get("/edition/:date/collect.json", async (c) => {
  const p = await edition(c, c.req.param("date"));
  if (!p) return c.notFound();
  return c.json(metadata(p, site(c)), 200, { "Access-Control-Allow-Origin": "*", "Cache-Control": LONG });
});

app.get("/collection.json", (c) => {
  const origin = site(c);
  return c.json({
    name: "The Long Tail Times",
    symbol: "LTT",
    description: "Daily front pages built from the names of the Solana tokens launched in one UTC day. Data by Coingecko API.",
    image: `${origin}/edition/2026-12-03/collect.png`,
    external_url: origin,
  }, 200, { "Access-Control-Allow-Origin": "*", "Cache-Control": LONG });
});

app.get("/archive", async (c) => (await cached(c, "/archive", async () => {
  c.header("Cache-Control", SHORT);
  return c.html(<Archive entries={await archive(c.env.DB)} />);
}))!);

const FEED_EDITIONS = 30;
// Characters XML 1.0 does not allow are dropped, or one would break the whole feed.
const xml = (s: string) => s.replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** An Atom feed of the editions, newest first: each its headlines and a link. A headline with a
 * death word is left out, as in a link preview, which shows no news beside it. */
app.get("/feed.xml", async (c) => (await cached(c, "/feed.xml", async () => {
  const entries: string[] = [];
  let updated = "";
  for (const a of (await archive(c.env.DB)).slice(0, FEED_EDITIONS)) {
    const p = await byDate(c.env.DB, c.env.EDITIONS, a.edition_date);
    if (!p) continue;
    const e = p.edition;
    const url = `${SITE_URL}/edition/${e.edition_date}`;
    const shown = e.stories.filter((s) => !hasDeathWord(s.theme));
    const title = `No. ${e.edition_number}: ${shown[0]?.headline ?? `${n(e.numbers.tokens_seen)} tokens launched on ${shortDate(e.covers)}, UTC.`}`;
    const html = `<p>${n(e.numbers.tokens_seen)} Solana tokens launched on ${shortDate(e.covers)}, UTC.</p><ul>` +
      shown.map((s) => `<li><a href="${url}/story/${s.rank}">${xml(s.headline)}</a></li>`).join("") +
      `</ul><p>Data by Coingecko API.</p>`;
    updated ||= p.published_at;
    entries.push(`<entry><title>${xml(title)}</title><link href="${url}"/><id>${url}</id><updated>${p.published_at}</updated>` +
      `<content type="html">${xml(html)}</content></entry>`);
  }
  const body = `<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">` +
    `<title>The Long Tail Times</title><subtitle>What the internet minted on Solana yesterday.</subtitle>` +
    `<link href="${SITE_URL}/feed.xml" rel="self"/><link href="${SITE_URL}/"/><id>${SITE_URL}/</id>` +
    `<updated>${updated || "2026-12-03T00:00:00Z"}</updated><author><name>The Long Tail Times</name></author>${entries.join("")}</feed>\n`;
  return new Response(body, { headers: { "Content-Type": "application/atom+xml; charset=utf-8", "Cache-Control": SHORT } });
})) ?? c.notFound());

/** R15: a word's count in token names on each published day, from the saved word counts. */
app.get("/search", async (c) => {
  c.header("Cache-Control", SHORT);
  const q = (c.req.query("w") ?? "").slice(0, 100).trim();
  if (!q) return c.html(<Search />);
  const words = normalise(q).split(" ").filter(Boolean);
  // Nothing the blocklist hits is printed back, not even in the search box.
  if (notCounted(q) || words.some(notCounted)) return c.html(<Search note="That is not counted: it is on the paper's blocklist." />);
  if (words.length === 0) return c.html(<Search q={q} note="That has no letters or digits to count." />);
  if (words.length > 1) return c.html(<Search q={q} note="One word at a time." />);
  const [word] = words;
  if (Array.from(word).length > MAX_WORD_CHARS) return c.html(<Search q={q} note={`Words over ${MAX_WORD_CHARS} letters are not counted.`} />);
  return c.html(<Search q={q} word={word} days={await wordDays(c.env.DB, word)} />);
});

app.get("/method", async (c) => (await cached(c, "/method", async () => {
  c.header("Cache-Control", SHORT);
  return c.html(<Method p={await latest(c.env.DB, c.env.EDITIONS)} />);
}))!);

app.get("/corrections", async (c) => (await cached(c, "/corrections", async () => {
  c.header("Cache-Control", SHORT);
  return c.html(<Corrections items={await corrections(c.env.DB)} />);
}))!);

app.notFound((c) => c.html(<NotFound />, 404));

/** A page that could not be built says so in the paper's own layout; anything else answers as data. */
app.onError((err, c) => {
  console.error(err);
  const path = new URL(c.req.url).pathname;
  if (c.req.method !== "GET" || /\.[a-z]+$/.test(path)) return c.json({ message: "The paper could not answer just now. Try again in a minute." }, 500, { "Cache-Control": "no-store" });
  return c.html(<Failed />, 500, { "Cache-Control": "no-store" });
});

export default app;
