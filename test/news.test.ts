import { describe, expect, it } from "vitest";
import { build } from "../src/builder/edition.ts";
import { validate } from "../src/builder/validate.ts";
import { mentions, newsTerm, printable } from "../src/news/match.ts";
import { pickNews, type Ask } from "../src/news/pick.ts";
import { DAY, loadBlocklist, memoryDb } from "./builder/support.ts";

const bl = await loadBlocklist();

describe("candidate headlines", () => {
  it("match the theme as whole words, in order", () => {
    expect(mentions("AZTEC: Accelerating Post-Quantum Aztec", ["quantum"])).toBe(true);
    expect(mentions("Quantumania returns", ["quantum"])).toBe(false);
    expect(mentions("StarkWare CEO backs OP_CAT upgrade", newsTerm({ theme: "OP_CAT" }, bl)!)).toBe(true);
    expect(newsTerm({ theme: "Cat" }, bl)).toBeNull(); // too short to match safely
    expect(newsTerm({ theme: "RIP Warren Buffett" }, bl)).toEqual(["warren", "buffett"]);
    expect(newsTerm({ theme: "Rest in peace Kevin" }, bl)).toEqual(["kevin"]);
  });

  it("show no prices and pass the blocklist, apart from death words", () => {
    expect(printable("Bitcoin rebounds to $55,000 after brief plunge", bl)).toBe(false);
    expect(printable("Quantum stocks up 12% on the day", bl)).toBe(false);
    expect(printable("Warren Buffett dies at 96", bl)).toBe(true);
    expect(printable("Trader tells critics to kill yourself", bl)).toBe(false);
  });
});

describe("choosing news", () => {
  async function day() {
    const d = await memoryDb();
    for (const [j, name] of ["Quantum Coin", "Quantum Inu", "Post-Quantum Cat"].entries()) {
      for (let i = 0; i < 6; i++) {
        await d.prepare("INSERT INTO tokens (mint, name, symbol, first_pool_created_at, first_dex) VALUES (?, ?, 'Q', ?, 'pump-fun')")
          .bind(`q${j}-${i}`, name, `2026-12-03T1${j}:0${i}:00Z`).run();
      }
    }
    const news = [
      ["https://a.example/1", "Coinbase calls Code Red on quantum defenses", "2026-12-03T08:30:00Z"],
      ["https://a.example/2", "Quantum stocks up 12% on the day", "2026-12-03T09:00:00Z"],
      ["https://a.example/3", "Quantum computing firm hires new CFO", "2026-12-03T09:30:00Z"],
      ["https://a.example/4", "NSA urges post-quantum encryption", "2026-11-29T12:00:00Z"], // before the lookback
      ["https://a.example/5", "Quantum news after the day", "2026-12-04T01:00:00Z"],
    ];
    for (const [url, title, at] of news) {
      await d.prepare("INSERT INTO news VALUES (?, ?, 'Outlet', NULL, ?, '[]', ?)").bind(url, title, at, at).run();
    }
    return d;
  }

  it("offers only matching, printable headlines from the window, and keeps only offered ids", async () => {
    const d = await day();
    let offered: string[] = [];
    const ask: Ask = async (stories) => {
      offered = stories.flatMap((s) => s.candidates.map((c) => c.url));
      return { model: "test-model", picks: [{ rank: 1, ids: [stories[0].candidates[0].id, 999] }] };
    };
    const r = await pickNews(d, DAY, bl, ask);
    expect(offered).toEqual(["https://a.example/1", "https://a.example/3"]);
    expect(r.links).toEqual([{ story_key: "quantum", urls: ["https://a.example/1"] }]);

    const [e] = await build(d, DAY, bl);
    const q = e.stories.find((s) => s.word === "quantum")!;
    expect(q.news).toEqual([{ title: "Coinbase calls Code Red on quantum defenses", url: "https://a.example/1",
      source: "Outlet", posted_at: "2026-12-03T08:30:00Z",
      before_first_seconds: (Date.parse(q.first_launch) - Date.parse("2026-12-03T08:30:00Z")) / 1000 }]);
    expect(e.method.news).toMatchObject({ chosen_by: "test-model" });
    expect(await validate(d, e, bl)).toEqual([]);

    const tampered = structuredClone(e);
    tampered.stories.find((s) => s.word === "quantum")!.news[0].title = "Quantum tokens soar because of Coinbase";
    expect((await validate(d, tampered, bl)).some((p) => p.includes("differs from the saved headline"))).toBe(true);
    const timing = structuredClone(e);
    timing.stories.find((s) => s.word === "quantum")!.news[0].before_first_seconds = 60;
    expect((await validate(d, timing, bl)).some((p) => p.includes("timing does not follow"))).toBe(true);
    d.close();
  });

  it("is fixed once the edition is published", async () => {
    const d = await day();
    await d.prepare("INSERT INTO editions VALUES (?, '2026-12-04', 2, NULL, 'x', NULL, '2026-12-04T00:20:00Z')").bind(DAY).run();
    await expect(pickNews(d, DAY, bl, async () => ({ model: "m", picks: [] }))).rejects.toThrow(/fixed/);
    d.close();
  });
});
