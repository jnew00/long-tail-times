import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Blocklist } from "../src/builder/blocklist.ts";
import * as db from "../src/builder/db.ts";
import { analyse, wordCounts } from "../src/builder/edition.ts";
import { themeWords } from "../src/builder/group.ts";
import { DAY, type TestDb, loadBlocklist, memoryDb } from "./builder/support.ts";

let bl: Blocklist;
beforeEach(async () => { bl = await loadBlocklist(); });

describe("wordCounts", () => {
  it("counts each token once per word it is filed under, and leaves out blocked and death words", () => {
    const counts = wordCounts([
      { name: "Quantum Cat" }, { name: "QuantumCoin" }, { name: "quantum quantum" }, { name: "RIP Quantum" },
      { name: "Porn Star" }, { name: null }, { name: "x".repeat(41) },
    ], bl);
    expect(counts.get("quantum")).toBe(4);
    expect(counts.get("quantumcoin")).toBe(1);
    expect(counts.get("cat")).toBe(1);
    expect(counts.get("star")).toBe(1);
    expect(counts.has("rip")).toBe(false);
    expect(counts.has("porn")).toBe(false);
    expect(counts.has("x".repeat(41))).toBe(false);
  });
});

describe("word_counts", () => {
  let conn: TestDb;
  beforeEach(async () => { conn = await memoryDb(); });
  afterEach(() => conn.close());

  it("saves a day's counts in few statements, each equal to a recount of the kept names, and keeps them fixed", async () => {
    const a = analyse(await db.tokensForDay(conn, DAY), bl);
    const counts = wordCounts(a.kept, bl);
    const many = new Map([...counts, ...Array.from({ length: 4500 }, (_, i) => [`w${i}`, 1] as [string, number])]);
    const statements = db.wordCountStatements(conn, DAY, many);
    expect(statements).toHaveLength(Math.ceil(many.size / 2000));
    await conn.batch(statements);
    const rows = (await conn.prepare("SELECT word, count FROM word_counts WHERE covers = ?").bind(DAY).all<{ word: string; count: number }>()).results;
    expect(rows).toHaveLength(many.size);
    const [word, count] = [...counts].sort((x, y) => y[1] - x[1])[0];
    expect(rows.find((r) => r.word === word)!.count).toBe(count);
    expect(a.kept.filter((t) => themeWords(t.name).has(word)).length).toBe(count);
    await expect(conn.prepare("UPDATE word_counts SET count = 0 WHERE word = ?").bind(word).run()).rejects.toThrow(/fixed/);
  });

  it("marks a day with no words as counted", async () => {
    await conn.batch(db.wordCountStatements(conn, DAY, new Map()));
    expect(await conn.prepare("SELECT word, count FROM word_counts").all()).toMatchObject({ results: [{ word: "", count: 0 }] });
  });

  it("lists published days with no counts", async () => {
    const row = (covers: string, n: number) => conn.prepare("INSERT INTO editions (covers, edition_date, edition_number, lead, sha256, signature, published_at) VALUES (?,?,?,NULL,?,NULL,?)")
      .bind(covers, db.addDays(covers, 1), n, "0".repeat(64), "2026-12-04T00:20:00Z").run();
    await row("2026-12-02", 1);
    await row(DAY, 2);
    await conn.batch(db.wordCountStatements(conn, "2026-12-02", new Map([["cat", 3]])));
    expect(await db.uncountedDays(conn)).toEqual([{ covers: DAY, published_at: "2026-12-04T00:20:00Z" }]);
  });
});
