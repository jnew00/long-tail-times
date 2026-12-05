/** The Long Tail Times site: pages rendered from published editions in D1. */
import { Hono } from "hono";
import type { Db } from "../db/types.ts";
import { allStories, archive, around, byDate, corrections, latest, type Store } from "./data.ts";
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

app.get("/", async (c) => {
  const p = await latest(c.env.DB, c.env.EDITIONS);
  c.header("Cache-Control", SHORT);
  return p ? c.html(<Front p={p} around={await around(c.env.DB, p.edition.edition_date)} />) : c.html(<Archive entries={[]} />);
});

app.get("/edition/:file", async (c) => {
  const file = c.req.param("file");
  const json = file.endsWith(".json");
  const day = json ? file.slice(0, -5) : file;
  const p = DAY.test(day) ? await byDate(c.env.DB, c.env.EDITIONS, day) : null;
  if (!p) return c.notFound();
  c.header("Cache-Control", LONG);
  if (json) return c.body(p.body, 200, { "Content-Type": "application/json; charset=utf-8" });
  return c.html(<Front p={p} around={await around(c.env.DB, day)} />);
});

/** The edition's dial as an image for the archive. Editions never change, so a rendered dial is
 * kept in the cache for a day, and the edition body is read only when it is not there. */
app.get("/edition/:date/dial.svg", async (c) => {
  const day = c.req.param("date");
  if (!DAY.test(day)) return c.notFound();
  const cache = (globalThis as { caches?: { default: EdgeCache } }).caches?.default ?? null;
  const hit = await cache?.match(c.req.raw);
  if (hit) return hit;
  const p = await byDate(c.env.DB, c.env.EDITIONS, day);
  if (!p) return c.notFound();
  const e = p.edition;
  const svg = (<MiniDial stories={e.stories} hourly={e.numbers.hourly_utc ?? storyHours(e.stories)} />).toString();
  const resp = new Response(svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": DAYLONG } });
  if (cache) c.executionCtx.waitUntil(cache.put(c.req.raw, resp.clone()));
  return resp;
});

app.get("/edition/:date/story/:rank", async (c) => {
  const day = c.req.param("date");
  const p = DAY.test(day) ? await byDate(c.env.DB, c.env.EDITIONS, day) : null;
  const s = p && allStories(p.edition).find((x) => String(x.rank) === c.req.param("rank"));
  if (!p || !s) return c.notFound();
  c.header("Cache-Control", LONG);
  return c.html(<StoryPage p={p} s={s} around={await around(c.env.DB, day)} />);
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
