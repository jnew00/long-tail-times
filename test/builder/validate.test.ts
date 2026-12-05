import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Blocklist } from "../../src/builder/blocklist.ts";
import { type Edition, build } from "../../src/builder/edition.ts";
import { checkHeadline, validate } from "../../src/builder/validate.ts";
import { DAY, type TestDb, loadBlocklist, memoryDb } from "./support.ts";

const GOOD = "294 tokens named for GLOVA launched, half within 14 hours 35 minutes.";

describe("checkHeadline", () => {
  afterEach(() => {
    vi.doUnmock("../../src/builder/headline.ts");
    vi.resetModules();
  });

  it("template passes", () => {
    expect(checkHeadline(GOOD, 294, "GLOVA", 875)).toEqual([]);
    expect(checkHeadline("6 tokens named for GTA 6 launched, half within 1 hour.", 6, "GTA 6", 60)).toEqual([]);
    expect(checkHeadline("6 tokens named for in launched, half within 7 minutes.", 6, "in", 7)).toEqual([]);
  });

  it("anything but the template is rejected", () => {
    for (const bad of [
      GOOD.replace("294", "295"), // wrong count
      "-" + GOOD, // signed
      GOOD.replace("14 hours", ".14 hours"), // fractional
      "294 tokens named for GLOVA launched, half within 35 hours 14 minutes.", // swapped
      GOOD.slice(0, -1) + ", up 12 on the day.", // extra number
      GOOD.slice(0, -1) + ". A trillion followed.", // number word
      "294 tokens named for GLOVA will launch in 14 hours 35 minutes. Insiders coordinated the pump.",
    ]) {
      expect(checkHeadline(bad, 294, "GLOVA", 875), bad).not.toEqual([]);
    }
  });

  it("printed numbers are checked without the writer", async () => {
    const real = await import("../../src/builder/headline.ts");
    const buggy = (count: number, theme: string | null, minutes: number) =>
      real.write(count >= 1000 ? count + 1 : count, theme, minutes);
    vi.resetModules();
    vi.doMock("../../src/builder/headline.ts", async (importOriginal) => ({
      ...(await importOriginal<typeof real>()), write: buggy,
    }));
    const { checkHeadline: mocked } = await import("../../src/builder/validate.ts");
    const problems = mocked(buggy(1294, "GLOVA", 875), 1294, "GLOVA", 875);
    expect(problems).toContain("printed count 1,295 is not 1294");
  });

  it("rejects a theme that reads as prose", () => {
    const theme = "GLOVA. Prices will double. More GLOVA";
    const text = `6 tokens named for ${theme} launched, half within 7 minutes.`;
    expect(checkHeadline(text, 6, theme, 7)).toContain("theme does not print as a single name");
  });

  it("rejects quotation marks even inside the theme", () => {
    for (const theme of ['"GLOVA"', "＂GLOVA＂", "「GLOVA」", "“GLOVA”", "'GLOVA'", "❝GLOVA❞"]) {
      const text = GOOD.replace("GLOVA", theme);
      expect(checkHeadline(text, 294, theme, 875), theme).toContain("contains a quotation mark");
    }
    expect(checkHeadline(GOOD.replace("GLOVA", "It's GLOVA"), 294, "It's GLOVA", 875)).toEqual([]);
  });
});

describe("validate", () => {
  let conn: TestDb;
  let bl: Blocklist;
  let edition: Edition;

  beforeAll(async () => {
    conn = await memoryDb();
    bl = await loadBlocklist();
    [edition] = await build(conn, DAY, bl);
  });
  afterAll(() => conn.close());

  const problems = (mutate: (e: any) => unknown) => {
    const e = structuredClone(edition);
    mutate(e);
    return validate(conn, e, bl);
  };

  it("built edition passes", async () => {
    expect(await validate(conn, edition, bl)).toEqual([]);
  });

  it("blocks a deliberately wrong headline", async () => {
    const p = await problems((e) => {
      const s = e.stories[0];
      s.headline = s.headline.replace(String(s.count), String(s.count + 1));
    });
    expect(p.some((x) => x.includes("headline differs from the template"))).toBe(true);
  });

  it("re-counts each story's busiest hour in SQL and keeps death words out of its front-page names", async () => {
    const hour = await problems((e) => { e.stories[0].busiest_hour = { hour: 0, tokens: 999 }; });
    expect(hour.some((x) => /story 1 .*busiest_hour .* != SQL/.test(x)), hour.join("\n")).toBe(true);
    const death = await problems((e) => {
      const s = e.stories.find((x: any) => x.names.length && !x.news.length);
      s.variants[0].example = s.names[0].example = `RIP ${s.names[0].example}`;
    });
    expect(death.some((x) => x.includes("front-page name has a death word")), death.join("\n")).toBe(true);
  });

  it("blocks any altered or added value", async () => {
    const mutations: Record<string, (e: any) => unknown> = {
      "story count": (e) => { e.stories[0].count += 1; },
      "token removed": (e) => e.stories[0].tokens.pop(),
      "theme renamed": (e) => {
        const s = e.stories[0];
        s.headline = s.headline.replace(s.theme, "Solana");
        s.theme = "Solana";
      },
      "variant count": (e) => { e.stories[0].variants[0].count = 999999; },
      "span80": (e) => { e.stories[0].span80_seconds = 999999; },
      "half window": (e) => { e.stories[0].half_window_minutes += 1; },
      "story busiest hour": (e) => { e.stories[0].busiest_hour.tokens += 1; },
      "front-page name": (e) => { e.stories.find((s: any) => s.names.length).names.reverse(); },
      "days running": (e) => { e.stories[0].days_running = 2; },
      "follow-up invented": (e) => { e.followup = { covers: "2026-12-02", tokens: 5, tokens_with_pool_over: 5 }; },
      "tokens_seen": (e) => { e.numbers.tokens_seen += 1; },
      "busiest hour": (e) => { e.numbers.busiest_hour_utc.tokens = 1; },
      "hourly moved": (e) => { const h = e.numbers.hourly_utc; h[0] += 1; h[1] -= 1; },
      "edition_number": (e) => { e.edition_number = 999999; },
      "edition_date": (e) => { e.edition_date = "1999-01-01"; },
      "collection_started": (e) => { e.method.collection_started = "1999-01-01T00:00:00Z"; },
      "min_story_tokens": (e) => { e.method.min_story_tokens = 2; },
      "attribution": (e) => { delete e.attribution; },
      "added field": (e) => { e.numbers.rugs = 12; },
      "story dropped": (e) => e.stories.pop(),
      "story limit lowered": (e) => { e.method.stories_kept = 1; e.stories = e.stories.slice(0, 1); },
      "generated_at": (e) => { e.generated_at = "1999-01-01T00:00:00Z"; },
    };
    for (const [name, mutate] of Object.entries(mutations)) {
      expect(await problems(mutate), name).not.toEqual([]);
    }
  });
});
