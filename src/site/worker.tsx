/** The Long Tail Times site: pages rendered from published editions in D1. */
import { Hono } from "hono";
import type { Db } from "../db/types.ts";
import { allStories, archive, around, byDate, corrections, latest, type Store } from "./data.ts";
import { cardSvg } from "./card.tsx";
import { MiniDial, storyHours } from "./dial.tsx";
import { Archive, Corrections, Front, Method, NotFound, StoryPage } from "./pages.tsx";

type Env = { Bindings: { DB: Db; EDITIONS: Store } };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SHORT = "public, max-age=300";
const LONG = "public, max-age=3600";
const DAYLONG = "public, max-age=86400";

/** The Workers edge cache (caches.default), absent under Node. */
interface EdgeCache {
  match(r: Request): Promise<Response | undefined>;
  put(r: Request, res: Response): Promise<void>;
}

export const app = new Hono<Env>();

/** The absolute URL of an edition's share card. */
const cardUrl = (requestUrl: string, editionDate: string) => `${new URL(requestUrl).origin}/edition/${editionDate}/card.png`;

/** A response for an image drawn from an edition, kept in the edge cache for a day. Editions
 * never change, so the body is read only when the image is not in the cache. */
async function cachedImage(
  c: { req: { raw: Request }; executionCtx: { waitUntil(p: Promise<unknown>): void } },
  path: string, type: string, draw: () => Promise<string | Uint8Array | null>,
): Promise<Response | null> {
  const cache = (globalThis as { caches?: { default: EdgeCache } }).caches?.default ?? null;
  // Keyed on the image's own path, built from the checked date, so no other spelling of the
  // URL (a query string, an encoded character) makes the Worker draw it again.
  const key = new Request(new URL(path, c.req.raw.url).href);
  const hit = await cache?.match(key);
  if (hit) return hit;
  const body = await draw();
  if (body === null) return null;
  const resp = new Response(body, { headers: { "Content-Type": type, "Cache-Control": DAYLONG } });
  if (cache) c.executionCtx.waitUntil(cache.put(key, resp.clone()));
  return resp;
}

app.get("/", async (c) => {
  const p = await latest(c.env.DB, c.env.EDITIONS);
  c.header("Cache-Control", SHORT);
  return p
    ? c.html(<Front p={p} around={await around(c.env.DB, p.edition.edition_date)} image={cardUrl(c.req.url, p.edition.edition_date)} />)
    : c.html(<Archive entries={[]} />);
});

app.get("/edition/:file", async (c) => {
  const file = c.req.param("file");
  const json = file.endsWith(".json");
  const day = json ? file.slice(0, -5) : file;
  const p = DAY.test(day) ? await byDate(c.env.DB, c.env.EDITIONS, day) : null;
  if (!p) return c.notFound();
  c.header("Cache-Control", LONG);
  if (json) return c.body(p.body, 200, { "Content-Type": "application/json; charset=utf-8" });
  return c.html(<Front p={p} around={await around(c.env.DB, day)} image={cardUrl(c.req.url, day)} />);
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

app.get("/edition/:date/story/:rank", async (c) => {
  const day = c.req.param("date");
  const p = DAY.test(day) ? await byDate(c.env.DB, c.env.EDITIONS, day) : null;
  const s = p && allStories(p.edition).find((x) => String(x.rank) === c.req.param("rank"));
  if (!p || !s) return c.notFound();
  c.header("Cache-Control", LONG);
  return c.html(<StoryPage p={p} s={s} around={await around(c.env.DB, day)} image={cardUrl(c.req.url, day)} />);
});

app.get("/archive", async (c) => {
  c.header("Cache-Control", SHORT);
  return c.html(<Archive entries={await archive(c.env.DB)} />);
});

app.get("/method", async (c) => {
  c.header("Cache-Control", SHORT);
  return c.html(<Method p={await latest(c.env.DB, c.env.EDITIONS)} />);
});

app.get("/corrections", async (c) => {
  c.header("Cache-Control", SHORT);
  return c.html(<Corrections items={await corrections(c.env.DB)} />);
});

app.notFound((c) => c.html(<NotFound />, 404));

export default app;
