import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localDb } from "../src/db/local.ts";
import { forget } from "../src/site/data.ts";
import { useBlocklist } from "../src/site/death.ts";
import { app } from "../src/site/worker.tsx";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
useBlocklist(read("../builder/blocklist.txt")); // as the Worker's entry does
const BODY = read("./fixtures/edition-2026-12-04.json");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let db: ReturnType<typeof localDb>;
let bodies: Map<string, string>;
let reads = 0; // bodies read from storage
const store = { get: async (k: string) => (reads++, bodies.has(k)) ? { text: async () => bodies.get(k)!, arrayBuffer: async () => new TextEncoder().encode(bodies.get(k)!).buffer as ArrayBuffer } : null };

function publish(body: string) {
  const e = JSON.parse(body);
  db.prepare("INSERT INTO editions VALUES (?, ?, ?, ?, ?, NULL, '2026-12-04T00:20:00Z')")
    .bind(e.covers, e.edition_date, e.edition_number, e.stories[0]?.headline ?? null, sha(body)).run();
  bodies.set(`editions/${e.edition_date}.json`, body);
}

function fresh() {
  db = localDb();
  bodies = new Map();
  forget();
  db.exec(read("../migrations/0001_schema.sql"));
  db.exec(read("../migrations/0002_editions.sql"));
}

const get = async (path: string) => {
  const r = await app.request(path, {}, { DB: db, EDITIONS: store });
  return { status: r.status, text: await r.text(), type: r.headers.get("content-type") };
};

beforeEach(() => {
  fresh();
  const earlier = JSON.parse(BODY);
  Object.assign(earlier, { covers: "2026-12-02", edition_date: "2026-12-03", edition_number: 1 });
  publish(JSON.stringify(earlier, null, 2));
  publish(BODY);
});

const edition = JSON.parse(BODY);

describe("front page", () => {
  it("renders the latest edition from stored data", async () => {
    const { status, text } = await get("/");
    expect(status).toBe(200);
    expect(text).toContain("The Long Tail Times");
    expect(text).toContain("No. 2");
    expect(text).toContain("Friday 4 December 2026");
    const plain = text.replace(/<[^>]+>/g, "");
    for (const s of edition.stories) expect(plain).toContain(s.headline);
    expect(text).toContain(`>${edition.numbers.tokens_seen.toLocaleString("en-US")}<`);
  });
});

describe("story page", () => {
  it("lists every token, as many rows as the headline count", async () => {
    for (const s of edition.stories) {
      const { text } = await get(`/edition/2026-12-04/story/${s.rank}`);
      // A row for every token; a name and symbol used more than once adds one row that opens its group.
      const body = text.split("</thead>")[1].split("</table>")[0];
      expect((body.match(/<tr>|<tr class="one">/g) ?? []).length).toBe(s.count);
      const pairs = new Map<string, number>();
      for (const t of s.tokens) pairs.set(`${t.name}|${t.symbol}`, (pairs.get(`${t.name}|${t.symbol}`) ?? 0) + 1);
      expect((body.match(/<tr class="sum">/g) ?? []).length).toBe([...pairs.values()].filter((c) => c > 1).length);
      expect(text).toContain(s.headline);
      expect(text).toContain(`https://solscan.io/token/${s.tokens[0].mint}`);
    }
  });

  it("escapes token names", async () => {
    fresh();
    const e = JSON.parse(BODY);
    e.stories[0].tokens[0].name = "<script>alert(1)</script>";
    publish(JSON.stringify(e));
    const { text } = await get("/edition/2026-12-04/story/1");
    expect(text).not.toContain("<script>alert");
    expect(text).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("gives a citation with the headline as printed, and the story's tokens as CSV with no cell read as a formula", async () => {
    fresh();
    const e = JSON.parse(BODY);
    e.stories[0].tokens[0].name = '=HYPERLINK("x"), "quoted"';
    publish(JSON.stringify(e));
    const s = e.stories[0];
    const { text } = await get("/edition/2026-12-04/story/1");
    expect(text).toContain(`${s.headline} The Long Tail Times, No. ${e.edition_number}, 4 December 2026, from Solana launches of 3 December 2026 UTC. ` +
      "Data by Coingecko API. https://longtailtimes.inceptyon.io/edition/2026-12-04/story/1");
    const csv = await get("/edition/2026-12-04/story/1.csv");
    expect(csv.status).toBe(200);
    const lines = csv.text.trimEnd().split("\r\n");
    expect(lines[0]).toBe("order,mint,name,symbol,launched_utc,dex,pool");
    expect(lines).toHaveLength(s.count + 1);
    expect(lines[1]).toBe(`1,${s.tokens[0].mint},"'=HYPERLINK(""x""), ""quoted""",${s.tokens[0].symbol ?? ""},${s.tokens[0].launched_at},${s.tokens[0].dex},${s.tokens[0].pool ?? ""}`);
    expect((await get("/edition/2026-12-04/story/99.csv")).status).toBe(404);
  });
});

describe("feed", () => {
  it("lists the editions newest first with their headlines, escaped, and leaves out a headline with a death word", async () => {
    fresh();
    const e = JSON.parse(BODY);
    e.stories[0].theme = "RIP Bob";
    e.stories[0].headline = "12 tokens named for RIP Bob launched, half within 3 minutes.";
    e.stories[1].headline = "9 tokens named for <Fish & Chips> launched, half within 4 minutes.";
    publish(JSON.stringify(e));
    const r = await get("/feed.xml");
    expect(r.status).toBe(200);
    expect(r.type).toBe("application/atom+xml; charset=utf-8");
    expect(r.text).not.toContain("RIP Bob");
    expect(r.text).toContain("<title>No. 2: 9 tokens named for &lt;Fish &amp; Chips&gt; launched, half within 4 minutes.</title>");
    expect(r.text).toContain('<link href="https://longtailtimes.inceptyon.io/edition/2026-12-04"/>');
    expect(r.text).toContain("Data by Coingecko API.");
  });
});

describe("archive", () => {
  it("lists every edition, newest first, each at a permanent URL that loads", async () => {
    const { text } = await get("/archive");
    const links = [...text.matchAll(/href="(\/edition\/\d{4}-\d{2}-\d{2})"/g)].map((m) => m[1]);
    expect(links).toEqual(["/edition/2026-12-04", "/edition/2026-12-03"]);
    for (const l of links) expect((await get(l)).status).toBe(200);
  });
});

describe("every page", () => {
  it("shows the attribution", async () => {
    for (const path of ["/", "/edition/2026-12-03", "/edition/2026-12-04/story/1", "/archive", "/method", "/corrections", "/nope"]) {
      expect((await get(path)).text, path).toContain("Data by Coingecko API");
    }
  });

  it("returns 404 for an unknown edition or story", async () => {
    for (const path of ["/edition/2026-11-01", "/edition/2026-12-04/story/99", "/edition/x.json"]) {
      expect((await get(path)).status, path).toBe(404);
    }
    expect((await get("/edition/2026-11-01")).text).toContain("There is no edition dated 1 November 2026.");
    expect((await get("/edition/2026-12-04/story/99")).text).toMatch(/No\. \d+ has \d+ stories; there is no story 99\./);
  });

  it("answers a failed read with its own page, not cached", async () => {
    const broken = { DB: { prepare: () => { throw new Error("down"); } }, EDITIONS: store };
    const res = await app.request("/archive", {}, broken as never);
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.text()).toContain("This page could not be built.");
  });
});

describe("edition data", () => {
  it("serves the stored JSON byte for byte, so its hash can be checked", async () => {
    const { status, text, type } = await get("/edition/2026-12-04.json");
    expect(status).toBe(200);
    expect(type).toContain("application/json");
    expect(text).toBe(BODY);
    expect((await get("/")).text).toContain(sha(BODY).slice(0, 8));
  });
});

describe("integrity", () => {
  it("refuses to show a body that does not match its published hash", async () => {
    bodies.set("editions/2026-12-04.json", BODY.replace(String(edition.stories[0].count), "999999"));
    const r = await app.request("/edition/2026-12-04", {}, { DB: db, EDITIONS: store });
    expect(r.status).toBe(500);
  });
});

describe("speed", () => {
  it("reads an edition's body from storage once, then keeps it", async () => {
    reads = 0;
    for (const path of ["/", "/edition/2026-12-04", "/edition/2026-12-04/story/1", "/method"]) expect((await get(path)).status).toBe(200);
    expect(reads).toBe(1);
  });

  it("keeps pages in the edge cache under their own path and the deployed version, 404s left out", async () => {
    const kept = new Map<string, Response>();
    const g = globalThis as { caches?: unknown };
    g.caches = { default: { match: async (r: Request) => kept.get(r.url)?.clone(), put: async (r: Request, res: Response) => void kept.set(r.url, res) } };
    const env = { DB: db, EDITIONS: store, CF_VERSION_METADATA: { id: "abcdef0123456789" } };
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} };
    try {
      const first = await app.request("/edition/2026-12-03?utm=x", {}, env, ctx);
      expect(await first.text()).toContain('<link rel="stylesheet" href="/style.css?v=abcdef01"/>');
      expect([...kept.keys()]).toEqual(["http://localhost/edition/2026-12-03?v=abcdef01"]);
      reads = 0;
      forget();
      expect((await app.request("/edition/2026-12-03", {}, env, ctx)).status).toBe(200);
      expect(reads).toBe(0); // from the cache
      expect((await app.request("/edition/2026-12-09", {}, env, ctx)).status).toBe(404);
      expect((await app.request("/edition/2026-12-04/story/99", {}, env, ctx)).status).toBe(404);
      expect(kept.size).toBe(1);
    } finally {
      delete g.caches;
    }
  });

  it("keeps an edition's pages for an hour only once it is anchored and has a next edition", async () => {
    const age = async (path: string) => (await app.request(path, {}, { DB: db, EDITIONS: store })).headers.get("cache-control");
    expect(await age("/edition/2026-12-03")).toBe("public, max-age=300"); // not anchored
    db.prepare("UPDATE editions SET signature = 'sig' WHERE signature IS NULL").run();
    expect([await age("/edition/2026-12-03"), await age("/edition/2026-12-03/story/1")]).toEqual(["public, max-age=3600", "public, max-age=3600"]);
    expect(await age("/edition/2026-12-04")).toBe("public, max-age=300"); // the latest: its next link is to come
  });
});

describe("editions table", () => {
  it("refuses to change or delete a published edition, and takes a signature once", () => {
    expect(() => db.exec("UPDATE editions SET sha256 = 'x' WHERE edition_number = 2")).toThrow(/immutable/);
    expect(() => db.exec("DELETE FROM editions WHERE edition_number = 2")).toThrow(/immutable/);
    db.exec("UPDATE editions SET signature = 'sig1' WHERE edition_number = 2");
    expect(() => db.exec("UPDATE editions SET signature = 'sig2' WHERE edition_number = 2")).toThrow(/immutable/);
  });
});

describe("timeline", () => {
  it("counts every launch once, in the bar for its time", async () => {
    const { binLaunches } = await import("../src/site/timeline.tsx");
    for (const s of edition.stories) {
      const times = s.tokens.map((t: { launched_at: string }) => t.launched_at);
      const { step, start, counts } = binLaunches(times);
      expect(counts.reduce((a, b) => a + b, 0)).toBe(s.count);
      expect(counts.length).toBeLessThanOrEqual(72);
      const width = step * 60_000;
      counts.forEach((c, i) => {
        const inBar = times.filter((t: string) => Math.floor((Date.parse(t) - start) / width) === i).length;
        expect(c).toBe(inBar);
      });
    }
  });
});

describe("day to day", () => {
  it("shows each story against the day before, the regulars with their own pages, and the follow-up", async () => {
    fresh();
    const e = JSON.parse(BODY);
    e.compared = ["2026-12-02"];
    e.stories[0].days_running = 2;
    e.stories[0].previous = { covers: "2026-12-02", count: 1234 };
    e.stories[1].days_running = 1;
    e.stories[1].previous = null;
    const regular = { ...e.stories.pop(), days_running: 4, previous: { covers: "2026-12-02", count: 77 } };
    regular.rank = e.stories.length + 1;
    e.regulars = [regular];
    e.followup = { covers: "2026-12-02", edition_date: "2026-12-03", edition_number: 1, theme: "Warren", headline: "x", tokens: 1562,
      pools_checked: 1800, tokens_with_pool_over: 21, threshold_usd: 5000, checked_at: "2026-12-04T00:12:00Z" };
    publish(JSON.stringify(e, null, 2));
    const { text } = await get("/");
    expect(text).toContain('<span class="chip">Day 2</span> 1,234 the day before');
    expect(text).toContain('<span class="chip new" title="Not a story the day before">New</span>');
    expect(text).toContain("stories on 4 days running or more");
    expect(text).toContain(`<a href="/edition/2026-12-04/story/${regular.rank}">${regular.theme}</a>`);
    expect(text).toContain("<b>21</b> of 1,562");
    expect(text).toContain("more than $5,000 when checked at 00:12 UTC on 4 December");
    const page = await get(`/edition/2026-12-04/story/${regular.rank}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain("day 4 or later running as a story; the day before it had 77 tokens.");
    expect((await get("/edition/2026-12-04/followup")).status).toBe(404); // a lead-only follow-up has no page
  });

  it("follows up every story of the edition before, and lists the tokens that held in their launch order", async () => {
    fresh();
    const e = JSON.parse(BODY);
    const held = (position: number, name: string | null) =>
      ({ position, mint: `m${position}`, name, symbol: name && "HLD", launched_at: "2026-12-02T10:11:12Z", pool: `p${position}` });
    e.followup = {
      covers: "2026-12-02", edition_date: "2026-12-03", edition_number: 1, pools_checked: 1800, threshold_usd: 5000,
      checked_at: "2026-12-04T00:12:00Z",
      stories: [
        { rank: 1, theme: "Warren", headline: "x", tokens: 1562, tokens_with_pool_over: 2, held: [held(11, "Warren Coin"), held(402, null)] },
        { rank: 2, theme: "RIP Bob", headline: "y", tokens: 40, tokens_with_pool_over: 0, held: [] },
      ],
    };
    publish(JSON.stringify(e, null, 2));
    const { text } = await get("/");
    expect(text).toContain("<b>2</b> of 1,602");
    expect(text).toContain("2 stories, launched");
    expect(text).toContain('<a href="/edition/2026-12-03/story/1"><bdi>Warren</bdi></a><span class="held">2 of 1,562</span><span class="first">earliest the 11th launched</span>');
    expect(text).toContain('<a href="/edition/2026-12-03/story/2"><bdi>Story 2</bdi></a>'); // a death word: its number, not its theme
    expect(text).not.toContain("RIP Bob");
    expect(text).toContain('href="/edition/2026-12-04/followup"');
    const page = await get("/edition/2026-12-04/followup");
    expect(page.status).toBe(200);
    expect(page.text).toContain('<td class="num">11th</td><td><bdi>Warren Coin</bdi></td>');
    expect(page.text).toContain('<td class="num">402nd</td><td><span class="withheld">name withheld</span></td>');
    expect(page.text).toContain("https://www.geckoterminal.com/solana/pools/p11");
    expect(page.text).toContain("None had a pool holding more than $5,000.");
    expect(page.text).not.toContain("RIP Bob");
  });
});

describe("name context", () => {
  const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
  const figures = async (s: any, peak: { hour: number; tokens: number }, names: any[]) => {
    const front = (await get("/")).text;
    const page = (await get(`/edition/2026-12-04/story/${s.rank}`)).text;
    const li = s.rank === 1 ? front.split('class="tally"')[1].split('class="dial"')[0] : front.split(`<li data-rank="${s.rank}" style=`)[1].split("</li>")[0];
    expect(li).toContain(`${peak.tokens} in its busiest hour, <span class="t">${hh(peak.hour)}–${hh(peak.hour + 1)} UTC</span>`);
    expect(page).toContain(`Its busiest hour, ${hh(peak.hour)} to ${hh(peak.hour + 1)} UTC, had ${peak.tokens} of them.`);
    expect(li.includes('class="names"')).toBe(names.length > 0);
    for (const v of names) {
      expect(li).toContain(`<span class="n"><bdi>${v.example}</bdi> <span class="c">${v.count}</span>`);
      expect(page).toContain(`<bdi>${v.example}</bdi> <span class="num">${v.count}</span>`);
    }
  };

  it("shows each story's most common names and busiest hour, the figures on its page", async () => {
    for (const s of edition.stories) {
      const hours = new Array(24).fill(0);
      for (const t of s.tokens) hours[Number(t.launched_at.slice(11, 13))]++;
      const tokens = Math.max(...hours);
      await figures(s, { hour: hours.indexOf(tokens), tokens }, s.variants.length > 1 ? s.variants.slice(0, 3) : []);
    }
  });

  it("prints the names and hour an edition saved", async () => {
    fresh();
    const e = JSON.parse(BODY);
    const s = e.stories.find((x: any) => x.variants.length > 2);
    s.busiest_hour = { hour: 23, tokens: 2 };
    s.names = [s.variants[1]];
    publish(JSON.stringify(e, null, 2));
    await figures(s, s.busiest_hour, s.names);
  });
});

describe("news beside a story", () => {
  it("lists the outlet's headline with a link and its timing, and marks it on the timeline", async () => {
    fresh();
    const e = JSON.parse(BODY);
    const s = e.stories[0];
    const posted = new Date(Date.parse(s.first_launch) + 120_000).toISOString().slice(0, 19) + "Z";
    s.news = [{ title: "Outlet <reports> on " + s.theme, url: "https://news.example/a", source: "Outlet",
      posted_at: posted, before_first_seconds: -120 }];
    publish(JSON.stringify(e, null, 2));
    const { text } = await get(`/edition/${e.edition_date}/story/1`);
    expect(text).toContain('href="https://news.example/a"');
    expect(text).toContain("Outlet &lt;reports&gt; on");
    expect(text).toContain("Posted 2 minutes after the first of these tokens launched.");
    expect(text).toContain('class="mark"');
    const front = (await get("/")).text;
    expect(front).toContain('href="https://news.example/a"');
    expect(front).toContain(`2m after the first ${s.theme} token`);
  });

  it("gives each story one clue under its headline, the rest on its page, and says when there is none", async () => {
    fresh();
    const e = JSON.parse(BODY);
    const [lead, b, c, d] = e.stories;
    const post = { handle: "elonmusk", name: "Elon Musk", id: "2129719087127466121", url: "https://x.com/elonmusk/status/2129719087127466121", posted_at: "2026-12-06T23:26:13Z", linked_by: 11, first_link_at: "2026-12-06T23:29:40Z" };
    for (const s of e.stories) s.clues = { looked_up: 35, web: null, listed: null, series: [], x_posts: [] };
    // The page a web search found leads, ahead of a post only one token checked links; names
    // reused again and again stay on the story page.
    lead.clues.web = { title: "Gigacat", url: "https://knowyourmeme.com/memes/gigacat", source: "knowyourmeme.com", published: "2025-05-07" };
    lead.clues.series = [{ name: "Chaotic Rocket", symbol: "CHAROC", count: Math.ceil(lead.count / 2), hours: 24 }];
    lead.clues.x_posts = [{ ...post, linked_by: 1, name: null }];
    b.clues.x_posts = [post];
    lead.clues.listed = { id: "gigacat-4", name: "Gigacat", symbol: "GIGACAT" };
    e.stories[4].clues.listed = { id: "gigacat-4", name: "Gigacat", symbol: "GIGACAT" };
    // An edition from before web searches and listed coins says only what it looked for.
    e.stories[5].clues = { looked_up: 35, series: [], x_posts: [] };
    c.news = [{ title: "Outlet on " + c.theme, url: "https://news.example/c", source: "Outlet", posted_at: c.first_launch, before_first_seconds: 600 }];
    publish(JSON.stringify(e, null, 2));
    const front = (await get("/")).text;
    const clue = (rank: number) => front.split(`<li data-rank="${rank}" style=`)[1].split("</li>")[0].split('<p class="clue')[1].split("</p>")[0];
    const leadClue = front.split('class="tally"')[1].split('<p class="clue">')[1].split("</p>")[0];
    expect(leadClue).toContain('<a class="head" href="https://knowyourmeme.com/memes/gigacat" rel="nofollow noopener">Gigacat');
    expect(leadClue).toContain('<span class="src">knowyourmeme.com, May 2025</span>');
    expect(leadClue).not.toContain("again and again");
    expect(leadClue).toContain(`href="/edition/${e.edition_date}/story/1">2 more ›</a>`);
    expect(clue(b.rank)).toContain('11 of the 35 tokens checked link <a href="https://x.com/elonmusk/status/2129719087127466121"');
    expect(clue(b.rank)).toContain("one post on X by Elon Musk (@elonmusk)");
    expect(clue(b.rank)).toContain("posted 6 Dec 23:26 UTC, 3m before the first checked token linking it.");
    expect(clue(c.rank)).toContain("news.example/c");
    expect(clue(d.rank)).toContain("No news, web page, listed coin or post on X found for these names");
    expect(clue(e.stories[5].rank)).toContain("No news or post on X found for these names");
    expect(clue(e.stories[4].rank)).toContain('CoinGecko already lists a coin with this name: <a class="head" href="https://www.coingecko.com/en/coins/gigacat-4" rel="nofollow noopener"><bdi>Gigacat</bdi> (GIGACAT)');
    expect(front).not.toContain('class="wires"');
    const page = (await get(`/edition/${e.edition_date}/story/1`)).text;
    expect(page).not.toContain("again and again");
    expect(page).toContain("@elonmusk, ");
    expect(page).toContain("Found by web search");
    expect(page).toContain("knowyourmeme.com, 7 May 2025");
    expect(page).toContain("Already listed on CoinGecko");
    // A story named for its own symbol: the day's names that spell it out.
    fresh();
    d.clues.spelled = { symbol: "HENRY", symbol_tokens: 389, names: [{ name: "High Earner Not Rich Yet", symbol: "HENRY", pool: "Pool1", count: 1 }] };
    publish(JSON.stringify(e, null, 2));
    const spelt = (await get("/")).text.split(`<li data-rank="${d.rank}" style=`)[1].split("</p>")[0];
    expect(spelt).toContain('1 of the 389 tokens launched that day with the symbol HENRY is named <a class="head" href="https://www.geckoterminal.com/solana/pools/Pool1" rel="nofollow noopener"><bdi>High Earner Not Rich Yet</bdi>');
    expect((await get(`/edition/${e.edition_date}/story/${d.rank}`)).text).toContain("Spelled out");
  });
});

describe("image strip", () => {
  it("shows each front-page story's images under their token names, served by hash", async () => {
    fresh();
    const e = JSON.parse(BODY);
    const [a, b] = e.stories;
    const hash = "ab".repeat(32);
    a.images = [{ mint: a.tokens[0].mint, sha256: hash }];
    b.images = [{ mint: b.tokens[1].mint, sha256: hash }];
    publish(JSON.stringify(e, null, 2));
    bodies.set(`images/${hash}.png`, "png bytes");
    const front = (await get("/")).text;
    expect(front.match(/class="strip"/g)).toHaveLength(2);
    expect(front).toContain(`<img src="/img/${hash}.png" width="40" height="40" alt="${a.tokens[0].name}"`);

    const r = await app.request(`/img/${hash}.png`, {}, { DB: db, EDITIONS: store });
    expect([r.status, r.headers.get("content-type"), await r.text()]).toEqual([200, "image/png", "png bytes"]);
    expect(r.headers.get("cache-control")).toContain("immutable");
    expect((await get(`/img/${"cd".repeat(32)}.png`)).status).toBe(404);
    expect((await get("/img/..%2Feditions%2F2026-12-04.json")).status).toBe(404);
  });
});

describe("search", () => {
  it("shows a word's count on each published day, and prints no blocked word back", async () => {
    db.exec(read("../migrations/0012_word_counts.sql"));
    db.prepare("INSERT INTO word_counts VALUES ('2026-12-03', 'quantum', 1912), ('2026-12-03', 'cat', 7)").run();
    const { status, text } = await get("/search?w=Quantum%20Coin");
    expect(status).toBe(200);
    expect(text).toContain("Tokens with “quantum” in their name");
    // No. 1 (2 Dec) has no counts saved yet; No. 2 (3 Dec) has.
    const rows = text.split("<tbody>")[1].split("</tbody>")[0].split("<tr>").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain(">No. 1<");
    expect(rows[0]).toContain("not counted yet");
    expect(rows[1]).toContain("1,912");
    expect((await get("/search?w=two%20words")).text).toContain("One word at a time.");
    const blocked = (await get("/search?w=Porn")).text;
    expect(blocked).toContain("That is not counted");
    expect(blocked.toLowerCase()).not.toContain("porn");
    const phrase = (await get("/search?w=RIP%20Quantum")).text;
    expect(phrase).toContain("That is not counted");
    expect(phrase).not.toMatch(/RIP/i);
    expect((await get("/search")).text).toContain('<form class="search"');
    expect((await get("/")).text).toContain('<a href="/search">Search</a>');
  });
});

describe("verify button", () => {
  const load = () => import(new URL("../public/verify.js", import.meta.url).href);
  const realTx = JSON.parse(read("./fixtures/memo-tx-no3-base64.json"));
  const SIG = "5HMTsQ9yLQJexNAz2gju5eynTR5i8QMoWLYxYGvuhGuBdVFrbh5qVdUVsfG8HioVfTLUBFV9YCYAgAtEEKMeWWtE";
  const HASH = "254e33515052411e6feea9ec99ee43a964afbd52097764f11e8077507824b218";
  const NO3 = { number: 3, date: "2026-12-05" };
  /** The real transaction with one byte of its memo changed, so its signature no longer checks. */
  const tampered = () => {
    const wire = Buffer.from(realTx.transaction[0], "base64");
    const at = wire.indexOf(Buffer.from(`sha256:${HASH}`)) + 7;
    wire[at] = "3".charCodeAt(0);
    return { ...realTx, transaction: [wire.toString("base64"), "base64"] };
  };

  it("checks the anchor wallet's signature on No. 3's real memo and matches its published hash", async () => {
    const v = await load();
    const a = await v.anchorOf(realTx, SIG);
    expect(a).toMatchObject({ payer: v.WALLET, asked: true, signed: true, ok: true, memo: `The Long Tail Times No. 3, 2026-12-05, sha256:${HASH}` });
    expect(v.verdict(HASH, a, NO3, [])).toEqual({ match: true, unproven: false, problems: [] });
    expect(v.verdict(HASH, a, { number: 2, date: "2026-12-04" }).match).toBe(false);
  });

  it("shows a mismatch for an altered copy, a forged memo, another transaction or a second memo", async () => {
    const v = await load();
    const a = await v.anchorOf(realTx, SIG);
    const altered = await v.sha256Hex(new TextEncoder().encode(BODY.replace('"tokens_seen": ', '"tokens_seen": 1')));
    expect(v.verdict(altered, a, NO3)).toEqual({ match: false, unproven: false, problems: ["the hashes differ"] });
    const forged = await v.anchorOf(tampered(), SIG);
    expect(forged.signed).toBe(false);
    expect(v.verdict(forged.memo.slice(-64), forged, NO3).problems).toEqual(["the transaction's signature does not check"]);
    expect(v.verdict(HASH, await v.anchorOf(realTx, "1111"), NO3).problems).toEqual(["the RPC returned a different transaction"]);
    const second = { ...a, memo: `The Long Tail Times No. 3, 2026-12-05, sha256:${"0".repeat(64)}` };
    expect(v.verdict(HASH, a, NO3, [second]).problems).toEqual(["the anchor wallet signed another memo for No. 3 with a different hash"]);
    expect(v.verdict(HASH, a, NO3, [{ ...second, payer: "someone else" }]).match).toBe(true);
    expect(v.verdict(HASH, { ...a, signed: null }, NO3)).toEqual({ match: false, unproven: true, problems: [] });
  });

  it("checks only the wallet's own memos for a second hash, and says when its list is cut short", async () => {
    const v = await load();
    const planted = { signature: "planted", memo: `[110] The Long Tail Times No. 3, 2026-12-05, sha256:${"0".repeat(64)}`, err: null };
    const chain = (list: unknown[]) => async (_url: string, init: { body: string }) => {
      const { method, params } = JSON.parse(init.body);
      if (method === "getSignaturesForAddress") return Response.json({ result: list });
      return Response.json({ result: params[0] === "planted" ? tampered() : realTx });
    };
    const mine = { signature: SIG, memo: `[110] The Long Tail Times No. 3, 2026-12-05, sha256:${HASH}`, err: null };
    const others = await v.otherAnchors(SIG, 3, chain([planted, mine]));
    expect(others).toHaveLength(1);
    expect(v.verdict(HASH, await v.anchorOf(realTx, SIG), NO3, others).match).toBe(true);
    expect(await v.otherAnchors(SIG, 3, chain([planted]))).toBeNull(); // the asked memo is past this RPC's history
    expect(await v.otherAnchors(SIG, 3, chain(Array(1000).fill(mine)))).toBeNull();
  });

  it("asks the next public RPC when one has no such transaction or refuses", async () => {
    const v = await load();
    const answers = [Response.json({ jsonrpc: "2.0", id: 1, result: null }), Response.json({ jsonrpc: "2.0", id: 1, result: realTx })];
    const urls: string[] = [];
    expect(await v.transaction(SIG, async (url: string) => (urls.push(url), answers.shift()!))).toEqual(realTx);
    expect(urls).toEqual(v.RPCS);
    await expect(v.transaction(SIG, async () => Response.json({ error: { message: "Access forbidden" } }, { status: 403 }))).rejects.toThrow("Access forbidden");
  });

  it("puts the box on an anchored edition only", async () => {
    let text = (await get("/")).text;
    expect(text).not.toContain("data-anchor");
    db.exec("UPDATE editions SET signature = 'sig2' WHERE edition_number = 2");
    text = (await get("/")).text;
    expect(text).toContain('data-number="2" data-date="2026-12-04" data-signature="sig2"');
    expect(text).toContain('<script type="module" src="/verify.js"></script>');
  });
});

describe("dial key", () => {
  it("gives the lead its spray's colour and direction, and each further row its spray's colour", async () => {
    const { aims } = await import("../src/site/dial.tsx");
    const front = (await get("/")).text;
    const dirs = aims(edition.stories).map((a) => a.centre);
    const color = (rank: number) => front.match(new RegExp(`<g class="tracks" data-rank="${rank}" stroke="([^"]+)"`))![1];
    const lead = front.split('class="tally"')[1].split('class="dial"')[0];
    const [, c, x, y] = lead.match(/<svg class="needle"[^>]*style="--c:([^"]+)"><circle[^>]*><\/circle><line x1="10" y1="10" x2="([\d.-]+)" y2="([\d.-]+)"/)!;
    expect(c).toBe(color(1));
    const deg = (Math.atan2(Number(x) - 10, 10 - Number(y)) * 180) / Math.PI;
    expect(Math.abs((((deg - dirs[0]) % 360) + 540) % 360 - 180)).toBeLessThan(2);
    for (const s of edition.stories.slice(1)) {
      // Its name in the headline in the same colour, or ice past the dial's own colours.
      const name = s.rank <= 5 ? color(s.rank) : "var(--ice)";
      expect(front, `story ${s.rank}`).toContain(`<li data-rank="${s.rank}" style="--c:${color(s.rank)};--name:${name}">`);
      expect(front.split(`<li data-rank="${s.rank}" style=`)[1].split("</li>")[0]).not.toContain('class="needle"');
    }
  });
});

describe("inner pages", () => {
  it("links each edition to the one before and after, so any edition is a step per day from any other", async () => {
    const older = (await get("/edition/2026-12-03")).text;
    expect(older).not.toContain('rel="prev"');
    expect(older).toContain('rel="next" href="/edition/2026-12-04"');
    const newer = (await get("/")).text;
    expect(newer).toContain('rel="prev" href="/edition/2026-12-03"');
    expect(newer).not.toContain('rel="next"');
    expect((await get("/edition/2026-12-04/story/1")).text).toContain('rel="prev" href="/edition/2026-12-03"');
  });

  it("shows each edition's dial in the archive, and the story page opens on its timeline", async () => {
    const archive = (await get("/archive")).text;
    for (const d of ["2026-12-03", "2026-12-04"]) expect(archive).toContain(`<img src="/edition/${d}/dial.svg"`);
    const svg = await get("/edition/2026-12-04/dial.svg");
    expect(svg.status).toBe(200);
    expect(svg.type).toContain("image/svg+xml");
    expect(svg.text).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(svg.text).not.toMatch(/<text|<a /);
    expect((await get("/edition/2026-11-01/dial.svg")).status).toBe(404);
    const story = (await get("/edition/2026-12-04/story/1")).text;
    expect(story.indexOf('class="timeline"')).toBeGreaterThan(story.indexOf("<h1>"));
    expect(story.indexOf('class="timeline"')).toBeLessThan(story.indexOf('class="summary"'));
  });
});

describe("share card", () => {
  const fonts = () => ["patua-one-400-latin", "barlow-600-latin", "barlow-600-latin-ext", "barlow-semi-condensed-800-latin",
    "barlow-semi-condensed-800-latin-ext", "lilex-latin", "lilex-latin-ext"]
    .map((f) => new Uint8Array(readFileSync(new URL(`../src/site/fonts/${f}.ttf`, import.meta.url))));

  it("wraps the lead headline inside the text column and renders a 1200 x 630 PNG", async () => {
    const { cardSvg, textWidth, wrap } = await import("../src/site/card.tsx");
    const { toPng } = await import("../src/site/png.ts");
    expect(textWidth("iiii", 10)).toBeLessThan(textWidth("WWWW", 10));
    expect(wrap("a b c", 20, 1000, 1)).toEqual(["a b c"]);
    expect(wrap("word ".repeat(40).trim(), 40, 300, 3)).toBeNull();
    const p = { edition, body: BODY, sha256: sha(BODY), signature: null, published_at: "2026-12-04T00:20:00Z" };
    const svg = cardSvg(p);
    expect(svg).toContain(`>${edition.numbers.tokens_seen}<`);
    expect(svg).toContain("Data by Coingecko API");
    const png = await toPng(svg, readFileSync(new URL("../node_modules/@resvg/resvg-wasm/index_bg.wasm", import.meta.url)), fonts());
    const view = new DataView(png.buffer, png.byteOffset);
    expect([...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 630]);
    if (process.env.CARD_OUT) (await import("node:fs")).writeFileSync(process.env.CARD_OUT, png);
  });

  it("renders the collectible's image as a 1200 x 1200 PNG", async () => {
    const { squareSvg } = await import("../src/site/card.tsx");
    const { toPng } = await import("../src/site/png.ts");
    const copy = { edition, body: BODY, sha256: sha(BODY), signature: null, published_at: "2026-12-04T00:20:00Z" };
    expect(squareSvg(copy)).not.toContain("printing");
    // A numbered copy carries its number and its printing.
    expect(squareSvg(copy, 26)).toMatch(/>Copy 26<.*>Second printing</s);
    const svg = squareSvg(copy, 7);
    expect(svg).toMatch(/>Copy 7<.*>First printing</s);
    expect(svg).toContain(`>${edition.numbers.tokens_seen}<`);
    expect(svg).toContain("Data by Coingecko API");
    const png = await toPng(svg, readFileSync(new URL("../node_modules/@resvg/resvg-wasm/index_bg.wasm", import.meta.url)), fonts());
    const view = new DataView(png.buffer, png.byteOffset);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 1200]);
    if (process.env.SQUARE_OUT) (await import("node:fs")).writeFileSync(process.env.SQUARE_OUT, png);
  });
});

describe("death-word themes, where no news is printed", () => {
  const card = async (e: unknown) => (await import("../src/site/card.tsx")).cardSvg({ edition: e as never, body: "", sha256: "0".repeat(64), signature: null, published_at: "" });

  it("stay off the share card, the follow-up box, the archive and link previews", async () => {
    fresh();
    const e = JSON.parse(BODY);
    Object.assign(e.stories[0], { theme: "RIP Bob", headline: `${e.stories[0].count} tokens named for RIP Bob launched in 2 hours.` });
    Object.assign(e.stories[1], { theme: "Bob Funeral" });
    e.followup = { covers: "2026-12-02", edition_date: "2026-12-03", edition_number: 1, theme: "RIP Bob", headline: "h", tokens: 10,
      pools_checked: 12, tokens_with_pool_over: 2, threshold_usd: 5000, checked_at: "2026-12-04T00:12:00Z" };
    publish(JSON.stringify(e));
    const svg = await card(e);
    expect(svg).not.toMatch(/RIP Bob|Funeral/);
    expect(svg).toContain(`>${e.stories[2].count.toLocaleString("en-US")} tokens named`); // story 3's headline leads the card
    expect(svg).toContain(`>${e.stories[3].theme} <tspan`); // and story 4 is the first chip
    const front = (await get("/")).text;
    expect(front.match(/<meta name="description" content="([^"]*)"/)![1]).toBe(e.stories[2].headline);
    const box = front.split('aria-label="Follow-up"')[1].split("</section>")[0];
    expect(box).toContain('in <a href="/edition/2026-12-03/story/1">that story</a>');
    expect(box).not.toContain("RIP Bob");
    expect((await get("/archive")).text).not.toContain("RIP Bob");
    const story = (await get("/edition/2026-12-04/story/1")).text;
    expect(story).toContain('<meta property="og:title" content="The Long Tail Times, No. 2, story 1"/>');
    expect(story).not.toContain('<meta name="description"');
  });

  it("the card prints the story count when the headline will not fit or has no glyph, and skips such themes", async () => {
    const e = JSON.parse(BODY);
    e.stories[0].headline = `${"W".repeat(60)} launched.`;
    e.stories[1].theme = "量子";
    e.stories[2].theme = "Bad\u0001Theme";
    const svg = await card(e);
    expect(svg).toContain(`${e.numbers.stories.toLocaleString("en-US")} stories of ${e.method.min_story_tokens} tokens or more.`);
    expect(svg).not.toMatch(/WWWW|量子|\u0001/);
    expect(svg).toContain(e.stories[3].theme);
  });
});

describe("searched and launched", () => {
  it("lists the saved coins in CoinGecko's order with their launches and stories, and nothing without a list", async () => {
    expect((await get("/")).text).not.toContain('class="searched"');
    fresh();
    const e = JSON.parse(BODY);
    e.searched = {
      taken_at: "2026-12-04T00:05:00Z",
      coins: [
        { rank: 1, id: "bitcoin", name: "Bitcoin", symbol: "BTC", launched: 73, story: null },
        { rank: 3, id: "glova", name: "Glova", symbol: "GLOVA", launched: 294, story: 4 },
      ],
      categories: [{ rank: 1, name: "Meme" }],
    };
    publish(JSON.stringify(e));
    const box = (await get("/")).text.split('class="searched"')[1].split("</section>")[0];
    expect(box).toContain("24 hours to 00:05 UTC");
    expect(box).toContain('<li value="3"><span class="name">Glova</span><span class="sym">GLOVA</span><span class="launched">294 launched</span><a href="/edition/2026-12-04/story/4">story 4</a></li>');
    expect(box).toContain("Categories most searched: Meme");
  });
});

describe("trending on Solana", () => {
  it("lists the saved tokens in GeckoTerminal's order, down one column then the next, with launches, stories and those new that day", async () => {
    fresh();
    const e = JSON.parse(BODY);
    e.trending = {
      taken_at: "2026-12-04T00:05:00Z",
      tokens: [
        { rank: 1, mint: "M1", name: "Justice For Poppy", symbol: "Poppy", same_day: true, launched: 253, story: 3 },
        { rank: 2, mint: "M2", name: "Blip", symbol: "Blip", same_day: false, launched: 0, story: null },
        { rank: 4, mint: "M4", name: "Santa Hat", symbol: "SANTAHAT", same_day: true, launched: 12, story: null },
      ],
    };
    e.searched = { taken_at: "2026-12-04T00:05:00Z", coins: [{ rank: 1, id: "bitcoin", name: "Bitcoin", symbol: "BTC", launched: 73, story: null }], categories: [] };
    publish(JSON.stringify(e));
    const front = (await get("/")).text;
    const box = front.split('aria-label="Trending on Solana"')[1].split("</section>")[0];
    expect(box).toContain("Trending on Solana <span>the tokens of GeckoTerminal&#39;s trending Solana pools over the 24 hours to 00:05 UTC");
    expect(box).toContain('<ol style="--rows:2">');
    expect(box).toContain('<li value="1"><span class="name"><bdi>Justice For Poppy</bdi></span><span class="sym"><bdi>Poppy</bdi></span><span class="chip new" title="Itself launched on 3 December">new</span><span class="launched">253 launched</span><a href="/edition/2026-12-04/story/3">story 3</a></li>');
    expect(box).toContain('<span class="launched none">none launched</span>');
    // An edition with the trending box does not also show the searched one.
    expect(front).not.toContain("Searched and launched");
  });
});

describe("security headers", () => {
  it("sends a content security policy on pages that allows verify.js and its RPCs, and nosniff everywhere", async () => {
    const { CSP } = await import("../src/site/worker.tsx");
    const { RPCS } = await import(new URL("../public/verify.js", import.meta.url).href);
    for (const rpc of RPCS) expect(CSP).toContain(rpc);
    for (const d of ["object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"]) expect(CSP.split("; ")).toContain(d);
    const page = await app.request("/edition/2026-12-04", {}, { DB: db, EDITIONS: store });
    expect(page.headers.get("content-security-policy")).toBe(CSP);
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    const json = await app.request("/actions.json", {}, { DB: db, EDITIONS: store });
    expect([json.headers.get("content-security-policy"), json.headers.get("x-content-type-options")]).toEqual([null, "nosniff"]);
  });

  it("adds them to a response from the edge cache, whose headers cannot be changed", async () => {
    const g = globalThis as { caches?: unknown };
    // Response.redirect's headers are immutable, as a cache hit's are.
    g.caches = { default: { match: async () => Response.redirect("http://localhost/cached", 302), put: async () => {} } };
    try {
      const r = await app.request("/edition/2026-12-04/card.png", {}, { DB: db, EDITIONS: store }, { waitUntil: () => {}, passThroughOnException: () => {}, props: {} });
      expect([r.status, r.headers.get("x-content-type-options")]).toEqual([302, "nosniff"]);
    } finally {
      delete g.caches;
    }
  });
});

describe("collect this edition (R13)", () => {
  const core = () => import("../src/collect/core.ts");
  const BLOCKHASH = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
  const OTHER = "Ec1QPnz1LwWxy1RLVK1uffJgAYXa5hUoCDqtmbZNwv2C";
  const fresh32 = async () => (await (await core()).seedSigner(crypto.getRandomValues(new Uint8Array(32)))).address;
  let READER = "";

  it("encodes a royalty on the collection, and refuses shares that do not add up", async () => {
    const { collectionRoyalties, CORE_PROGRAM } = await core();
    const { base58decode } = await import("../src/publisher/solana.ts");
    const ix = collectionRoyalties({ collection: OTHER, authority: OTHER, payer: OTHER, basisPoints: 500, creators: [{ address: OTHER, percentage: 100 }] });
    expect(ix.program).toBe(CORE_PROGRAM);
    expect(ix.keys.map((k) => [k.signer, k.writable])).toEqual([[false, true], [true, true], [true, false], [false, false], [false, false]]);
    // AddCollectionPluginV1, Royalties, 500 as u16, one creator with 100%, no rule set, no plugin authority
    expect([...ix.data]).toEqual([3, 0, 0xf4, 0x01, 1, 0, 0, 0, ...base58decode(OTHER), 100, 0, 0]);
    expect(() => collectionRoyalties({ collection: OTHER, authority: OTHER, payer: OTHER, basisPoints: 500, creators: [{ address: OTHER, percentage: 90 }] })).toThrow();
  });

  it("encodes the copy's instruction as Core's CreateV1 takes it", async () => {
    const { createAsset, CORE_PROGRAM } = await core();
    const { base58decode } = await import("../src/publisher/solana.ts");
    const [asset, collection, paper, reader] = await Promise.all([fresh32(), fresh32(), fresh32(), fresh32()]);
    const ix = createAsset({ asset, collection, authority: paper, payer: reader, owner: reader, name: "No. 2 #7", uri: "https://x.test/7.json" });
    expect(ix.program).toBe(CORE_PROGRAM);
    // asset, collection, authority, payer, owner, update authority (none), system program, log wrapper (none)
    expect(ix.keys.map((k) => [k.key, k.signer, k.writable])).toEqual([
      [asset, true, true], [collection, false, true], [paper, true, false], [reader, true, true], [reader, false, false],
      [CORE_PROGRAM, false, false], ["11111111111111111111111111111111", false, false], [CORE_PROGRAM, false, false],
    ]);
    const text = (s: string) => [s.length, 0, 0, 0, ...new TextEncoder().encode(s)];
    // CreateV1, the data in the account itself, name, uri, Some(no plugins)
    expect([...ix.data]).toEqual([0, 0, ...text("No. 2 #7"), ...text("https://x.test/7.json"), 1, 0, 0, 0, 0]);
    expect(base58decode(asset).length).toBe(32);
  });

  async function setup(over: Record<string, string> = {}, accounts: unknown[] = [null], lamports = 1_000_000_000, anchored = true) {
    const { seedSigner } = await core();
    const { base58encode } = await import("../src/publisher/solana.ts");
    const seed = new Uint8Array(32).fill(9);
    const payer = await seedSigner(seed);
    READER = (await seedSigner(new Uint8Array(32).fill(3))).address;
    db.exec(read("../migrations/0010_collects.sql"));
    for (const f of ["0013_collect_landed.sql", "0014_collect_last_valid.sql", "0015_collect_serial.sql"]) {
      for (const sql of read(`../migrations/${f}`).replace(/--.*$/gm, "").split(";").filter((s) => s.trim())) {
        try { db.exec(sql); } catch (e) { if (!/duplicate column/.test(String(e))) throw e; }
      }
    }
    db.exec("DELETE FROM collect_issues");
    (await import("../src/site/collect.ts")).forgetState();
    if (anchored) db.prepare("UPDATE editions SET signature = 'sig2' WHERE edition_number = 2").run();
    const rpcCalls: string[] = [];
    // The chain as settling reads it: its finalized height, and the copies it holds, by address, with their names.
    // A burned copy keeps its account, one byte long.
    const chain = { height: 1000, blockhash: BLOCKHASH, lagging: false, garbled: false, copies: new Map<string, string>(), burned: new Set<string>() };
    const named = (name: string) => {
      const text = new TextEncoder().encode(name);
      return btoa(String.fromCharCode(text.length, 0, 0, 0, ...text));
    };
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const { method } = JSON.parse(init.body);
      rpcCalls.push(method);
      // The copy's addresses as given, then the paper's own account, last.
      if (method === "getMultipleAccounts") {
        const { params: [addresses, how] } = JSON.parse(init.body);
        if (how.commitment === "finalized") {
          return Response.json({ result: {
            context: { slot: chain.height + (chain.lagging ? 8999 : 9040) },
            value: addresses.map((a: string) => (chain.garbled ? {} : chain.copies.has(a) || chain.burned.has(a)
              ? { owner: "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d", data: [chain.burned.has(a) ? "" : named(chain.copies.get(a)!), "base64"] } : null)),
          } });
        }
        const value = addresses.map((_: string, i: number) => (i === addresses.length - 1 ? { owner: "11111111111111111111111111111111", lamports } : accounts[i] ?? null));
        return Response.json({ result: { value } });
      }
      if (method === "getBalance") return Response.json({ result: { value: lamports } });
      if (method === "getLatestBlockhash") return Response.json({ result: { value: { blockhash: chain.blockhash, lastValidBlockHeight: chain.height + 150 } } });
      if (method === "getEpochInfo") return Response.json({ result: { absoluteSlot: chain.height + 9000, blockHeight: chain.height } });
      return Response.json({ error: { message: `${method} at https://rpc.test/?api-key=secret` } });
    });
    const env = {
      DB: db, EDITIONS: store, SOLANA_RPC: "https://rpc.test/?api-key=secret", COLLECT_COLLECTION: "4WdSxN6Y1GVA3bA2tMxq9XYz3yQ5x8kNoPnG7H2Kz9uE",
      COLLECT_SECRET_KEY: base58encode(Uint8Array.from([...seed, ...payer.publicKey])), ...over,
    };
    const call = async (path: string, init: RequestInit = {}) => {
      const r = await app.request(path, init, env);
      return { status: r.status, headers: r.headers, body: (r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text()) as any };
    };
    const post = (account: unknown, o: { date?: string; ip?: string; raw?: string } = {}) =>
      call(`/api/actions/collect/${o.date ?? "2026-12-04"}`, {
        method: "POST", body: o.raw ?? JSON.stringify({ account }), headers: { "content-type": "application/json", "cf-connecting-ip": o.ip ?? "203.0.113.7" },
      });
    return { payer, env, call, post, rpcCalls, chain };
  }

  afterEach(() => vi.unstubAllGlobals());

  it("describes the action with the Actions headers, and maps the collect page to it", async () => {
    const { call } = await setup();
    const a = await call("/api/actions/collect/2026-12-04");
    expect(a.status).toBe(200);
    expect(a.headers.get("access-control-allow-origin")).toBe("*");
    expect(a.headers.get("x-blockchain-ids")).toBe("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp");
    expect(a.body).toMatchObject({ type: "action", title: "The Long Tail Times No. 2", label: "Collect, free", icon: "http://localhost/edition/2026-12-04/collect.png" });
    expect(a.body.disabled).toBeUndefined();
    expect(a.body.description).toContain("No. 2 can be collected only until the next edition is published. Copies 1 to 25 are its first printing. The paper pays for the first 25 copies, at most 3 a day from one network: 25 left. After that you pay about 0.003 SOL: Solana's storage rent and network fee, and the Metaplex protocol's fee for making the asset. None of it goes to the paper, which never charges for a copy.");
    expect(a.body.description).toContain("the collection asks for 5% of the sale");
    expect((await call("/actions.json")).body).toEqual({ rules: [{ pathPattern: "/edition/*/collect", apiPath: "/api/actions/collect/*" }] });
    // The paper's own page, where the reader's wallet signs; no outside Blink client.
    const page = await call("/edition/2026-12-04/collect");
    expect([page.status, page.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(page.body).toContain('data-collect="" data-date="2026-12-04" data-label="Collect free with"');
    expect(page.body).toContain('<script type="module" src="/collect.js"></script>');
    expect(page.body).toContain("25 left.");
    expect(page.body).toContain(`https://phantom.app/ul/browse/${encodeURIComponent("http://localhost/edition/2026-12-04/collect")}?ref=`);
    expect(page.body).not.toContain("dial.to");
    const front = (await call("/edition/2026-12-04")).body;
    expect(front).toContain("<h2>Collect this edition</h2>");
    expect(front).toContain("until the next edition is published. The paper pays for the first 25; after that a copy costs about 0.003 SOL in Solana and Metaplex protocol fees. The paper never charges for a copy.");
    expect(front).toContain('<a class="collect-go" href="/edition/2026-12-04/collect">Collect a copy</a>');
    expect((await call("/edition/2026-12-03")).body).not.toContain("Collect this edition");
    expect((await call("/edition/2026-12-04/collect.json")).body).toMatchObject({
      name: "The Long Tail Times No. 2", image: "http://localhost/edition/2026-12-04/collect.png",
      attributes: expect.arrayContaining([{ trait_type: "SHA-256", value: sha(BODY) }, { trait_type: "Anchor transaction", value: "sig2" }]),
    });
    // The latest edition before its memo is written.
    fresh();
    publish(BODY);
    const bare = await setup({}, [null], 1_000_000_000, false);
    const wait = "This edition is not anchored on Solana yet.";
    expect((await bare.call("/api/actions/collect/2026-12-04")).body).toMatchObject({ disabled: true, error: { message: wait } });
    expect((await bare.post(READER)).body).toEqual({ message: wait });
    const unanchored = await bare.call("/edition/2026-12-04/collect");
    expect(unanchored.body).toContain(wait);
    expect(unanchored.body).not.toContain("collect.js");
    expect((await bare.call("/edition/2026-12-04")).body).not.toContain("Collect this edition");
  });

  it("closes an edition once a later one is published, and says how many copies it has", async () => {
    const { call, post, env } = await setup();
    expect((await call("/api/actions/collect/2026-12-03")).body.error.message).toBe("No. 1 is closed: an edition can be collected only until the next one is published. 0 copies were collected.");
    db.prepare("UPDATE editions SET signature = 'sig1' WHERE edition_number = 1").run(); // anchored too: closed, not waiting
    db.prepare("INSERT INTO collect_issues (edition_date, wallet, asset, requester, issued_at, tx, landed) VALUES ('2026-12-03', ?, ?, 'r', '2026-12-03T09:00:00Z', 'tx', 1)").bind(READER, OTHER).run();
    const closed = "No. 1 is closed: an edition can be collected only until the next one is published.";
    expect((await call("/api/actions/collect/2026-12-03")).body).toMatchObject({ disabled: true, error: { message: `${closed} 1 copy was collected.` } });
    expect((await post(READER, { date: "2026-12-03" })).body).toEqual({ message: closed });
    const page = (await call("/edition/2026-12-03/collect")).body;
    expect(page).toContain("1 copy was collected.");
    expect(page).not.toContain("collect.js");
    expect((await call("/edition/2026-12-03")).body).not.toContain("Collect this edition");
    // One copy is one copy, however many of its reservations landed; one not yet settled is said to be.
    db.prepare("INSERT INTO collect_issues (edition_date, wallet, asset, requester, issued_at, tx, landed) VALUES ('2026-12-03', ?, ?, 'r', '2026-12-03T09:05:00Z', 'tx2', 1)").bind(READER, OTHER).run();
    db.prepare("INSERT INTO collect_issues (edition_date, wallet, asset, requester, issued_at, tx, last_valid_height, serial) VALUES ('2026-12-03', ?, ?, 'r', '2026-12-03T23:59:00Z', 'tx3', 5000, 2)").bind(OTHER, READER).run();
    // An open reservation of a copy that is already counted is not a second one.
    db.prepare("INSERT INTO collect_issues (edition_date, wallet, asset, requester, issued_at, tx) VALUES ('2026-12-03', ?, ?, 'r', '2026-12-03T09:06:00Z', 'tx4')").bind(READER, OTHER).run();
    expect((await call("/api/actions/collect/2026-12-03")).body.error.message).toBe(`${closed} 1 copy was collected. 1 more is still being checked on Solana.`);
    // The totals are the paper's record: they show whether or not it can mint now.
    const off = await app.request("/api/actions/collect/2026-12-03", {}, { ...env, COLLECT_SECRET_KEY: "" });
    expect(((await off.json()) as { error: { message: string } }).error.message).toContain("1 copy was collected.");
  });

  it("hands the wallet a mint the paper has signed as payer and as the copy, the same one while it is live", async () => {
    const { payer, post, env, call, chain } = await setup();
    const r = await post(READER);
    expect(r.status).toBe(200);
    const wire = Uint8Array.from(atob(r.body.transaction), (ch) => ch.charCodeAt(0));
    const { parseTransaction } = await import(new URL("../public/verify.js", import.meta.url).href);
    const tx = parseTransaction(wire);
    const { assetSigner, CORE_PROGRAM } = await core();
    const asset = await assetSigner(env.COLLECT_SECRET_KEY, "2026-12-04", READER);
    expect(tx.keys.slice(0, 3)).toEqual([payer.address, asset.address, READER]); // the three signers, payer first
    // Three signatures; the reader's key is the one read-only signer (it signs the memo); four accounts unsigned and read-only.
    expect([...tx.message.subarray(0, 3)]).toEqual([3, 1, 4]);
    expect(tx.keys.length).toBe(8); // those, the collection, and the Core, system, compute budget and memo programs
    expect(tx.keys).toContain(CORE_PROGRAM);
    expect(tx.memos).toEqual(["Collected The Long Tail Times No. 2, 2026-12-04"]);
    const check = async (i: number, key: Uint8Array) =>
      crypto.subtle.verify({ name: "Ed25519" }, await crypto.subtle.importKey("raw", new Uint8Array(key), { name: "Ed25519" }, false, ["verify"]), tx.signatures[i], tx.message);
    expect([await check(0, payer.publicKey), await check(1, asset.publicKey)]).toEqual([true, true]);
    expect([...tx.signatures[2]].every((b: number) => b === 0)).toBe(true); // the reader's slot, left to the wallet
    expect(r.body.message).toBe(`Your copy of No. 2 is number 1, of the first printing: ${asset.address}. The Long Tail Times pays the fees.`);
    // The number is in the copy's name on the chain, and its metadata is the copy's own.
    const text = new TextDecoder().decode(wire);
    expect(text).toContain("The Long Tail Times No. 2 #1");
    expect(text).toContain("http://localhost/edition/2026-12-04/copy/1.json");
    // Asked again while it can still be signed: the same transaction, not a second one to pay for,
    // whatever the newest blockhash is by then.
    chain.blockhash = OTHER;
    expect((await post(READER)).body).toEqual(r.body);
    expect((await db.prepare("SELECT wallet, asset, serial, free FROM collect_issues").all()).results).toEqual([{ wallet: READER, asset: asset.address, serial: 1, free: 1 }]);
    // A reservation's pages are not kept by caches: it can still give its number back.
    expect((await call("/edition/2026-12-04/copy/1.json")).headers.get("cache-control")).toBe("no-store");
    expect((await call("/edition/2026-12-04/copy/1.json")).body).toMatchObject({
      name: "The Long Tail Times No. 2 #1", image: "http://localhost/edition/2026-12-04/copy/1.png",
      attributes: expect.arrayContaining([{ trait_type: "Copy", value: 1 }, { trait_type: "Printing", value: "First" }]),
    });
    expect((await call("/edition/2026-12-04/copy/2.json")).status).toBe(404); // no reservation holds that number
    expect((await call("/edition/2026-12-04/copy/0.json")).status).toBe(404);
  });

  it("counts free copies against the daily cap and each requester's limit, and past them hands out mints the reader pays for", async () => {
    const { parseTransaction } = await import(new URL("../public/verify.js", import.meta.url).href);
    const decode = (b64: string) => parseTransaction(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
    const capped = await setup({ COLLECT_DAILY_CAP: "1" });
    expect((await capped.post(READER)).status).toBe(200);
    const paid = await capped.post(OTHER);
    expect(paid.body.message).toMatch(/^The paper's free copies of this edition are taken\. Your copy of No\. 2 is number 2, of the first printing: \S+ Your wallet pays about 0\.003 SOL, to Solana and the Metaplex protocol; the paper charges nothing\.$/);
    const tx = decode(paid.body.transaction);
    const { assetSigner } = await core();
    const asset = await assetSigner(capped.env.COLLECT_SECRET_KEY, "2026-12-04", OTHER);
    // The reader pays: fee payer first. The paper signs last of three, read-only, so it spends nothing.
    expect(tx.keys.slice(0, 3)).toEqual([OTHER, asset.address, capped.payer.address]);
    expect([...tx.message.subarray(0, 2)]).toEqual([3, 1]);
    expect([...tx.signatures[0]].every((b: number) => b === 0)).toBe(true);
    expect([...tx.signatures[2]].some((b: number) => b !== 0)).toBe(true);
    // Both hold a number; only the first is the paper's to pay for.
    expect((await db.prepare("SELECT wallet, serial, free FROM collect_issues ORDER BY rowid").all()).results).toEqual([{ wallet: READER, serial: 1, free: 1 }, { wallet: OTHER, serial: 2, free: 0 }]);
    const after = await capped.call("/api/actions/collect/2026-12-04");
    expect(after.body).toMatchObject({ label: "Collect, protocol fees only" });
    expect(after.body.description).toContain("The paper pays for the first 1 copies, at most 3 a day from one network: 0 left. After that you pay about 0.003 SOL");
    expect(after.body.description).toContain("None of it goes to the paper, which never charges for a copy.");
    fresh();
    publish(BODY);
    const busy = await setup();
    for (let i = 0; i < 3; i++) expect(decode((await busy.post(await fresh32(), { ip: "198.51.100.1" })).body.transaction).keys[0]).toBe(busy.payer.address);
    const mine = await fresh32();
    const fourth = await busy.post(mine, { ip: "198.51.100.1" });
    expect(decode(fourth.body.transaction).keys[0]).toBe(mine); // past the requester's three
    expect(fourth.body.message).toMatch(/^The paper offers 3 free copies a day to one network, and this one has had them\. Your copy of No\. 2 is number 4/);
    // The offer says so to that network, and to no other.
    const told = await busy.call("/api/actions/collect/2026-12-04", { headers: { "cf-connecting-ip": "198.51.100.1" } });
    expect(told.body.label).toBe("Collect, protocol fees only");
    expect(told.body.description).toContain("at most 3 a day from one network, and this network has had its offers today, so you pay about 0.003 SOL: Solana's storage rent");
    expect((await busy.call("/api/actions/collect/2026-12-04", { headers: { "cf-connecting-ip": "198.51.100.2" } })).body.label).toBe("Collect, free");
    expect((await busy.call("/edition/2026-12-04/collect", { headers: { "cf-connecting-ip": "198.51.100.1" } })).body).toContain('data-label="Collect with"');
    expect(decode((await busy.post(await fresh32(), { ip: "198.51.100.2" })).body.transaction).keys[0]).toBe(busy.payer.address);
    // One home connection has every address under its IPv6 /64: they are one requester.
    for (let i = 0; i < 3; i++) await busy.post(await fresh32(), { ip: `2001:db8:1:2:${i}::7` });
    const sixth = await fresh32();
    expect(decode((await busy.post(sixth, { ip: "2001:DB8:1:2:ffff::1" })).body.transaction).keys[0]).toBe(sixth);
    expect(decode((await busy.post(await fresh32(), { ip: "2001:db8:1:3::1" })).body.transaction).keys[0]).toBe(busy.payer.address);
    // Twelve reservations a day from one network, free or not; the thirteenth is refused before the chain is asked anything.
    for (let i = 0; i < 12; i++) expect((await busy.post(await fresh32(), { ip: "192.0.2.50" })).status).toBe(200);
    const asked = busy.rpcCalls.length;
    expect((await busy.post(await fresh32(), { ip: "192.0.2.50" })).body).toEqual({ message: "Too many copies were requested from this network today. Try again tomorrow." });
    expect(busy.rpcCalls.length).toBe(asked);
    // A wallet too low to pay: the reader's pays, and the message says why.
    const poor = await setup({}, [null], 1_000_000);
    const offer = (await poor.call("/api/actions/collect/2026-12-04")).body;
    expect(offer.label).toBe("Collect, protocol fees only");
    expect(offer.description).toContain("The paper pays for the first 25 copies, but its wallet cannot pay right now, so you pay about 0.003 SOL: Solana's storage rent");
    expect((await poor.call("/edition/2026-12-04/collect")).body).toContain('data-label="Collect with"');
    expect(poor.rpcCalls).toEqual(["getBalance"]); // read once, then kept for a minute
    const unpaid = await poor.post(READER);
    expect(unpaid.body.message).toMatch(/^The paper cannot pay for copies right now\. /);
    expect(decode(unpaid.body.transaction).keys[0]).toBe(READER);
    expect((await db.prepare("SELECT serial, free FROM collect_issues WHERE wallet = ?").bind(READER).all()).results).toEqual([{ serial: 1, free: 0 }]);
    // A later read that fails keeps the last answer.
    vi.stubGlobal("fetch", async () => { throw new TypeError("down"); });
    expect(await (await import("../src/site/collect.ts")).funded(poor.env, db, Date.now() + 61_000)).toBe(false);
    const broken = await setup({ COLLECT_DAILY_CAP: "100/day" });
    expect(decode((await broken.post(READER)).body.transaction).keys[0]).toBe(READER); // a bad setting makes nothing free
    const limited = await setup();
    let left = 2;
    (limited.env as Record<string, unknown>).COLLECT_LIMIT = { limit: async () => ({ success: left-- > 0 }) };
    expect((await limited.post(OTHER)).status).toBe(200);
    expect((await limited.post(OTHER)).status).toBe(200);
    const over = await limited.post(OTHER);
    expect([over.status, over.body]).toEqual([429, { message: "Too many requests from here. Try again in a minute." }]);
  });

  it("gives a number back once its transaction has expired unsent, keeps one whose copy exists, and signs one transaction per reservation", async () => {
    const { mintTransaction, freeLeft, settle, SETTLE_AFTER_MS, SETTLE_EVERY_MS } = await import("../src/site/collect.ts");
    const { byDate } = await import("../src/site/data.ts");
    const s = await setup({ COLLECT_DAILY_CAP: "1" });
    const p = (await byDate(db, store, "2026-12-04"))!;
    const at = (ms: number) => new Date(Date.parse("2026-12-05T12:00:00Z") + ms);
    const mint = (who: string, ms: number, env = s.env, ip = "203.0.113.7") => mintTransaction(p, who, "http://localhost", env, db, ip, () => at(ms));
    const left = (ms: number, env = s.env) => freeLeft(env, db, "2026-12-04", at(ms));
    const rows = async () => (await db.prepare("SELECT serial, free, landed FROM collect_issues ORDER BY rowid").all()).results;
    const assetOf = async (wallet: string) => (await db.prepare("SELECT asset FROM collect_issues WHERE wallet = ?").bind(wallet).first<{ asset: string }>())!.asset;
    const LATER = SETTLE_AFTER_MS + 1000;
    const EXPIRE = 200; // blocks: past the 150 a blockhash lasts

    expect((await mint(READER, 0)).message).toMatch(/^Your copy of No\. 2 is number 1, of the first printing: \S+ The Long Tail Times pays the fees\.$/);
    // Its transaction can still land: it holds number 1, the one copy the paper pays for.
    expect((await mint(OTHER, 60_000)).message).toMatch(/^The paper's free copies of this edition are taken\. Your copy of No\. 2 is number 2,/);
    expect(await left(60_000)).toBe(0);
    expect(s.rpcCalls).not.toContain("getEpochInfo"); // too young to ask about
    // Time alone releases nothing: the chain has not passed its last valid height.
    expect(await left(LATER)).toBe(0);
    const open = [{ serial: 1, free: 1, landed: null }, { serial: 2, free: 0, landed: null }];
    expect(await rows()).toEqual(open);
    // Nor does an answer from a node behind the finalized slot, which may not have seen the copy.
    s.chain.height += EXPIRE;
    s.chain.lagging = true;
    expect(await left(LATER + SETTLE_EVERY_MS)).toBe(0);
    expect(await rows()).toEqual(open);
    // Nor an answer that is not an account or nothing for each address.
    s.chain.lagging = false;
    s.chain.garbled = true;
    expect(await left(LATER + 2 * SETTLE_EVERY_MS)).toBe(0);
    expect(await rows()).toEqual(open);
    // The first was never sent: its number is free again. The second's copy exists: it keeps its own.
    // The chain is asked at most every SETTLE_EVERY_MS.
    s.chain.garbled = false;
    s.chain.copies.set(await assetOf(OTHER), "The Long Tail Times No. 2 #2");
    expect(await left(LATER + 2 * SETTLE_EVERY_MS + 1000)).toBe(0);
    expect(await left(LATER + 3 * SETTLE_EVERY_MS)).toBe(1);
    const third = await fresh32();
    expect((await mint(third, 2 * LATER)).message).toMatch(/number 1, of the first printing: \S+ The Long Tail Times pays the fees\.$/);
    expect((await mint(await fresh32(), 2 * LATER + 20_000)).message).toMatch(/^The paper's free copies of this edition are taken\. Your copy of No\. 2 is number 3,/);
    expect(await rows()).toEqual([{ serial: 1, free: 1, landed: 0 }, { serial: 2, free: 0, landed: 1 }, { serial: 1, free: 1, landed: null }, { serial: 3, free: 0, landed: null }]);
    // A chain that cannot be read releases nothing.
    s.chain.height += EXPIRE;
    vi.stubGlobal("fetch", async () => { throw new TypeError("down"); });
    expect(await left(4 * LATER)).toBe(0);
    expect((await rows()).map((r) => r.landed)).toEqual([0, 1, null, null]);

    // A requester who never sends gets three free offers in the day, not three at a time.
    fresh();
    publish(BODY);
    const idle = await setup({ COLLECT_DAILY_CAP: "1" });
    for (let i = 0; i < 3; i++) {
      expect((await mint(await fresh32(), i * LATER, idle.env, "198.51.100.9")).message).toContain("number 1, of the first printing");
      idle.chain.height += EXPIRE;
    }
    expect((await mint(await fresh32(), 3 * LATER, idle.env, "198.51.100.9")).message).toMatch(/^The paper offers 3 free copies a day to one network, and this one has had them\. Your copy of No\. 2 is number 1,/);
    expect(await rows()).toEqual([{ serial: 1, free: 1, landed: 0 }, { serial: 1, free: 1, landed: 0 }, { serial: 1, free: 1, landed: 0 }, { serial: 1, free: 0, landed: null }]);

    // One reservation is one transaction. Asked again while it can still be signed in time, the
    // wallet gets the same one, whatever the newest blockhash; after that it waits until the
    // reservation is settled, so no second transaction is signed for a number one can still take.
    fresh();
    publish(BODY);
    const twice = await setup({ COLLECT_DAILY_CAP: "5" });
    const first = await mint(READER, 0, twice.env);
    twice.chain.blockhash = OTHER;
    twice.chain.height += 50;
    expect(await mint(READER, 30_000, twice.env)).toEqual(first);
    const asked = twice.rpcCalls.length;
    const wait = "Number 1 is already reserved for this wallet. If its transaction was not sent, try again in about a minute.";
    await expect(mint(READER, 60_000, twice.env)).rejects.toThrow(wait);
    expect(twice.rpcCalls.length).toBe(asked); // too young to settle: the chain is not asked
    // Old enough to ask about, but its blockhash still lasts.
    await expect(mint(READER, LATER, twice.env)).rejects.toThrow(wait);
    // At its last valid height it can still land in that block.
    twice.chain.height = 1150;
    await expect(mint(READER, LATER + SETTLE_EVERY_MS, twice.env)).rejects.toThrow(wait);
    expect(await rows()).toEqual([{ serial: 1, free: 1, landed: null }]);
    // One block past it, with no copy made: the number is free, and the wallet takes it under a new transaction.
    twice.chain.height = 1151;
    const T = LATER + 2 * SETTLE_EVERY_MS;
    const second = await mint(READER, T, twice.env);
    expect(second.transaction).not.toBe(first.transaction);
    expect(second.message).toContain("number 1, of the first printing");
    expect((await mint(OTHER, T, twice.env)).message).toContain("number 2, of the first printing");
    expect(await rows()).toEqual([{ serial: 1, free: 1, landed: 0 }, { serial: 1, free: 1, landed: null }, { serial: 2, free: 1, landed: null }]);
    // A reservation lands when a Core account sits at its copy's address.
    twice.chain.copies.set(await assetOf(READER), "The Long Tail Times No. 2 #1");
    twice.chain.height += EXPIRE;
    await settle(twice.env, db, at(T + LATER));
    expect((await rows()).map((r) => r.landed)).toEqual([0, 1, 0]);
    expect(await left(T + LATER, twice.env)).toBe(4);
    // A copy made and then burned was still made: its number is not given out again.
    const burner = await fresh32();
    expect((await mint(burner, T + 2 * LATER, twice.env)).message).toContain("number 2, of the first printing");
    twice.chain.burned.add(await assetOf(burner));
    twice.chain.height += EXPIRE;
    expect((await mint(await fresh32(), T + 4 * LATER, twice.env)).message).toContain("number 3, of the first printing");
    expect((await rows()).map((r) => r.landed)).toEqual([0, 1, 0, 1, null]);
  });

  it("holds its rules in the statement that writes the reservation, against requests that arrive together", async () => {
    const { mintTransaction, PER_REQUESTER } = await import("../src/site/collect.ts");
    const { byDate } = await import("../src/site/data.ts");
    const s = await setup();
    const p = (await byDate(db, store, "2026-12-04"))!;
    const now = new Date("2026-12-05T12:00:00Z");
    // A database in which something else happens between a request's reads and its write.
    const racing = (meanwhile: () => void, before = "INSERT OR IGNORE INTO collect_issues") => {
      let done = false;
      return { prepare: (sql: string) => {
        if (!done && sql.startsWith(before)) { done = true; meanwhile(); }
        return db.prepare(sql);
      } } as never;
    };
    const mint = (who: string, meanwhile: () => void, ip = "203.0.113.7") => mintTransaction(p, who, "http://localhost", s.env, racing(meanwhile), ip, () => now);
    const put = (wallet: string, serial: number, o: { requester?: string; free?: number; tx?: string; asset?: string } = {}) =>
      db.prepare("INSERT INTO collect_issues (edition_date, wallet, asset, requester, issued_at, tx, last_valid_height, serial, free) VALUES ('2026-12-04', ?, ?, ?, '2026-12-05T12:00:00Z', ?, 5000, ?, ?)")
        .bind(wallet, o.asset ?? wallet, o.requester ?? "other", o.tx ?? "theirs", serial, o.free ?? 1).run();
    const numbers = async () => (await db.prepare("SELECT serial, free FROM collect_issues ORDER BY rowid").all()).results;

    // Another request takes number 1 first: this one takes the next, and no number is held twice.
    const rival = await fresh32();
    expect((await mint(READER, () => put(rival, 1))).message).toContain("number 2, of the first printing");
    expect(await numbers()).toEqual([{ serial: 1, free: 1 }, { serial: 2, free: 1 }]);
    const extra = await fresh32();
    await expect((async () => put(extra, 2))()).rejects.toThrow(/UNIQUE/); // and the index refuses what the statement would not
    // The same wallet's other request gets there first: its transaction is the one handed out, and only one row is written.
    const twin = await fresh32();
    expect((await mint(twin, () => put(twin, 7, { tx: "first" }))).transaction).toBe("first"); // number 3 was still free: the wallet's own row stops it
    expect((await numbers()).length).toBe(3);
    // The requester's third free offer goes out while a fourth is being prepared: the fourth is the reader's to pay.
    const requester = (await db.prepare("SELECT requester FROM collect_issues WHERE wallet = ?").bind(READER).first<{ requester: string }>())!.requester;
    const [a, b, late] = await Promise.all([fresh32(), fresh32(), fresh32()]);
    put(a, 3, { requester });
    expect(PER_REQUESTER).toBe(3);
    // (number 4 stays free throughout: only the requester's limit stops the first write)
    expect((await mint(late, () => put(b, 9, { requester }))).message).toMatch(/^The paper offers 3 free copies a day to one network, and this one has had them\. Your copy of No\. 2 is number 4,/);
    expect((await numbers()).at(-1)).toEqual({ serial: 4, free: 0 });
    // The next edition is published while a mint is being prepared: none is handed out.
    const last = await fresh32();
    await expect(mint(last, () => db.prepare("INSERT INTO editions VALUES ('2026-12-04', '2026-12-05', 3, NULL, 'x', NULL, '2026-12-05T12:00:00Z')").run(), "198.51.100.77"))
      .rejects.toThrow("No. 2 is closed: an edition can be collected only until the next one is published.");
    expect((await numbers()).length).toBe(6);
    // A transaction reserved before that is not handed out again either.
    await expect(mintTransaction(p, late, "http://localhost", s.env, db, "203.0.113.7", () => now)).rejects.toThrow("No. 2 is closed");
    // Nor when the next edition appears between the request's first check and its read of the reservation.
    fresh();
    publish(BODY);
    const again = await setup();
    const q = (await byDate(db, store, "2026-12-04"))!;
    const held = await mintTransaction(q, READER, "http://localhost", again.env, db, "203.0.113.7", () => now);
    expect(await mintTransaction(q, READER, "http://localhost", again.env, db, "203.0.113.7", () => now)).toEqual(held);
    const publish3 = () => db.prepare("INSERT INTO editions VALUES ('2026-12-04', '2026-12-05', 3, NULL, 'x', NULL, '2026-12-05T12:00:00Z')").run();
    await expect(mintTransaction(q, READER, "http://localhost", again.env, racing(publish3, "SELECT tx, asset, serial, free, issued_at"), "203.0.113.7", () => now))
      .rejects.toThrow("No. 2 is closed");
  });

  it("refuses addresses nobody can sign for, its own accounts, held or blocked copies, and fails with the headers and no secrets", async () => {
    const { payer, post, env } = await setup();
    let offCurve = new Uint8Array(32);
    const { onCurve } = await core();
    while (onCurve(offCurve)) offCurve = crypto.getRandomValues(new Uint8Array(32));
    const { base58encode } = await import("../src/publisher/solana.ts");
    for (const bad of ["nope", 42, "", "1".repeat(200), base58encode(offCurve), payer.address, env.COLLECT_COLLECTION, "11111111111111111111111111111111"]) {
      expect((await post(bad)).body).toEqual({ message: "That is not a Solana wallet address." });
    }
    expect((await post(null, { raw: "null" })).body).toEqual({ message: "That is not a Solana wallet address." });
    expect((await post(READER, { date: "2026-12-03" })).body).toEqual({ message: "No. 1 is closed: an edition can be collected only until the next one is published." });
    vi.unstubAllGlobals();
    const { CORE_PROGRAM } = await core();
    expect((await (await setup({}, [{ owner: CORE_PROGRAM }])).post(OTHER)).body).toEqual({ message: "This wallet has already collected its copy of No. 2." });
    // SOL sent to the first address: the copy goes to the next one.
    const funded = await setup({}, [{ owner: "11111111111111111111111111111111" }, null, null]);
    const moved = await funded.post(OTHER);
    expect(moved.body.message).toContain((await (await core()).assetSigner(funded.env.COLLECT_SECRET_KEY, "2026-12-04", OTHER, 1)).address);
    const sys = { owner: "11111111111111111111111111111111" };
    expect((await (await setup({}, [sys, sys, sys])).post(OTHER)).body)
      .toEqual({ message: "Other accounts already sit at this copy's addresses, so it cannot be minted." });
    expect((await (await setup({}, [sys, null, { owner: CORE_PROGRAM }])).post(OTHER)).body).toEqual({ message: "This wallet has already collected its copy of No. 2." });
    const busy = await setup();
    (busy.env as Record<string, unknown>).COLLECT_RPC_LIMIT = { limit: async () => ({ success: false }) };
    expect((await busy.post(OTHER)).body).toEqual({ message: "The paper is busy. Try again in a minute." });
    expect(busy.rpcCalls).toEqual([]);
    const big = await busy.call("/api/actions/collect/2026-12-04", { method: "POST", body: JSON.stringify({ account: OTHER, pad: "x".repeat(3000) }) });
    expect([big.status, big.headers.get("access-control-allow-origin")]).toEqual([413, "*"]);
    expect((await (await setup({ COLLECT_SECRET_KEY: "" })).post(READER)).body).toEqual({ message: "Collecting has closed." });
    const off = await (await setup({ COLLECT_SECRET_KEY: "" })).call("/api/actions/collect/2026-12-04");
    expect(off.body).toMatchObject({ disabled: true, error: { message: "Collecting has closed." } });
    expect(off.body.description).not.toContain("can be collected");
    const broken = await setup({}, [null]);
    vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed for https://rpc.test/?api-key=secret"); });
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a) => { logs.push(a.join(" ")); });
    const r = await broken.post(OTHER);
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect(JSON.stringify(r.body) + logs.join()).not.toContain("secret");
  });
});
