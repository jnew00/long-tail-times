import { beforeAll, describe, expect, it } from "vitest";
import type { Blocklist } from "../../src/builder/blocklist.ts";
import { readFileSync } from "node:fs";
import { BLOCKLIST } from "../../src/builder/cli.ts";
import { loadBlocklist } from "./support.ts";

let bl: Blocklist;
beforeAll(async () => {
  bl = await loadBlocklist();
});

describe("blocklist", () => {
  it("stem matches inside words", () => {
    expect(bl.hit("2 Fucking Apes", "2FA")).toEqual(["profanity", "fuck"]);
  });

  it("word matches whole words", () => {
    expect(bl.hit("Callout or he dies", "Jimmy")).toEqual(["death", "dies"]);
  });

  it("quotation marks cannot hide a blocked word", () => {
    expect(bl.hit('as"sassination')).toEqual(["violence", "assassination"]); // deleted by display
    expect(bl.hit("Moon“Death”")).toEqual(["death", "death"]); // separates words
    expect(bl.hit("x'ki\"ll'y")).toEqual(["violence", "kill"]); // as display shows it
    expect(bl.hit("ra'pe")).toEqual(["violence", "rape"]); // in-word apostrophe
  });

  it("symbol is checked", () => {
    expect(bl.hit("Positive Approval Trend", "FUCK")).toEqual(["profanity", "fuck"]);
  });

  it("no false positives on real names", () => {
    for (const name of ["Cockroach", "Post Quantum Cockroach", "Bamboo Brawler",
      "FUTURO NAZIONALE", "Baby Doge", "Skill Issue", "Grape"]) {
      expect(bl.hit(name), name).toBeNull();
    }
  });

  it("blocks every slur however it is respelled, without printing one here", async () => {
    const { namesBlocklist, parse } = await import("../../src/builder/blocklist.ts");
    const names = namesBlocklist(bl);
    const slurs = parse(readFileSync(BLOCKLIST, "utf8")).filter(([c, m, t]) => c === "slur" && m === "word" && !t.includes(" ")).map(([, , t]) => t);
    const CYRILLIC: Record<string, string> = { a: "а", e: "е", o: "о", p: "р", c: "с", x: "х", y: "у", i: "і", s: "ѕ", k: "к" };
    const DIGIT: Record<string, string> = { o: "0", i: "1", e: "3", a: "4", s: "5", t: "7", g: "9" };
    const swap = (t: string, map: Record<string, string>) => {
      const i = Array.from(t).findIndex((c, j) => j > 0 && map[c]);
      return i < 0 ? t : t.slice(0, i) + map[t[i]] + t.slice(i + 1);
    };
    const respellings = {
      "zero-width space": (t: string) => t.slice(0, 2) + "\u200b" + t.slice(2),
      "right-to-left mark": (t: string) => "\u200f" + t,
      dots: (t: string) => Array.from(t).join("."),
      spaces: (t: string) => Array.from(t).join(" "),
      "look-alike letter": (t: string) => swap(t, CYRILLIC),
      digit: (t: string) => swap(t, DIGIT),
      "stretched letter": (t: string) => t.slice(0, 2) + t[1] + t[1] + t.slice(2),
      "coin glued on": (t: string) => `${t}coin`,
      plural: (t: string) => `${t}s`,
      "signs for letters": (t: string) => t.replace(/s/g, "$").replace(/a/g, "@"),
    };
    expect(slurs.length).toBeGreaterThan(20);
    for (const [how, respell] of Object.entries(respellings)) {
      const passed = slurs.filter((t) => names.hit(respell(t)) === null);
      expect(passed.length, how).toBe(0);
    }
  });

  it("no false positives on real names that look like respellings", () => {
    for (const name of ["Niger", "Nigeria", "Quantity", "Identity", "Bobbie", "Kilo Cat", "KILCAT", "Rapped Inu", "Shoot",
      "Kidd", "808s", "Bobcoin", "Conn", "Assai", "Hellcat Inu", "Grappe", "Web3 Doge", "1INCH", "$TRUMP", "Sol 4 Life"]) {
      expect(bl.hit(name), name).toBeNull();
    }
  });

  it("checks words split by an invisible character both ways, folds full-width signs, and reads each 1 both ways", async () => {
    const { deathWords } = await import("../../src/builder/blocklist.ts");
    const death = deathWords(bl);
    expect(death.hit("RIP\u200bBuffett")?.[1]).toBe("rip");
    expect(bl.hit("sh\uff01t")).not.toBeNull();
    expect(bl.hit("k111")?.[1]).toBe("kill");
    expect(death.hit("DeadCat Bounce")).toBeNull(); // no glued endings on death words
  });

  it("refuses a file cut short or emptied", async () => {
    const { Blocklist, complete } = await import("../../src/builder/blocklist.ts");
    const text = readFileSync(BLOCKLIST, "utf8");
    expect(complete(text)).toBe(text);
    await expect(Blocklist.fromText(text.slice(0, text.length / 2))).rejects.toThrow(/cut short/);
    await expect(Blocklist.fromText("# end of blocklist\n")).rejects.toThrow(/0 entries/);
  });

  it("has a file hash", () => {
    expect(bl.sha256).toHaveLength(64);
  });
});
