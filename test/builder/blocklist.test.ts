import { beforeAll, describe, expect, it } from "vitest";
import type { Blocklist } from "../../src/builder/blocklist.ts";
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

  it("has a file hash", () => {
    expect(bl.sha256).toHaveLength(64);
  });
});
