import { beforeAll, describe, expect, it } from "vitest";
import type { Blocklist } from "../../src/builder/blocklist.ts";
import { linkedPosts, lookupMints, namePairs, postedAt, spells, storyClues } from "../../src/builder/clues.ts";
import { build, storyId } from "../../src/builder/edition.ts";
import { validate } from "../../src/builder/validate.ts";
import { DAY, loadBlocklist, memoryDb } from "./support.ts";
import { candidates, checkListed, forFind, pageDate, search, unlisted, unsearched } from "../../src/publisher/clues.ts";
import { listedChecks, storyChecks } from "../../src/builder/db.ts";
import { api } from "../../src/collector/feed.ts";

const POST = "2129719087127466121"; // posted 2026-12-06 23:26:13 UTC
const links = (twitter: string | null, ...websites: string[]) => ({ twitter, websites: JSON.stringify(websites) });

let blocklist: Blocklist;
beforeAll(async () => {
  blocklist = await loadBlocklist();
});

describe("clues", () => {
  it("reads posts from handles and links, once each, and their time from the id", () => {
    expect(postedAt(POST)).toBe("2026-12-06T23:26:13Z");
    expect(linkedPosts(links(`elonmusk/status/${POST}`, `https://x.com/ElonMusk/status/${POST}?s=20`, `https://fxtwitter.com/SpaceX/status/${POST}`)))
      .toEqual([{ handle: "elonmusk", id: POST }, { handle: "SpaceX", id: POST }]);
    // Not an account, a profile without a post, and links that are not on X.
    expect(linkedPosts(links(`i/web/status/${POST}`, "https://x.com/i/web/status/" + POST, "https://x.com/Tesla", `https://example.com/SpaceX/status/${POST}`))).toEqual([]);
    expect(linkedPosts(links(null, "not json"))).toEqual([]);
  });

  it("finds the posts public accounts made, most linked first", () => {
    const at = (h: number, m: number) => `2026-12-06T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`;
    const tokens = [
      ...Array.from({ length: 12 }, (_, i) => ({ mint: `a${i}`, name: "Chaotic Rocket", symbol: "CHAROC", launched_at: at(i * 2, 0) })),
      ...Array.from({ length: 9 }, (_, i) => ({ mint: `b${i}`, name: "Doomed Rocket", symbol: "DOOROC", launched_at: at(i, 30) })),
      { mint: "c0", name: "Team Rocket", symbol: "Rocket", launched_at: at(23, 27) },
      { mint: "c1", name: "Space Rocket", symbol: "SR", launched_at: at(23, 28) },
      { mint: "c2", name: "Space Rocket", symbol: "SR2", launched_at: at(23, 29) },
    ].sort((x, y) => x.launched_at.localeCompare(y.launched_at));
    const linked = new Map([
      ["c0", links("someone/status/2129243969599254697")],
      ["c1", links(`elonmusk/status/${POST}`)],
      ["c2", links(null, `https://x.com/elonmusk/status/${POST}`)],
      ["a0", links(null)],
    ]);
    const authors = new Map([[POST, "elonmusk"]]);
    const c = storyClues(tokens, linked, new Map([["elonmusk", 1], ["someone", 0]]), authors, blocklist, "2026-12-07T00:00:00Z");
    expect(c.looked_up).toBe(4);
    expect(c.web).toBeNull();
    expect(c.x_posts).toEqual([{
      handle: "elonmusk", name: null, id: POST, url: `https://x.com/elonmusk/status/${POST}`, posted_at: "2026-12-06T23:26:13Z",
      linked_by: 2, first_link_at: at(23, 28),
    }]);
    // The day must have ended after the post, and X must give the account as its author.
    expect(storyClues(tokens, linked, new Map([["elonmusk", 1]]), authors, blocklist, "2026-12-06T23:00:00Z").x_posts).toEqual([]);
    expect(storyClues(tokens, linked, new Map([["elonmusk", 1]]), new Map([[POST, "someone"]]), blocklist, "2026-12-07T00:00:00Z").x_posts).toEqual([]);
    // Each exact name and symbol is looked up once, the most common first.
    expect(lookupMints(tokens).slice(0, 2)).toEqual(["a0", "b0"]);
  });

  it("searches each story once, saves only a page with a title, and drops one found sensitive", async () => {
    const d = await memoryDb();
    const now = new Date("2026-12-04T00:30:00Z");
    expect([pageDate("3 days ago", now), pageDate("April 30, 2025", now), pageDate("2 months ago", now), pageDate("soon", now), pageDate(null, now)])
      .toEqual(["2026-12-01", "2025-04-30", null, null, null]);
    const stories = await unsearched(d, DAY, await candidates(d, DAY, blocklist, 9));
    const [first, second, ...rest] = stories;
    const told: string[] = [];
    const find = async (s: { theme: string }) => {
      told.push(s.theme);
      if (s.theme === first.theme) return { model: "m", url: "https://www.example.com/a", title: "A page", published: "2026-12-02", sensitive: false };
      if (s.theme === second.theme) return { model: "m", url: null, title: null, published: null, sensitive: true };
      throw new Error("search failed");
    };
    expect(await search(d, find, DAY, stories, () => now)).toEqual([2, rest.length, 1]);
    const saved = await storyChecks(d, DAY);
    expect(saved.get(first.root_key)).toEqual({ story_id: storyId(first), theme: first.theme, url: "https://www.example.com/a", title: "A page", source: "example.com", published: "2026-12-02", sensitive: 0 });
    expect(saved.get(second.root_key)?.sensitive).toBe(1);
    // The sensitive story is no longer a candidate; the failed ones are searched again.
    const again = await unsearched(d, DAY, await candidates(d, DAY, blocklist, 9));
    expect(again.map((s) => s.theme)).not.toContain(second.theme);
    expect(again.map((s) => s.theme)).toEqual(expect.arrayContaining(rest.map((s) => s.theme)));
    expect(told).toEqual(stories.map((s) => s.theme));
  });

  it("keeps the Solana coin CoinGecko lists with a story's most common name and symbol on another address, not flagged NSFW", async () => {
    const d = await memoryDb();
    const stories = await candidates(d, DAY, blocklist, 9);
    const top = (s: (typeof stories)[number]) => namePairs(s.tokens)[0];
    const [copied, none, failing] = stories.filter((s) => top(s).name && top(s).symbol);
    const OTHER = "Copy1111111111111111111111111111111111111";
    const asked: string[] = [];
    const fetch = (async (url: string) => {
      const u = new URL(url);
      asked.push(u.pathname);
      if (u.pathname.endsWith("/search")) {
        const q = u.searchParams.get("query")!;
        if (q === top(failing).name!.trim()) return Response.json({ status: { error_code: 10002 } }); // not a search answer
        const s = q === top(copied).name!.trim() ? copied : none;
        const hit = (id: string) => ({ id, name: ` ${q.toUpperCase()}`, symbol: top(s).symbol!.toLowerCase(), market_cap_rank: 12 });
        return Response.json({ coins: [{ id: "other", name: q, symbol: "NOPE" }, hit(s === copied ? "own" : "eth"), hit(s === copied ? "copy" : "flagged")] });
      }
      if (u.pathname.includes("/onchain/")) return Response.json({ data: { attributes: { is_nsfw: u.pathname.includes("Nsfw1") } } });
      const id = u.pathname.split("/").pop();
      const solana = { own: copied.tokens[0].mint, copy: OTHER, flagged: "Nsfw111111111111111111111111111111111111111" }[id!];
      return Response.json({ platforms: solana ? { solana } : { ethereum: "0xabc" } });
    }) as typeof globalThis.fetch;
    const now = new Date("2026-12-04T00:30:00Z");
    const [saved, failed] = await checkListed(d, api("k", "demo"), DAY, [copied, none, failing], { fetch, sleep: async () => {}, now: () => now });
    expect([saved, failed]).toEqual([2, 1]);
    const checks = await listedChecks(d, DAY);
    // The first hit is one of the story's own tokens, so the next is kept.
    expect(checks.get(copied.root_key)).toEqual({ story_id: storyId(copied), name: top(copied).name, symbol: top(copied).symbol,
      coin_id: "copy", coin_name: top(copied).name!.trim().toUpperCase(), coin_symbol: top(copied).symbol!.toLowerCase(), coin_rank: 12, coin_mint: OTHER });
    // An Ethereum coin and a flagged token are not kept.
    expect(checks.get(none.root_key)?.coin_id).toBeNull();
    expect(asked.filter((p) => p.startsWith("/api/v3/coins/"))).toEqual(["/api/v3/coins/own", "/api/v3/coins/copy", "/api/v3/coins/eth", "/api/v3/coins/flagged"]);
    expect((await unlisted(d, DAY, [copied, none, failing])).map((s) => s.root_key)).toEqual([failing.root_key]);
    // A check made under a name and symbol the story no longer has most often is made again.
    await d.prepare("UPDATE listed_checks SET symbol = 'OLD' WHERE story_key = ?").bind(none.root_key).run();
    expect((await unlisted(d, DAY, [copied, none, failing])).map((s) => s.root_key)).toEqual([none.root_key, failing.root_key]);
    // The search is told the listed coin.
    expect((await forFind(d, copied, DAY)).listed).toEqual({ name: top(copied).name!.trim().toUpperCase(), symbol: top(copied).symbol!.toLowerCase(), id: "copy", rank: 12 });
  });

  it("spells out a story named for its own symbol from the day's names whose initials spell it", async () => {
    expect(spells("High Earner Not Rich Yet", "HENRY")).toBe("high earner not rich yet");
    expect(spells("H.E.N.R.Y", "HENRY")).toBeNull();
    expect(spells("Henry", "HENRY")).toBeNull();
    const d = await memoryDb();
    const token = (i: number, name: string, symbol: string, h: number) =>
      d.prepare("INSERT INTO tokens VALUES (?,?,?,?,?,?,?,?,?,?)").bind(`Henry${i}`, name, symbol, null, 6, null, `HenryPool${i}`,
        `${DAY}T${String(h).padStart(2, "0")}:00:${String(i).padStart(2, "0")}Z`, "pump-fun", `${DAY}T23:59:00Z`);
    await d.batch([
      ...Array.from({ length: 40 }, (_, i) => token(i, "HENRY", "HENRY", 12)),
      token(40, "High Earner Not Rich Yet", "HENRY", 9),
      token(41, "high earner, not rich yet", "$henry", 10),
      token(42, "Hungry Eagles Nest Right Yonder", "HENRY", 8),
      token(43, "H E N R Y", "HENRY", 8),
      token(44, "Hidden Earner Not Rich Yet", "HENRYX", 8),
      d.prepare("INSERT INTO nsfw_checks VALUES (?,?,?,?,?)").bind("High Earner Not Rich Yet", "HENRY", "Henry40", 0, "2026-12-04T00:10:00Z"),
    ]);
    const [edition] = await build(d, DAY, blocklist, 9);
    const henry = edition.stories.find((s) => s.theme === "HENRY")!;
    // The eagles' name was not checked for is_nsfw, so it is not shown.
    expect(henry.clues!.spelled).toEqual({
      symbol: "HENRY", symbol_tokens: 44, names: [{ name: "High Earner Not Rich Yet", symbol: "HENRY", pool: "HenryPool40", count: 2 }],
    });
    expect(await validate(d, edition, blocklist, 9)).toEqual([]);
    const tampered = structuredClone(edition);
    tampered.stories.find((s) => s.theme === "HENRY")!.clues!.spelled!.names[0].count = 3;
    expect((await validate(d, tampered, blocklist, 9)).some((p) => p.includes("clues: spelled"))).toBe(true);
    await d.prepare("INSERT INTO nsfw_checks VALUES (?,?,?,?,?)").bind("Hungry Eagles Nest Right Yonder", "HENRY", "Henry42", 0, "2026-12-04T00:10:00Z").run();
    expect((await build(d, DAY, blocklist, 9))[0].stories.find((s) => s.theme === "HENRY")!.clues!.spelled!.names.map((v) => v.count)).toEqual([2, 1]);
    // A story not named for its symbol has none.
    expect(edition.stories.filter((s) => s.theme !== "HENRY").every((s) => s.clues!.spelled === null)).toBe(true);
  });

  it("puts clues in the edition, and the validator recounts them from the saved links", async () => {
    const d = await memoryDb();
    const [plain, analysis] = await build(d, DAY, blocklist, 9);
    // A story of two or more names and symbols.
    const at = plain.stories.findIndex((s) => lookupMints(s.tokens).length > 1);
    const lead = plain.stories[at];
    // Two tokens of the sample looked up: the first of the two most common names and symbols.
    const [a, b] = lookupMints(lead.tokens).map((m) => lead.tokens.find((t) => t.mint === m)!);
    const [first, second] = a.launched_at <= b.launched_at ? [a, b] : [b, a];
    await d.batch([
      d.prepare("INSERT INTO token_links VALUES (?,?,?,?)").bind(first.mint, `elonmusk/status/${POST}`, "[]", "2026-12-04T00:15:00Z"),
      d.prepare("INSERT INTO token_links VALUES (?,?,?,?)").bind(second.mint, null, JSON.stringify([`https://x.com/elonmusk/status/${POST}`]), "2026-12-04T00:15:00Z"),
      d.prepare("INSERT INTO x_accounts VALUES (?,?,?,?,?)").bind("elonmusk", 1, "test", "2026-12-04T00:16:00Z", JSON.stringify(["Elon Musk"])),
      d.prepare("INSERT INTO x_posts VALUES (?,?,?,?)").bind("1857000000000000000", "elonmusk", "2026-12-04T00:17:00Z", "Elon Musk"),
      d.prepare("INSERT INTO story_checks VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(DAY, analysis.stories.find((s) => s.theme === lead.theme)!.root_key, lead.id, lead.theme, "https://knowyourmeme.com/memes/x", "Know the meme", "knowyourmeme.com", "2025-05-07", 0, "test", "2026-12-04T00:16:00Z"),
      d.prepare("INSERT INTO listed_checks VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(DAY, analysis.stories.find((s) => s.theme === lead.theme)!.root_key, lead.id, namePairs(lead.tokens)[0].name, namePairs(lead.tokens)[0].symbol, "gigacat-4", "Gigacat", "GIGACAT", 9349, "Copy1111111111111111111111111111111111111", "2026-12-04T00:16:00Z"),
    ]);
    // The fixture's day ends before the post, so give it an older one.
    const older = "1857000000000000000";
    await d.prepare("UPDATE token_links SET twitter = replace(twitter, ?, ?), websites = replace(websites, ?, ?)").bind(POST, older, POST, older).run();
    const [edition] = await build(d, DAY, blocklist, 9, new Date("2026-12-04T00:20:00Z"));
    const clues = edition.stories[at].clues!;
    expect(clues.looked_up).toBe(2);
    expect(clues.x_posts).toMatchObject([{ handle: "elonmusk", name: "Elon Musk", id: older, linked_by: 2, first_link_at: first.launched_at }]);
    expect(clues.web).toEqual({ title: "Know the meme", url: "https://knowyourmeme.com/memes/x", source: "knowyourmeme.com", published: "2025-05-07" });
    expect(clues.listed).toEqual({ id: "gigacat-4", name: "Gigacat", symbol: "GIGACAT" });
    expect(edition.regulars.every((s) => s.clues === null)).toBe(true);
    expect(await validate(d, edition, blocklist, 9)).toEqual([]);

    const tampered = structuredClone(edition);
    tampered.stories[at].clues!.x_posts[0].linked_by = 3;
    tampered.stories[at].clues!.x_posts[0].posted_at = "2026-12-03T12:00:00Z";
    const problems = await validate(d, tampered, blocklist, 9);
    expect(problems.some((p) => p.includes("linked_by 3 != 2 saved links"))).toBe(true);
    expect(problems.some((p) => p.includes("posted_at does not follow from its id"))).toBe(true);
    tampered.stories[at].clues!.web!.title = "Something else";
    expect((await validate(d, tampered, blocklist, 9)).some((p) => p.includes("clues: web"))).toBe(true);
    tampered.stories[at].clues!.listed = { id: "bitcoin", name: "Bitcoin", symbol: "BTC" };
    expect((await validate(d, tampered, blocklist, 9)).some((p) => p.includes("clues: listed"))).toBe(true);
    // A check made under another name and symbol than the story's most common shows nothing.
    await d.prepare("UPDATE listed_checks SET symbol = 'OLD'").run();
    expect((await build(d, DAY, blocklist, 9))[0].stories[at].clues!.listed).toBeNull();
    expect((await validate(d, edition, blocklist, 9)).some((p) => p.includes("clues: listed"))).toBe(true);
    // A post on a social network is never the web clue.
    await d.prepare("UPDATE story_checks SET url = 'https://x.com/someone/status/1', source = 'x.com'").run();
    expect((await build(d, DAY, blocklist, 9))[0].stories[at].clues!.web).toBeNull();
    await d.prepare("UPDATE story_checks SET url = 'https://knowyourmeme.com/memes/x', source = 'knowyourmeme.com'").run();

    // A story its search found sensitive leaves the front page, and an edition that shows it fails.
    await d.prepare("UPDATE story_checks SET sensitive = 1").run();
    const [without] = await build(d, DAY, blocklist, 9);
    expect(without.stories.map((s) => s.theme)).not.toContain(lead.theme);
    expect(await validate(d, without, blocklist, 9)).toEqual([]);
    expect((await validate(d, edition, blocklist, 9)).some((p) => p.includes("was found sensitive but is shown"))).toBe(true);
    await d.prepare("UPDATE story_checks SET sensitive = 0").run();

    // An account judged private is not named, whatever its tokens link.
    await d.prepare("UPDATE x_accounts SET public = 0").run();
    expect((await build(d, DAY, blocklist, 9))[0].stories[at].clues!.x_posts).toEqual([]);
    expect((await validate(d, edition, blocklist, 9)).some((p) => p.includes("is not judged public"))).toBe(true);
  });
});
