import { describe, expect, it } from "vitest";
import { buildStories, merge, near } from "../../src/builder/group.ts";
import { key, normalise, printableTheme } from "../../src/builder/normalise.ts";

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

describe("themes", () => {
  const named = (name: string, n: number, startMin = 0) => tokens(key(normalise(name)), n, { startMin, name });

  it("a shared word that mixes scripts is no theme, so its names stay apart", () => {
    const toks = [...named("Pe\u0440es North", 5), ...named("Pe\u0440es South", 5, 60), ...named("Pe\u0440es West", 5, 120)];
    const stories = buildStories(toks);
    expect(stories.every((s) => s.word === null)).toBe(true);
    expect(stories.every((s) => s.theme === null || printableTheme(s.theme) === s.theme)).toBe(true);
  });

  it("takes theme words where the keys split, not where display() joins them", () => {
    const toks = [...named("coin\u200bFalcon North", 5), ...named("coin\u200bFalcon South", 5, 60), ...named("coin\u200bFalcon West", 5, 120)];
    const [s] = buildStories(toks);
    expect([s.word, s.theme, s.count]).toEqual(["falcon", "Falcon", 15]);
  });

  it("names sharing a word merge into one story about the word", () => {
    const toks = [...named("Quantum Coin", 9), ...named("Quantum Inu", 7, 60), ...named("Post-Quantum Cat", 6, 120), ...named("QuantumCoin Pepe", 2, 200)];
    const [s] = buildStories(toks);
    expect(s.word).toBe("quantum");
    expect(s.theme).toBe("Quantum");
    expect(s.count).toBe(24); // smaller names using the word join too
    expect(s.variants.map((v) => v.count)).toEqual([9, 7, 6, 2]);
  });

  it("one big name with a few hangers-on stays a story about that name", () => {
    const toks = [...named("Mayhem Boost", 30), ...named("Mayhem", 6, 60), ...named("Mayhem Blocky", 5, 120)];
    expect(buildStories(toks).map((s) => [s.word, s.theme, s.count])).toEqual([
      [null, "Mayhem Boost", 30], [null, "Mayhem", 6], [null, "Mayhem Blocky", 5],
    ]);
  });

  it("needs three names of five or more, five letters, and no common word", () => {
    expect(buildStories([...named("Gold Inu", 6), ...named("Gold Egg", 6, 60), ...named("Gold Bar", 6, 120)]).every((s) => !s.word)).toBe(true);
    expect(buildStories([...named("Rocket Doom", 6), ...named("Rocket Chaos", 6, 60)]).every((s) => !s.word)).toBe(true);
    expect(buildStories([...named("Solana Inu", 6), ...named("Solana Cat", 6, 60), ...named("Solana Dog", 6, 120)]).every((s) => !s.word)).toBe(true);
  });

  it("counts a word glued to coin, and lets the larger theme claim a name first", () => {
    const toks = [
      ...named("Warren Currency", 20), ...named("Warren Buffett", 12, 30), ...named("Warren", 8, 60),
      ...named("BuffettCoin", 9, 90), ...named("Buffett Coin", 7, 120), ...named("Buffett Pepe", 5, 150),
    ];
    const stories = buildStories(toks);
    expect(stories.map((s) => [s.theme, s.count])).toEqual([["Warren", 40], ["Buffett", 21]]);
  });
});
