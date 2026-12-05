/** The Long Tail Times site: pages rendered from published editions in D1. */
import { Hono } from "hono";
import type { Db } from "../db/types.ts";
import { allStories, archive, byDate, corrections, latest, type Store } from "./data.ts";
import { Archive, Corrections, Front, Method, NotFound, StoryPage } from "./pages.tsx";

type Env = { Bindings: { DB: Db; EDITIONS: Store } };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SHORT = "public, max-age=300";
const LONG = "public, max-age=3600";

export const app = new Hono<Env>();

app.get("/", async (c) => {
  const p = await latest(c.env.DB, c.env.EDITIONS);
  c.header("Cache-Control", SHORT);
  return p ? c.html(<Front p={p} />) : c.html(<Archive entries={[]} />);
});

app.get("/edition/:file", async (c) => {
  const file = c.req.param("file");
  const json = file.endsWith(".json");
  const day = json ? file.slice(0, -5) : file;
  const p = DAY.test(day) ? await byDate(c.env.DB, c.env.EDITIONS, day) : null;
  if (!p) return c.notFound();
  c.header("Cache-Control", LONG);
  if (json) return c.body(p.body, 200, { "Content-Type": "application/json; charset=utf-8" });
  return c.html(<Front p={p} />);
});

app.get("/edition/:date/story/:rank", async (c) => {
  const day = c.req.param("date");
  const p = DAY.test(day) ? await byDate(c.env.DB, c.env.EDITIONS, day) : null;
  const s = p && allStories(p.edition).find((x) => String(x.rank) === c.req.param("rank"));
  if (!p || !s) return c.notFound();
  c.header("Cache-Control", LONG);
  return c.html(<StoryPage p={p} s={s} />);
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
