import { describe, expect, it } from "vitest";
import { buildStories, merge, near } from "../../src/builder/group.ts";

const T0 = Date.UTC(2026, 11, 3);

function tokens(k: string, n: number, { startMin = 0, stepMin = 1, name }: { startMin?: number; stepMin?: number; name?: string } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    key: k, name: name ?? k, mint: `${k}-${i}`, launched: new Date(T0 + (startMin + i * stepMin) * 60_000),
  }));
}

describe("near", () => {
  it("doubled letters merge", () => {
    expect(near("moneyy", "moneyyy")).toBe(true);
    expect(near("money", "moneyy")).toBe(true);
  });

  it("internal typos merge", () => {
    expect(near("quantum", "quantium")).toBe(true); // added letter
    expect(near("quantuminu", "quantusinu")).toBe(true); // substitution
    expect(near("quantumcat", "qauntumcat")).toBe(true); // adjacent swap
  });

  it("edits at either end do not merge", () => {
    expect(near("opcat", "popcat")).toBe(false);
    expect(near("pumpkin", "pumpkinu")).toBe(false);
    expect(near("dogecoin", "cogecoin")).toBe(false);
    expect(near("christmas", "christmax")).toBe(false);
  });

  it("short keys and digit changes do not merge", () => {
    expect(near("donkey", "monkey")).toBe(false);
    expect(near("stnks", "stenks")).toBe(false);
    expect(near("trump2024x", "trump2025x")).toBe(false);
  });
});

describe("merge", () => {
  it("no chaining through an attached variant", () => {
    const groups = merge([...tokens("quantumcat", 6), ...tokens("quantuscat", 2), ...tokens("quantusbat", 1)]);
    expect(groups.get("quantumcat")).toEqual(["quantumcat", "quantuscat"]);
    expect(groups.has("quantusbat")).toBe(true); // one edit from quantuscat, two from the root
  });
});

describe("buildStories", () => {
  it("minimum size and rank by count then tightness", () => {
    const stories = buildStories([
      ...tokens("loose", 6, { stepMin: 60 }), ...tokens("tight", 6, { stepMin: 1 }),
      ...tokens("biggest", 7), ...tokens("small", 4),
    ]);
    expect(stories.map((s) => s.root_key)).toEqual(["biggest", "tight", "loose"]);
    expect(stories.map((s) => s.rank)).toEqual([1, 2, 3]);
  });

  it("theme is the most common name", () => {
    const toks = [...tokens("glova", 3, { name: "GLOVA" }), ...tokens("glova", 2, { name: "Glova" })];
    toks.forEach((t, i) => { t.mint = `m${i}`; });
    expect(buildStories(toks)[0].theme).toBe("GLOVA");
  });
});
