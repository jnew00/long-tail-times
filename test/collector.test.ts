import { describe, expect, it, vi } from "vitest";
import worker, { NEWS_CRON } from "../src/collector/worker.ts";
import { localDb } from "../src/db/local.ts";
import { api, parsePage } from "../src/collector/feed.ts";
import { acquire, poll, release, store } from "../src/collector/poll.ts";
import { parseNews, pollNews } from "../src/collector/news.ts";
import { readFileSync } from "node:fs";

const SCHEMA = ["0001_schema.sql", "0003_news.sql"].map((f) => readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8")).join("\n");

function db() {
  const d = localDb();
  d.exec(SCHEMA);
  return d;
}

function pool(addr: string, mint: string, created: string, dex = "pump-fun") {
  return {
    id: `solana_${addr}`, type: "pool",
    attributes: { address: addr, name: `${mint} / SOL`, pool_created_at: created, reserve_in_usd: "1234.5", fdv_usd: "" },
    relationships: {
      base_token: { data: { id: `solana_${mint}`, type: "token" } },
      quote_token: { data: { id: "solana_So11111111111111111111111111111111111111112", type: "token" } },
      dex: { data: { id: dex, type: "dex" } },
    },
  };
}

function page(...pools: ReturnType<typeof pool>[]) {
  const mints = [...new Set(pools.map((p) => p.relationships.base_token.data.id))];
  return {
    data: pools,
    included: [
      ...mints.map((id) => ({ id, type: "token", attributes: { address: id.slice(7), name: `Name ${id.slice(7)}`, symbol: "SYM", decimals: 6, coingecko_coin_id: null } })),
      { id: "pump-fun", type: "dex", attributes: { name: "Pump.fun" } },
    ],
  };
}

/** A fake feed: pages[n - 1] for page n, an empty page after the last. */
function feed(pages: object[], statuses: number[] = []) {
  const calls: number[] = [];
  const fetch = (async (url: string) => {
    const n = Number(new URL(url).searchParams.get("page"));
    calls.push(n);
    const status = statuses[n - 1] ?? 200;
    if (status !== 200) return new Response("bad key", { status });
    return Response.json(pages[n - 1] ?? { data: [], included: [] });
  }) as typeof globalThis.fetch;
  return { calls, opts: { fetch, sleep: async () => {} } };
}

const KEY = api("test-key");

describe("parsePage", () => {
  it("reads pools and their base tokens", () => {
    const { pools, tokens } = parsePage(page(pool("P1", "M1", "2026-12-03T10:00:00Z")));
    expect(pools).toEqual([{
      pool_address: "P1", base_mint: "M1", quote_mint: "So11111111111111111111111111111111111111112",
      dex: "pump-fun", pool_name: "M1 / SOL", pool_created_at: "2026-12-03T10:00:00Z",
      reserve_in_usd: 1234.5, fdv_usd: null,
    }]);
    expect(tokens.get("M1")?.name).toBe("Name M1");
  });
});

describe("store", () => {
  it("counts only what is new and keeps each token's earliest pool", async () => {
    const d = db();
    const later = parsePage(page(pool("P2", "M1", "2026-12-03T11:00:00Z")));
    expect(await store(d, later.pools, later.tokens, "t")).toEqual([1, 1]);
    expect(await store(d, later.pools, later.tokens, "t")).toEqual([0, 0]);
    const earlier = parsePage(page(pool("P1", "M1", "2026-12-03T10:00:00Z", "pumpswap")));
    expect(await store(d, earlier.pools, earlier.tokens, "t")).toEqual([1, 0]);
    const even_later = parsePage(page(pool("P3", "M1", "2026-12-03T12:00:00Z")));
    await store(d, even_later.pools, even_later.tokens, "t");
    expect(await d.prepare("SELECT first_pool_address, first_pool_created_at, first_dex FROM tokens").first())
      .toEqual({ first_pool_address: "P1", first_pool_created_at: "2026-12-03T10:00:00Z", first_dex: "pumpswap" });
  });
});

describe("poll", () => {
  it("reads back to saved pools made 15 minutes before the last finished poll began, catching a pool listed late, and logs the poll", async () => {
    const d = db();
    // The poll at 10:15 saved pools made at 10:10, 10:06, 10:02 and 09:58. Since then a pool made
    // at 10:20 was listed, and one made at 10:04, listed late, went in among the saved ones.
    const saved = ["10:10", "10:06", "10:02", "09:58"].map((t, i) => page(pool(`S${i}`, `MS${i}`, `2026-12-03T${t}:00Z`)));
    for (const pg of saved) {
      const { pools, tokens } = parsePage(pg);
      await store(d, pools, tokens, "t");
    }
    await d.prepare("INSERT INTO polls VALUES (?,?,?,?,?,?,?)").bind("2026-12-03T10:15:00Z", "poll", 4, 4, 4, 4, "").run();
    const late = page(pool("L", "ML", "2026-12-03T10:04:00Z"));
    const f = feed([page(pool("N", "MN", "2026-12-03T10:20:00Z")), saved[0], saved[1], late, saved[2], saved[3], page(pool("P0", "M0", "2026-12-03T09:00:00Z"))]);
    const r = await poll(d, KEY, f.opts);
    // Page 2 is saved, but not older than 10:00, the cutoff; page 6 is.
    expect(f.calls).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r).toMatchObject({ pages: 6, newPools: 2, newTokens: 2, note: "" });
    expect(await d.prepare("SELECT kind, pages, new_pools, new_tokens, calls, note FROM polls ORDER BY started_at DESC").first())
      .toEqual({ kind: "poll", pages: 6, new_pools: 2, new_tokens: 2, calls: 6, note: "" });
  });

  it("stops and notes a failed page", async () => {
    const d = db();
    const f = feed([page(pool("P1", "M1", "2026-12-03T10:00:00Z"))], [200, 401]);
    const r = await poll(d, KEY, f.opts);
    expect(r).toMatchObject({ pages: 1, newPools: 1, note: "page 2 status 401: bad key" });
  });

  it("warns when it never reaches a page it has seen", async () => {
    const f = feed([page(pool("P2", "M2", "2026-12-03T10:01:00Z")), page(pool("P1", "M1", "2026-12-03T10:00:00Z"))]);
    const r = await poll(db(), KEY, { ...f.opts, maxPages: 2 });
    expect(r.note).toMatch(/^WARNING: no overlap after 2 pages/);
  });

  it("after a poll that failed part-way, reads back past where the last finished poll began", async () => {
    const d = db();
    const t = (min: number) => new Date(Date.now() + min * 60_000).toISOString().slice(0, 19) + "Z";
    // One pool a page, ten minutes apart. The last finished poll began 30 minutes ago and saved
    // pages 4 to 6; the poll after it saved pages 1 and 2 and failed on page 3.
    const pages = [1, 2, 3, 4, 5, 6].map((n) => page(pool(`P${n}`, `M${n}`, t(-10 * n))));
    for (const pg of [...pages.slice(0, 2), ...pages.slice(3)]) {
      const { pools, tokens } = parsePage(pg);
      await store(d, pools, tokens, "t");
    }
    await d.prepare("INSERT INTO polls VALUES (?,?,?,?,?,?,?)").bind(t(-30), "poll", 1, 1, 1, 1, "").run();
    await d.prepare("INSERT INTO polls VALUES (?,?,?,?,?,?,?)").bind(t(-20), "poll", 2, 2, 2, 2, "page 3 status 503: upstream").run();
    const f = feed(pages);
    const r = await poll(d, KEY, f.opts);
    // Pages 1 and 2 hold nothing new, but it reads on until a saved page older than 45 minutes ago.
    expect(f.calls).toEqual([1, 2, 3, 4, 5]);
    expect(r).toMatchObject({ newPools: 1, note: "" });
    const again = feed(pages);
    await poll(d, KEY, again.opts);
    expect(again.calls).toEqual([1, 2]); // that poll finished just now: the next reads back to 15 minutes before it
  });

  it("leaves its row behind when it fails, so the next poll catches up", async () => {
    const d = db();
    const down = Object.assign(Object.create(d), { batch: async () => { throw new Error("D1 is down"); } });
    await expect(poll(down, KEY, feed([page(pool("P1", "M1", "2026-12-03T10:00:00Z"))]).opts)).rejects.toThrow("D1 is down");
    expect(await d.prepare("SELECT note FROM polls").first()).toEqual({ note: "ERROR: D1 is down" });
    await d.prepare("UPDATE polls SET note = 'RUNNING'").run(); // a run that died before it could write
    const f = feed([page(pool("P1", "M1", "2026-12-03T10:00:00Z"))]);
    // No finished poll before it: it reads until the feed ends, and cannot say it overlapped one.
    expect((await poll(d, KEY, f.opts)).note).toBe("WARNING: no overlap after 2 pages (read back to 2026-12-03T10:00:00Z); some launches may be missing");
    expect(f.calls).toEqual([1, 2]);
  });

  it("takes a page without its data list for a failed read, and stops reading in time with a note of how far back it read", async () => {
    const d = db();
    const bad = (async () => Response.json({})) as unknown as typeof fetch;
    expect((await poll(d, KEY, { fetch: bad, sleep: async () => {} })).note).toMatch(/^page 1 status 200/);
    const f = feed([page(pool("P1", "M1", "2026-12-03T10:00:00Z")), page(pool("P2", "M2", "2026-12-03T09:50:00Z"))]);
    const r = await poll(d, KEY, { ...f.opts, budgetMs: -1 });
    expect(f.calls).toEqual([1]);
    expect(r.note).toBe("WARNING: no overlap after 1 pages (read back to 2026-12-03T10:00:00Z); some launches may be missing");
  });

  it("sends the key in the header for the plan", async () => {
    let headers: Headers | undefined;
    const fetch = (async (url: string, init: RequestInit) => {
      headers = new Headers(init.headers);
      expect(url.startsWith("https://api.coingecko.com/api/v3/onchain/networks/solana/new_pools?")).toBe(true);
      return Response.json({ data: [] });
    }) as typeof globalThis.fetch;
    await poll(db(), api("demo-key", "demo"), { fetch, sleep: async () => {} });
    expect(headers?.get("x-cg-demo-api-key")).toBe("demo-key");
  });
});

describe("lease", () => {
  it("lets one poll run at a time", async () => {
    const d = db();
    const t = new Date("2026-12-04T00:00:00Z");
    expect(await acquire(d, "a", t)).toBe(true);
    expect(await acquire(d, "b", t)).toBe(false);
    expect(await acquire(d, "b", new Date(t.getTime() + 15 * 60_000))).toBe(false); // a run may still be going
    expect(await acquire(d, "b", new Date(t.getTime() + 17 * 60_000))).toBe(true); // expired
    await release(d, "b");
    expect(await acquire(d, "c", t)).toBe(true);
  });
});

describe("news", () => {
  const item = (n: number, posted = `2026-12-03T${String(10 + n).padStart(2, "0")}:00:00.000Z`) =>
    ({ title: `Headline ${n}`, url: `https://example.com/${n}`, author: "A", source_name: "S", posted_at: posted, type: "news", related_coin_ids: ["bitcoin"] });

  it("keeps items with a url, a title and a time, and writes times in one format", () => {
    expect(parseNews([item(1), { ...item(2), url: "" }, { ...item(3), posted_at: "soon" }])).toEqual([{
      url: "https://example.com/1", title: "Headline 1", source_name: "S", author: "A",
      posted_at: "2026-12-03T11:00:00Z", related_coin_ids: ["bitcoin"],
    }]);
  });

  it("reads pages until a whole page is saved, and logs each poll", async () => {
    const d = db();
    const f = feed([[item(1), item(2)], [item(3), item(4)], [item(5)]]);
    expect(await pollNews(d, KEY, { ...f.opts, maxPages: 5 })).toEqual({ pages: 4, newItems: 5, note: "" });
    const again = feed([[item(6), item(1)], [item(2), item(3)], [item(4)]]);
    expect(await pollNews(d, KEY, again.opts)).toMatchObject({ pages: 2, newItems: 1 });
    expect(again.calls).toEqual([1, 2]);
    expect((await d.prepare("SELECT COUNT(*) n FROM news").first())?.n).toBe(6);
    expect((await d.prepare("SELECT COUNT(*) n FROM news_polls").first())?.n).toBe(2);
  });

  it("after a poll that failed part-way, reads every page", async () => {
    const d = db();
    expect((await pollNews(d, KEY, feed([[item(1)], [item(2)]], [200, 500]).opts)).note).toMatch(/^HTTP 500 on page 2/);
    const next = feed([[item(1)], [item(2)], [item(3)]]);
    expect(await pollNews(d, KEY, next.opts)).toMatchObject({ newItems: 2 });
    expect(next.calls).toEqual([1, 2, 3, 4]);
  });

  it("skips headlines without an http(s) link", () => {
    expect(parseNews([{ ...item(1), url: "javascript:alert(1)" }, { ...item(2), url: "/relative" }])).toEqual([]);
  });

  it("runs on the news cron without touching polls", async () => {
    const d = db();
    const f = feed([[item(1)]]);
    vi.stubGlobal("fetch", f.opts.fetch);
    try {
      await worker.scheduled({ cron: NEWS_CRON }, { DB: d, CG_API_KEY: "k", CG_API_PLAN: "pro" });
    } finally {
      vi.unstubAllGlobals();
    }
    expect((await d.prepare("SELECT COUNT(*) n FROM news").first())?.n).toBe(1);
    expect((await d.prepare("SELECT COUNT(*) n FROM polls").first())?.n).toBe(0);
  });

  it("records a failed page instead of throwing", async () => {
    const d = db();
    const f = feed([[item(1)]], [401]);
    expect((await pollNews(d, KEY, f.opts)).note).toMatch(/^HTTP 401 on page 1/);
  });
});
