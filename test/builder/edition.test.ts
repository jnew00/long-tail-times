import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Blocklist } from "../../src/builder/blocklist.ts";
import { type Analysis, type Edition, NotReady, build, busiestHour, checkReady, frontNames, frontPage } from "../../src/builder/edition.ts";
import { validate } from "../../src/builder/validate.ts";
import { DAY, type TestDb, fileDb, loadBlocklist, memoryDb } from "./support.ts";

let conn: TestDb;
let bl: Blocklist;
let edition: Edition;
let analysis: Analysis;

beforeAll(async () => {
  conn = await memoryDb();
  bl = await loadBlocklist();
  [edition, analysis] = await build(conn, DAY, bl);
});
afterAll(() => conn.close());

const sql = async (q: string, ...args: string[]) =>
  Object.values((await conn.prepare(q).bind(...args).first())!)[0];

describe("edition", () => {
  it("numbers match SQL", async () => {
    const n = edition.numbers;
    const dayCount = await sql("SELECT COUNT(*) FROM tokens WHERE first_pool_created_at >= '2026-12-03' " +
      "AND first_pool_created_at < '2026-12-04'");
    expect(n.tokens_seen).toBe(dayCount);
    expect(n.tokens_seen).toBe(65); // 67 in the fixture, 2 outside the day
    expect(n.hourly_utc).toHaveLength(24);
    expect(n.hourly_utc.reduce((a: number, c: number) => a + c, 0)).toBe(65);
    expect(Math.max(...n.hourly_utc)).toBe(n.busiest_hour_utc.tokens);
    expect(edition.filtered).toEqual({ blocklisted: 6, nsfw: 0, unnamed: 2 });
  });

  it("stories from the fixture", () => {
    const got = Object.fromEntries(edition.stories.map((s) => [s.theme, s.count]));
    expect(got).toEqual({ GLOVA: 6, dogbaton: 6, "Quantum Inu": 6, "WRAPPED GTA": 5, MONEYY: 5, OP_CAT: 5, "Warren Buffet": 5 });
    expect(edition.numbers.stories).toBe(7);
    expect(edition.numbers.tokens_in_stories).toBe(38);
    const counts = edition.stories.map((s) => s.count);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });

  it("blocked tokens never appear", () => {
    // Unfiltered, the five 2 Fucking Apes would make a story.
    const blocked = new Set(analysis.blocked.map((t) => t.mint));
    const shown = edition.stories.flatMap((s) => s.tokens.map((t) => t.mint));
    expect(blocked.size).toBe(6);
    expect(shown.filter((m) => blocked.has(m))).toEqual([]);
    expect(edition.stories.map((s) => s.theme)).not.toContain("2 Fucking Apes");
  });

  it("death words count in names; self-harm terms do not", () => {
    // One of the five Warren Buffets has the symbol WARREN RIP.
    expect(edition.stories.find((s) => s.theme === "Warren Buffet")?.tokens.some((t) => t.symbol === "WARREN RIP")).toBe(true);
    expect(bl.hit("RIP Warren Buffett")).not.toBeNull(); // still in the file, as a death word
  });

  it("a story whose name has a death word appears only beside a chosen headline", async () => {
    const d = await memoryDb();
    for (let i = 0; i < 8; i++) {
      await d.prepare("INSERT INTO tokens (mint, name, symbol, first_pool_created_at, first_dex) VALUES (?, 'RIP Buffett', 'RIPB', ?, 'pump-fun')")
        .bind(`rip${i}`, `2026-12-03T15:0${i}:00Z`).run();
    }
    const [without] = await build(d, DAY, bl);
    expect(without.stories.map((s) => s.theme)).not.toContain("RIP Buffett");
    expect(without.stories).toHaveLength(7);
    expect(without.numbers.most_copied.name).not.toBe("RIP Buffett");

    // A headline that names him but reports no death does not open the gate.
    await d.prepare("INSERT INTO news VALUES ('https://n.example/a', 'Buffett on the Berkshire letter', 'Outlet', NULL, '2026-12-03T13:00:00Z', '[]', '2026-12-03T13:10:00Z')").run();
    await d.prepare("INSERT INTO news VALUES ('https://n.example/b', 'Warren Buffett dies at 96', 'Outlet', NULL, '2026-12-03T14:00:00Z', '[]', '2026-12-03T14:10:00Z')").run();
    await d.prepare("INSERT INTO news_picks VALUES (?, 'test-model', '2026-12-04T00:10:00Z', 1, 1, 9)").bind(DAY).run();
    await d.prepare("INSERT INTO news_links VALUES (?, 'ripbuffett', 1, 'https://n.example/a')").bind(DAY).run();
    expect((await build(d, DAY, bl))[0].stories.map((s) => s.theme)).not.toContain("RIP Buffett");
    // A death report second does not either: a story row prints only its first headline.
    await d.prepare("INSERT INTO news_links VALUES (?, 'ripbuffett', 2, 'https://n.example/b')").bind(DAY).run();
    expect((await build(d, DAY, bl))[0].stories.map((s) => s.theme)).not.toContain("RIP Buffett");
    await d.prepare("DELETE FROM news_links WHERE story_key = 'ripbuffett'").run();
    await d.prepare("INSERT INTO news_links VALUES (?, 'ripbuffett', 1, 'https://n.example/b')").bind(DAY).run();
    await d.prepare("INSERT INTO news_links VALUES (?, 'ripbuffett', 2, 'https://n.example/a')").bind(DAY).run();
    const [withNews] = await build(d, DAY, bl);
    expect(withNews.stories[0]).toMatchObject({ theme: "RIP Buffett", count: 8 });
    expect(await validate(d, withNews, bl)).toEqual([]);

    const stripped = structuredClone(withNews);
    stripped.stories[0].news = [];
    expect((await validate(d, stripped, bl)).some((p) => p.includes("first news headline does not report a death"))).toBe(true);
    const swapped = structuredClone(withNews);
    swapped.stories[0].news.reverse();
    expect((await validate(d, swapped, bl)).some((p) => p.includes("first news headline does not report a death"))).toBe(true);
    await expect(build(d, DAY, bl, 5)).rejects.toThrow(/chosen for a front page of 9/);
    d.close();
  });

  it("a story without a printable theme stays off the front page", async () => {
    const d = await memoryDb();
    for (let i = 0; i < 7; i++) {
      await d.prepare("INSERT INTO tokens (mint, name, symbol, first_pool_created_at, first_dex) " +
        "VALUES (?, 'Buy now. Moon soon', 'BNMS', ?, 'pump-fun')").bind(`prose${i}`, `2026-12-03T12:0${i}:00Z`).run();
    }
    const [e, a] = await build(d, DAY, bl);
    d.close();
    expect(a.stories[0].count).toBe(7);
    expect(a.stories[0].theme).toBeNull();
    expect(e.numbers.stories).toBe(8);
    expect(e.stories.map((s) => s.rank)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(e.stories.flatMap((s) => s.tokens.map((t) => t.mint))).not.toContain("prose0");
  });

  it("a theme passes the validator, and a name that does not use its word fails it", async () => {
    const d = await memoryDb();
    const names = ["Quantum Coin", "Quantum Inu", "Post-Quantum Cat"];
    for (const [j, name] of names.entries()) {
      for (let i = 0; i < 6; i++) {
        await d.prepare("INSERT INTO tokens (mint, name, symbol, first_pool_created_at, first_dex) VALUES (?, ?, 'Q', ?, 'pump-fun')")
          .bind(`q${j}-${i}`, name, `2026-12-03T1${j}:0${i}:00Z`).run();
      }
    }
    const [e] = await build(d, DAY, bl);
    expect(e.stories[0]).toMatchObject({ word: "quantum", theme: "Quantum", count: 24 }); // 18 here, 6 Quantum Inu in the fixture
    expect(await validate(d, e, bl)).toEqual([]);
    const bad = structuredClone(e);
    bad.stories[0].word = "glova";
    expect((await validate(d, bad, bl)).some((p) => p.includes("theme does not print its word"))).toBe(true);
    const stray = structuredClone(e);
    stray.stories[0].tokens.push(e.stories[1].tokens[0]);
    expect((await validate(d, stray, bl)).some((p) => p.includes("names not named with 'quantum'"))).toBe(true);
    d.close();
  });

  it("compares stories with saved earlier counts and moves one on four days running to the regulars", async () => {
    const d = await memoryDb();
    const day = "2026-12-05";
    for (const [j, name] of ["GLOVA", "Lemur", "Zebra"].entries()) {
      for (let i = 0; i < 6 + j; i++) {
        await d.prepare("INSERT INTO tokens (mint, name, symbol, first_pool_created_at, first_dex) VALUES (?, ?, 'X', ?, 'pump-fun')")
          .bind(`d5-${j}-${i}`, name, `${day}T1${j}:0${i}:00Z`).run();
      }
    }
    await d.prepare("INSERT INTO polls (started_at, kind) VALUES ('2026-12-06T00:15:00Z', 'poll')").run();
    for (const [covers, story, count] of [
      ["2026-12-04", "glova", 9], ["2026-12-03", "glova", 6], ["2026-12-02", "glova", 5],
      ["2026-12-04", "lemur", 40], ["2026-12-02", "lemur", 7],
    ] as const) await d.prepare("INSERT INTO story_counts VALUES (?,?,?)").bind(covers, story, count).run();

    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-06T00:20:00Z") });
    const [e] = await build(d, day, bl);
    expect(e.compared).toEqual(["2026-12-04", "2026-12-03", "2026-12-02"]);
    expect(e.stories.map((s) => [s.rank, s.id, s.days_running, s.previous])).toEqual([
      [1, "zebra", 1, null],
      [2, "lemur", 2, { covers: "2026-12-04", count: 40 }],
    ]);
    expect(e.regulars.map((s) => [s.rank, s.id, s.days_running, s.previous?.count])).toEqual([[3, "glova", 4, 9]]);
    expect(await validate(d, e, bl)).toEqual([]);
    const bad = structuredClone(e);
    bad.stories[1].previous!.count = 41;
    expect((await validate(d, bad, bl)).some((p) => p.includes("from the saved counts"))).toBe(true);
    vi.useRealTimers();
    d.close();
  });

  it("a death-word theme never stands in the regulars strip, which prints no headlines", () => {
    const story = (theme: string, word: string) => ({ theme, word, root_key: word });
    const earlier = [1, 2, 3].map((i) => ({ covers: `2026-12-0${5 - i}`, counts: new Map([["ripbob", 9], ["bob", 9]]) }));
    const links = new Map([["ripbob", [{ url: "u", title: "Bob dies at 90", source_name: null, posted_at: "2026-12-05T01:00:00Z" }]]]);
    const { front, regulars } = frontPage([story("RIP Bob", "ripbob"), story("Bob", "bob")], 9, bl, links, earlier, new Set());
    expect([front, regulars.map((s) => s.theme)]).toEqual([[], ["Bob"]]);
  });

  it("each story's busiest hour is the earlier on a tie, and its front-page names leave out death words", () => {
    const at = (t: string) => new Date(`2026-12-03T${t}:00Z`);
    expect(busiestHour(["01:10", "01:50", "03:00", "03:20", "23:59"].map(at))).toEqual({ hour: 1, tokens: 2 });
    const v = [
      { key: "ripbob", count: 9, example: "RIP Bob" }, { key: "bob", count: 7, example: "Bob" },
      { key: "bobinu", count: 5, example: "Bob Inu" }, { key: "bobcat", count: 4, example: "Bobcat" },
    ];
    expect(frontNames(v, bl).map((x) => x.example)).toEqual(["Bob", "Bob Inu", "Bobcat"]);
    expect(frontNames(v.slice(1, 2), bl)).toEqual([]);
    for (const s of edition.stories) {
      expect(s.busiest_hour.tokens).toBe(s.tokens.filter((t) => Number(t.launched_at.slice(11, 13)) === s.busiest_hour.hour).length);
      expect(s.names).toEqual(s.variants.length > 1 ? s.variants.slice(0, 3) : []);
    }
  });

  it("end edits do not merge", () => {
    expect(edition.stories.flatMap((s) => s.tokens.map((t) => t.name))).not.toContain("POP_CAT");
  });

  it("edition metadata", () => {
    expect([edition.covers, edition.edition_date, edition.edition_number]).toEqual(["2026-12-03", "2026-12-04", 2]);
    expect(edition.backfilled).toBe(true);
    expect(edition.attribution).toBe("Data by Coingecko API");
  });

  it("waits for a poll that finished cleanly after the day, and refuses a day with a hole", async () => {
    const d = await memoryDb();
    const day = "2026-12-05";
    const poll = (at: string, note: string) => d.prepare("INSERT INTO polls (started_at, kind, note) VALUES (?, 'poll', ?)").bind(at, note).run();
    await poll("2026-12-05T23:58:00Z", "");
    await poll("2026-12-06T00:12:00Z", "page 1 status 503: upstream");
    await expect(checkReady(d, day)).rejects.toThrow(/need one that finished cleanly/);
    await poll("2026-12-06T00:14:00Z", "RUNNING");
    await expect(checkReady(d, day)).rejects.toThrow(NotReady);
    await d.prepare("UPDATE polls SET note = '' WHERE started_at = '2026-12-06T00:14:00Z'").run();
    await expect(checkReady(d, day)).resolves.toBeTruthy();
    // A poll at 03:00 the next day that never reached saved pools: the hole runs back to the
    // finished poll before it, which began inside the day.
    const late = await memoryDb();
    const at = (t: string, note: string) => late.prepare("INSERT INTO polls (started_at, kind, note) VALUES (?, 'poll', ?)").bind(t, note).run();
    await at("2026-12-05T20:00:00Z", "");
    await at("2026-12-05T20:02:00Z", "page 4 status 429: limit");
    await at("2026-12-06T03:00:00Z", "WARNING: no overlap after 400 pages; some launches may be missing");
    await at("2026-12-06T03:02:00Z", "");
    await expect(checkReady(late, day)).rejects.toThrow(/hole: the poll at 2026-12-06T03:00:00Z read back to 2026-12-06T03:00:00Z, not to the poll at 2026-12-05T20:00:00Z/);
    await expect(checkReady(late, "2026-12-07")).rejects.toThrow(/need one that finished cleanly/); // not the next day's hole: only not finished yet
    // One that ran out of pages after reading back to where that poll had seen everything (its
    // start less the 10 minutes a pool may take to appear) left no hole.
    const back = (t: string) => late.prepare("UPDATE polls SET note = ? WHERE started_at = '2026-12-06T03:00:00Z'")
      .bind(`WARNING: no overlap after 400 pages (read back to ${t}); some launches may be missing`).run();
    await back("2026-12-05T19:55:00Z");
    await expect(checkReady(late, day)).rejects.toThrow(/hole/);
    await back("2026-12-05T19:50:00Z");
    await expect(checkReady(late, day)).resolves.toBeTruthy();
    // A hole that starts after the day, less the 10 minutes, leaves the day complete.
    const next = await memoryDb();
    const n = (t: string, note: string) => next.prepare("INSERT INTO polls (started_at, kind, note) VALUES (?, 'poll', ?)").bind(t, note).run();
    await n("2026-12-06T00:10:00Z", "");
    await n("2026-12-06T05:00:00Z", "WARNING: no overlap after 400 pages (read back to 2026-12-06T00:20:00Z); some launches may be missing");
    await expect(checkReady(next, day)).resolves.toBeTruthy();
    await n("2026-12-07T00:12:00Z", "");
    await expect(checkReady(next, "2026-12-06")).rejects.toThrow(/hole/);
    // A later poll that read back past the hole fills it. The 00:00 poll left a hole from 23:46
    // (23:56 less 10 minutes) to 23:50; the 00:14 poll, catching up after a failed one, read back to
    // saved pools made before its cutoff, 15 minutes before the 00:00 poll began: 23:45.
    for (const [warned, filled] of [["2026-12-06T00:00:00Z", true], ["2026-12-06T00:02:00Z", false]] as const) {
      const fix = await memoryDb();
      const f = (t: string, note: string) => fix.prepare("INSERT INTO polls (started_at, kind, note) VALUES (?, 'poll', ?)").bind(t, note).run();
      await f("2026-12-05T23:56:00Z", "");
      await f(warned, "WARNING: no overlap after 3 pages (read back to 2026-12-05T23:50:00Z); some launches may be missing");
      await f("2026-12-06T00:12:00Z", "page 2 status 503: upstream");
      await f("2026-12-06T00:14:00Z", "");
      if (filled) await expect(checkReady(fix, day)).resolves.toBeTruthy();
      else await expect(checkReady(fix, day)).rejects.toThrow(/hole.*no later poll read back past it/); // its cutoff, 23:47, is inside the hole
    }
  });

  it("refuses incomplete or early days", async () => {
    for (const day of ["2026-12-04", "2026-12-01"]) {
      await expect(build(conn, day, bl)).rejects.toThrow(NotReady);
    }
  });
});

describe("cli", () => {
  let tmp: string;
  beforeAll(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterAll(() => vi.restoreAllMocks());
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
    vi.doUnmock("../../src/builder/edition.ts");
    vi.resetModules();
  });

  it("writes a validated edition and refuses an incomplete day", async () => {
    tmp = mkdtempSync(join(tmpdir(), "ltt-"));
    const db = await fileDb(join(tmp, "launches.db"));
    const out = join(tmp, "out");
    const { main } = await import("../../src/builder/cli.ts");
    const ok = await main(["--date", "2026-12-03", "--db", db, "--out", out, "--review", "5"]);
    const notReady = await main(["--date", "2026-12-04", "--db", db, "--out", out]);
    expect([ok, notReady]).toEqual([0, 2]);
    const written = JSON.parse(readFileSync(join(out, "editions", "2026-12-03.json"), "utf8"));
    expect(written.validation.passed).toBe(true);
    expect(existsSync(join(out, "review", "2026-12-03.md"))).toBe(true);
    expect(existsSync(join(out, "editions", "2026-12-04.json"))).toBe(false);
  });

  it("a failed validation writes nothing", async () => {
    tmp = mkdtempSync(join(tmpdir(), "ltt-"));
    const db = await fileDb(join(tmp, "launches.db"));
    const out = join(tmp, "out");
    // Corrupt the CLI's build only; the validator's own rebuild (the second call) is real,
    // so the real validator must catch the candidate itself.
    vi.resetModules();
    vi.doMock("../../src/builder/edition.ts", async (importOriginal) => {
      const real = await importOriginal<typeof import("../../src/builder/edition.ts")>();
      let calls = 0;
      return {
        ...real,
        build: async (...args: Parameters<typeof real.build>) => {
          const [e, a] = await real.build(...args);
          if (calls++ === 0) e.stories[0].count += 1;
          return [e, a] as const;
        },
      };
    });
    const { main } = await import("../../src/builder/cli.ts");
    const code = await main(["--date", "2026-12-03", "--db", db, "--out", out, "--review", "5"]);
    expect(code).toBe(1);
    expect(existsSync(out)).toBe(false);
  });
});
