import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/builder/blocklist.ts";
import { build } from "../src/builder/edition.ts";
import { validate } from "../src/builder/validate.ts";
import { api } from "../src/collector/feed.ts";
import { runOnce, type Deps, type Store } from "../src/publisher/job.ts";
import { check, unchecked } from "../src/publisher/nsfw.ts";
import * as followup from "../src/publisher/followup.ts";
import { key, normalise } from "../src/builder/normalise.ts";
import { anchor, base58decode, base58encode, findMemo, memoTransaction, signer, type Rpc } from "../src/publisher/solana.ts";
import { DAY, fixture, loadBlocklist, memoryDb } from "./builder/support.ts";

const bl = await loadBlocklist();
const NOW = new Date("2026-12-04T00:30:00Z");
const quiet = async () => {};

async function newKey(): Promise<string> {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as unknown as { privateKey: CryptoKey; publicKey: CryptoKey };
  const seed = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey)).slice(-32);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  return base58encode(Uint8Array.from([...seed, ...pub]));
}

function memStore(): Store & { objects: Map<string, string> } {
  const objects = new Map<string, string>();
  return {
    objects,
    async get(k) {
      const v = objects.get(k);
      return v === undefined ? null : { text: async () => v };
    },
    async put(k, v, o) {
      if (o.onlyIf?.get("If-None-Match") === "*" && objects.has(k)) return null;
      objects.set(k, v);
      return {};
    },
  };
}

/** A Solana RPC that confirms whatever it is sent, and remembers each memo. */
function fakeChain() {
  const sent: { signature: string; memo: string; payer: string }[] = [];
  const call: Rpc = async (method, params) => {
    if (method === "getSignaturesForAddress") return sent.map((s) => ({ signature: s.signature, memo: `[${s.memo.length}] ${s.memo}`, err: null }));
    if (method === "getTransaction") {
      const s = sent.find((x) => x.signature === params[0]);
      return s ? { meta: { err: null }, transaction: { message: { accountKeys: [s.payer] } } } : null;
    }
    if (method === "getLatestBlockhash") return { value: { blockhash: base58encode(new Uint8Array(32).fill(7)) } };
    if (method === "sendTransaction") {
      // wire: 1 + 64 signature bytes, then the message: 3 header bytes, 1 + 2 * 32 account
      // keys, a 32-byte blockhash, 1 instruction count, program index, 0 accounts, data length.
      const wire = Uint8Array.from(atob(params[0] as string), (c) => c.charCodeAt(0));
      let at = 65 + 3 + 1 + 64 + 32 + 1 + 1 + 1;
      let len = 0;
      for (let shift = 0; ; shift += 7) {
        const b = wire[at++];
        len |= (b & 0x7f) << shift;
        if (!(b & 0x80)) break;
      }
      const text = new TextDecoder().decode(wire.slice(at, at + len));
      sent.push({ signature: base58encode(wire.slice(1, 65)), memo: text, payer: base58encode(wire.slice(69, 101)) });
      return sent.at(-1)!.signature;
    }
    if (method === "getSignatureStatuses") return { value: [{ err: null, confirmationStatus: "confirmed" }] };
    throw new Error(method);
  };
  return { call, sent };
}

/** GeckoTerminal's trending Solana pools as it answers them, prices and all: the day's first GLOVA
 * token, a blocked name, GLOVA's second pool, a token flagged NSFW, and an older token. */
const GLOVA = fixture().tokens.find((t) => t.name === "GLOVA")!.mint as string;
const QUOKKA = "Quokka1111111111111111111111111111111111111";
const pool = (address: string, mint: string) => ({
  id: `solana_${address}`, type: "pool",
  attributes: { address, base_token_price_usd: "1.23", reserve_in_usd: "90000", volume_usd: { h24: "5000" } },
  relationships: { base_token: { data: { id: `solana_${mint}`, type: "token" } } },
});
const token = (mint: string, name: string, symbol: string) => ({ id: `solana_${mint}`, type: "token", attributes: { address: mint, name, symbol } });
const TRENDING = {
  data: [pool("Pool1", GLOVA), pool("Pool2", "ShitMint1"), pool("Pool3", GLOVA), pool("Pool4", "InuMint1"), pool("Pool5", QUOKKA)],
  included: [token(GLOVA, "GLOVA", "GLV"), token("ShitMint1", "Shitcoin", "SHIT"), token("InuMint1", "Moon Kitty", "MK"), token(QUOKKA, "Quokka Zeta", "QZETA")],
};

/** CoinGecko token info that flags every name containing "Inu". */
function fakeCoinGecko() {
  const names = new Map(fixture().tokens.map((t) => [t.mint as string, t.name as string]));
  let calls = 0;
  const f = (async (url: string) => {
    calls++;
    if (String(url).includes("/solana/trending_pools")) return new Response(JSON.stringify(TRENDING));
    if (String(url).includes("/api/v3/search?")) return new Response(JSON.stringify({ coins: [] })); // no listed coins
    const pools = /pools\/multi\/([^?]+)/.exec(String(url))?.[1].split(",");
    // Pool lookups: the first pool asked for holds $5,000, the last is unknown, the rest hold $10.
    if (pools) {
      return new Response(JSON.stringify({
        data: pools.slice(0, -1).map((address, i) => ({ attributes: { address, reserve_in_usd: i === 0 ? "5000.5" : "10" } })),
      }));
    }
    const mint = /tokens\/([^/]+)\/info/.exec(String(url))![1];
    return new Response(JSON.stringify({ data: { attributes: { is_nsfw: /inu/i.test(names.get(mint) ?? mint) } } }));
  }) as typeof fetch;
  return { fetch: f, calls: () => calls };
}

async function deps(over: Partial<Deps> = {}) {
  const d = await memoryDb();
  const cg = fakeCoinGecko();
  const chain = fakeChain();
  const store = memStore();
  const base: Deps = {
    db: d, store, blocklist: bl, cg: api("k"), from: DAY, now: () => NOW, log: () => {},
    ask: async () => ({ model: "test-model", picks: [] }),
    solana: { rpc: chain.call, signer: await signer(await newKey()), sleep: quiet },
    dryRun: false, fetchOptions: { fetch: cg.fetch, sleep: quiet },
  };
  return { d, cg, chain, store, deps: { ...base, ...over } };
}

describe("publish job", () => {
  it("checks is_nsfw for what could be shown, publishes the validated edition under its hash, and anchors it once", async () => {
    const { d, cg, chain, store, deps: dp } = await deps();
    expect(await runOnce(dp)).toBe("published No. 2 (2026-12-03)");
    expect(cg.calls()).toBeGreaterThan(0);

    const row = await d.prepare("SELECT * FROM editions").first<Record<string, string>>();
    const body = store.objects.get("editions/2026-12-04.json")!;
    expect(row!.sha256).toBe(await sha256Hex(body));
    const e = JSON.parse(body);
    expect(e.filtered.nsfw).toBeGreaterThan(0);
    expect(e.stories.flatMap((s: any) => s.tokens.map((t: any) => t.name)).some((n: string) => /inu/i.test(n))).toBe(false);
    expect(await validate(d, e, bl, 9, true)).toEqual([]);

    // Ranked as GeckoTerminal ranks them, each token once, less the blocked and the flagged one;
    // GLOVA was itself launched that day, and its six launches are a front-page story.
    const glova = e.stories.find((s: any) => s.theme === "GLOVA");
    expect(e.trending.tokens).toEqual([
      { rank: 1, mint: GLOVA, name: "GLOVA", symbol: "GLV", same_day: true, launched: 6, story: glova.rank },
      { rank: 4, mint: QUOKKA, name: "Quokka Zeta", symbol: "QZETA", same_day: false, launched: 0, story: null },
    ]);
    expect(e.searched).toBeUndefined();
    expect(JSON.stringify(await d.prepare("SELECT * FROM solana_trending").all())).not.toMatch(/price|90000|5000/);

    expect(chain.sent).toHaveLength(1);
    expect(chain.sent[0].memo).toBe(`The Long Tail Times No. 2, 2026-12-04, sha256:${row!.sha256}`);
    expect(row!.signature).toBe(chain.sent[0].signature);

    expect(await runOnce(dp)).toBe("up to date");
    expect(chain.sent).toHaveLength(1);
    d.close();
  });

  it("takes the trending list in the hour after the day, holds the edition while it fails, and validates the box", async () => {
    const down = (async (url: string, init?: RequestInit) =>
      String(url).includes("/trending_pools") ? new Response("busy", { status: 503 }) : fakeCoinGecko().fetch(url, init)) as typeof fetch;
    const { d, store, deps: dp } = await deps();
    dp.fetchOptions = { fetch: down, sleep: quiet };
    expect(await runOnce(dp)).toBe("2026-12-03: trending pools failed; next run tries again");
    expect(store.objects.size).toBe(0);
    dp.now = () => new Date("2026-12-04T01:00:01Z"); // the hour has passed: publish without the box
    expect(await runOnce(dp)).toBe("published No. 2 (2026-12-03)");
    expect(JSON.parse(store.objects.get("editions/2026-12-04.json")!).trending).toBeNull();
    d.close();

    const { d: d2, deps: dp2 } = await deps({ solana: null });
    await runOnce(dp2);
    const [e] = await build(d2, DAY, bl, 9, NOW);
    expect(await validate(d2, e, bl)).toEqual([]);
    const miscounted = structuredClone(e);
    miscounted.trending!.tokens[0].launched = 7;
    miscounted.trending!.tokens[1].same_day = true;
    const problems = await validate(d2, miscounted, bl);
    expect(problems).toContain("trending: 'GLOVA' launched 7 != SQL count 6");
    expect(problems).toContain("trending: 'Quokka Zeta' same_day True != SQL");
    const blocked = structuredClone(e);
    blocked.trending!.tokens.splice(1, 0, { rank: 3, mint: "InuMint1", name: "Moon Kitty", symbol: "MK", same_day: false, launched: 0, story: null });
    expect(await validate(d2, blocked, bl)).toContain("trending: tokens are not the saved list less the flagged and blocked ones");
    const dropped = structuredClone(e);
    dropped.trending = null;
    expect(await validate(d2, dropped, bl)).toContain("trending: left out, though a trending list is saved for this day");
    await expect(d2.prepare("UPDATE solana_trending SET name = 'x'").run()).rejects.toThrow(/fixed/);
    // The flagged token's name was checked with the day's names, and it is not shown.
    expect(await d2.prepare("SELECT is_nsfw FROM nsfw_checks WHERE mint = 'InuMint1'").first()).toEqual({ is_nsfw: 1 });
    // A token named like a story left off the front page as sensitive is not shown either.
    const glovaKey = (await build(d2, DAY, bl, 9, NOW))[1].stories.find((s) => s.theme === "GLOVA")!.root_key;
    await d2.prepare("INSERT INTO story_checks VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(DAY, glovaKey, "glova", "GLOVA", null, null, null, null, 1, "test", "2026-12-04T00:16:00Z").run();
    const [without] = await build(d2, DAY, bl, 9, NOW);
    expect(without.trending!.tokens.map((t) => t.name)).toEqual(["Quokka Zeta"]);
    expect(await validate(d2, without, bl)).toEqual([]);
    expect(await validate(d2, e, bl)).toContain("trending: tokens are not the saved list less the flagged and blocked ones");
    d2.close();

    // Publishing behind: the list for the day that just ended is still taken in its hour.
    const { d: d3, deps: dp3 } = await deps({ solana: null, now: () => new Date("2026-12-05T00:20:00Z") });
    await runOnce(dp3);
    const days = await d3.prepare("SELECT DISTINCT covers, taken_at FROM solana_trending").all();
    expect(days.results).toEqual([{ covers: "2026-12-04", taken_at: "2026-12-05T00:20:00Z" }]);
    d3.close();
  });

  it("puts the image strips in the edition, and waits for a failing image check", async () => {
    const objects = new Map<string, Uint8Array>();
    const images = {
      store: { put: async (k: string, v: Uint8Array) => void objects.set(k, v) },
      see: async (ims: unknown[]) => ({ model: "test-model", ok: ims.map(() => true) }),
      thumb: async (b: Uint8Array) => b,
      fetch: (async (url: string) => new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, ...new TextEncoder().encode(url)]))) as typeof fetch,
    };
    const failing = await deps({ images: { ...images, see: async () => { throw new Error("overloaded"); } } });
    expect(await runOnce(failing.deps)).toBe("2026-12-03: image check failed (overloaded); next run tries again");
    failing.d.close();

    const { d, store, deps: dp } = await deps({ images });
    expect(await runOnce(dp)).toBe("published No. 2 (2026-12-03)");
    const e = JSON.parse(store.objects.get("editions/2026-12-04.json")!);
    expect(e.stories.every((s: any) => s.images.length === Math.min(8, s.tokens.length))).toBe(true);
    expect(objects.has(`images/${e.stories[0].images[0].sha256}.png`)).toBe(true);
    expect(await validate(d, e, bl, 9, true)).toEqual([]);
    d.close();
  });

  it("saves the day's word counts with its edition, and counts the words of a day published before them", async () => {
    const { d, deps: dp } = await deps();
    expect(await runOnce(dp)).toBe("published No. 2 (2026-12-03)");
    const saved = async (covers: string) => (await d.prepare("SELECT COUNT(*) AS n FROM word_counts WHERE covers = ?").bind(covers).first<{ n: number }>())!.n;
    const glova = async () => (await d.prepare("SELECT count FROM word_counts WHERE covers = ? AND word = 'glova'").bind("2026-12-03").first<{ count: number }>())?.count;
    expect(await saved("2026-12-03")).toBeGreaterThan(0);
    const first = (await glova())!;
    expect(first).toBeGreaterThanOrEqual(6);
    d.close();

    // A day published before the table: the next run counts it, with the is_nsfw checks of its
    // publishing. A GLOVA token flagged later still counts.
    const later = await deps();
    await later.d.prepare("INSERT INTO editions (covers, edition_date, edition_number, lead, sha256, signature, published_at) VALUES (?,?,?,NULL,?,?,?)")
      .bind("2026-12-03", "2026-12-04", 2, "0".repeat(64), "sig", "2026-12-04T00:20:00Z").run();
    const g = (await later.d.prepare("SELECT mint, name, symbol FROM tokens WHERE name LIKE '%glova%' COLLATE NOCASE LIMIT 1").first<{ mint: string; name: string; symbol: string | null }>())!;
    await later.d.prepare("INSERT INTO nsfw_checks VALUES (?,?,?,1,'2026-12-06T00:00:00Z')").bind(g.name, g.symbol ?? "", g.mint).run();
    const lines: string[] = [];
    await runOnce({ ...later.deps, log: (l) => lines.push(l) });
    expect(lines.some((l) => /^2026-12-03: saved the counts of \d+ words$/.test(l)), lines.join("\n")).toBe(true);
    expect((await later.d.prepare("SELECT count FROM word_counts WHERE covers = '2026-12-03' AND word = 'glova'").first<{ count: number }>())!.count)
      .toBe(first);
    later.d.close();
  });

  it("follows up every story of the edition before with a fresh look at its pools", async () => {
    const { d, store, deps: dp } = await deps();
    expect(await runOnce(dp)).toBe("published No. 2 (2026-12-03)");
    const before = JSON.parse(store.objects.get("editions/2026-12-04.json")!);
    const all = [...before.stories, ...(before.regulars ?? [])];
    for (let i = 0; i < 5; i++) {
      await d.prepare("INSERT INTO tokens (mint, name, symbol, first_pool_address, first_pool_created_at, first_dex) VALUES (?, 'Zebra', 'ZEB', ?, ?, 'pump-fun')")
        .bind(`z${i}`, `zp${i}`, `2026-12-04T10:0${i}:00Z`).run();
    }
    await d.prepare("INSERT INTO polls (started_at, kind) VALUES ('2026-12-05T00:15:00Z', 'poll')").run();
    dp.now = () => new Date("2026-12-05T00:30:00Z");
    expect(await runOnce(dp)).toBe("published No. 3 (2026-12-04)");

    const e = JSON.parse(store.objects.get("editions/2026-12-05.json")!);
    const f = e.followup;
    expect(f).toMatchObject({ covers: "2026-12-03", edition_number: 2, threshold_usd: 5000, checked_at: "2026-12-05T00:30:00Z" });
    expect(all.length).toBeGreaterThan(1);
    expect(f.stories.map((s: any) => [s.rank, s.theme, s.headline, s.tokens])).toEqual(all.map((s) => [s.rank, s.theme, s.headline, s.count]));
    const pools = (await d.prepare("SELECT COUNT(*) n FROM followup_pools").first<{ n: number }>())!.n;
    expect(f.pools_checked).toBe(pools);
    // The fake answers each call of up to 50 pools with its first over $5,000 and its last unknown.
    expect((await d.prepare("SELECT COUNT(*) n FROM followup_pools WHERE reserve_in_usd IS NULL").first())?.n).toBe(Math.ceil(pools / 50));
    const over = (await d.prepare("SELECT COUNT(DISTINCT mint) n FROM followup_pools WHERE reserve_in_usd > 5000").first<{ n: number }>())!.n;
    const held = f.stories.flatMap((s: any) => s.held);
    expect(over).toBeGreaterThan(0);
    expect(held).toHaveLength(over);
    for (const s of f.stories) {
      expect(s.tokens_with_pool_over).toBe(s.held.length);
      const order = [...all.find((x) => x.rank === s.rank).tokens].sort((a: any, b: any) => (a.launched_at < b.launched_at ? -1 : a.launched_at > b.launched_at ? 1 : 0));
      for (const h of s.held) expect(order[h.position - 1].mint).toBe(h.mint);
    }
    expect(e.compared).toEqual(["2026-12-03"]);
    expect(await validate(d, e, bl, 9, true)).toEqual([]);

    const bad = structuredClone(e);
    const s = bad.followup.stories.find((x: any) => x.held.length);
    s.tokens_with_pool_over += 1;
    expect((await validate(d, bad, bl, 9, true)).some((p) => p.includes(`followup story ${s.rank}: tokens_with_pool_over`))).toBe(true);
    const moved = structuredClone(e);
    moved.followup.stories.find((x: any) => x.held.length).held[0].position += 1;
    expect((await validate(d, moved, bl, 9, true)).some((p) => p.includes("held tokens differ"))).toBe(true);
    const dropped = structuredClone(e);
    dropped.followup.stories.pop();
    expect((await validate(d, dropped, bl, 9, true)).some((p) => p.includes("stories, but"))).toBe(true);

    // The collector finds an older pool for a held token: the follow-up keeps the published time.
    const h = held[0];
    await d.prepare("UPDATE tokens SET first_pool_created_at = '2026-12-03T00:00:00Z' WHERE mint = ?").bind(h.mint).run();
    expect(await validate(d, e, bl, 9, true)).toEqual([]);
    expect((await build(d, "2026-12-04", bl, 9, new Date(e.generated_at)))[0].followup).toEqual(f);

    // A story found sensitive on the day of the follow-up is given by its number alone.
    const target = f.stories.find((x: any) => x.held.length);
    const { story_id } = (await d.prepare("SELECT story_id FROM followup_stories WHERE covers = '2026-12-04' AND rank = ?").bind(target.rank).first<{ story_id: string }>())!;
    await d.prepare("INSERT INTO story_checks (covers, story_key, story_id, theme, sensitive, checked_by, checked_at) VALUES ('2026-12-04', ?, ?, ?, 1, 'test', '2026-12-05T00:20:00Z')")
      .bind(story_id, story_id, target.theme).run();
    const [rebuilt] = await build(d, "2026-12-04", bl, 9, new Date(e.generated_at));
    const out = rebuilt.followup!.stories.find((x) => x.rank === target.rank)!;
    expect([out.theme, out.headline, out.tokens_with_pool_over]).toEqual([null, null, target.tokens_with_pool_over]);
    expect(out.held.every((x) => x.name === null && x.symbol === null)).toBe(true);
    expect(await validate(d, rebuilt, bl, 9, true)).toEqual([]);
    const named = structuredClone(rebuilt);
    named.followup!.stories.find((x) => x.rank === target.rank)!.theme = target.theme;
    expect((await validate(d, named, bl, 9, true)).some((p) => p.includes(`followup story ${target.rank}: rank, theme`))).toBe(true);
    d.close();
  });

  it("starts no follow-up lookup or retry past its deadline, and finishes on a later run", async () => {
    const { d, store, deps: dp } = await deps();
    expect(await runOnce(dp)).toBe("published No. 2 (2026-12-03)");
    const late = await followup.check(d, store, dp.cg, "2026-12-04", { ...dp.fetchOptions, until: Date.now() - 1 });
    expect(late!.saved).toBe(0);
    expect(late!.left).toBeGreaterThan(0);
    expect((await d.prepare("SELECT completed_at FROM followups").first())?.completed_at).toBeNull();
    expect(await followup.check(d, store, dp.cg, "2026-12-04", dp.fetchOptions)).toEqual({ left: 0, saved: late!.left });
    d.close();
  });

  it("writes nothing on a dry run", async () => {
    const { d, chain, store, deps: dp } = await deps({ dryRun: true });
    expect(await runOnce(dp)).toMatch(/^dry run: No. 2 \(2026-12-03\) passed the validator/);
    expect(store.objects.size).toBe(0);
    expect((await d.prepare("SELECT COUNT(*) n FROM editions").first())?.n).toBe(0);
    expect(chain.sent).toHaveLength(0);
    d.close();
  });

  it("replaces a body R2 holds without a row when it no longer validates, instead of stopping for good", async () => {
    const { d, store, deps: dp } = await deps();
    store.objects.set("editions/2026-12-04.json", "{\"edition_date\": \"2026-12-04\", \"stale\": true}\n");
    const lines: string[] = [];
    expect(await runOnce({ ...dp, log: (l) => lines.push(l) })).toBe("published No. 2 (2026-12-03)");
    expect(lines.some((l) => l.includes("fails the validator") && l.includes("replacing it"))).toBe(true);
    const body = store.objects.get("editions/2026-12-04.json")!;
    expect(await validate(d, JSON.parse(body), bl, 9, true)).toEqual([]);
    expect((await d.prepare("SELECT sha256 FROM editions").first())?.sha256).toBe(await sha256Hex(body));
    d.close();
  });

  it("sends an unconfirmed anchor memo once a run, not again after publishing", async () => {
    const { d, chain, store, deps: dp } = await deps();
    const earlier = JSON.stringify({ edition_date: "2026-12-03", covers: "2026-12-02", stories: [], regulars: [] });
    store.objects.set("editions/2026-12-03.json", earlier);
    await d.prepare("INSERT INTO editions (covers, edition_date, edition_number, lead, sha256, signature, published_at) VALUES (?,?,?,?,?,NULL,?)")
      .bind("2026-12-02", "2026-12-03", 1, null, await sha256Hex(earlier), "2026-12-03T00:10:00Z").run();
    // Nothing confirms: the memos sent are not yet listed for the wallet either.
    const pending: Rpc = async (method, params) =>
      method === "getSignatureStatuses" ? { value: [null] } : method === "getSignaturesForAddress" ? [] : chain.call(method, params);
    expect(await runOnce({ ...dp, solana: { ...dp.solana!, rpc: pending } })).toBe("published No. 2 (2026-12-03)");
    expect(chain.sent.map((s) => s.memo.slice(0, 26))).toEqual(["The Long Tail Times No. 1,", "The Long Tail Times No. 2,"]);
    d.close();
  });

  it("checks is_nsfw for the most-copied name's tokens, and saves an answer without the flag as no info", async () => {
    const d = await memoryDb();
    // With no front-page stories kept, what is left to check is the numbers box's name alone.
    const todo = await unchecked(d, DAY, bl, 0);
    const [e] = await build(d, DAY, bl, 9, NOW);
    const k = key(normalise(e.numbers.most_copied.name));
    expect(todo.length).toBeGreaterThan(0);
    expect(todo.every((t) => key(normalise(t.name)) === k)).toBe(true);
    const bare = (async () => Response.json({ data: { attributes: {} } })) as unknown as typeof fetch;
    expect(await check(d, api("k"), todo.slice(0, 1), { fetch: bare, sleep: quiet })).toEqual([1, 0]);
    expect(await d.prepare("SELECT is_nsfw FROM nsfw_checks").first()).toEqual({ is_nsfw: null });
    d.close();
  });

  it("the validator refuses an edition whose shown names were not checked for is_nsfw", async () => {
    const d = await memoryDb();
    const [e] = await build(d, DAY, bl, 9, NOW);
    expect((await validate(d, e, bl, 9, true)).some((p) => p.includes("was not checked for is_nsfw"))).toBe(true);
    expect(await validate(d, e, bl, 9, false)).toEqual([]);
    d.close();
  });
});

describe("Solana memo", () => {
  it("round-trips base58, leading zeros included", () => {
    const b = Uint8Array.from([0, 0, 1, 2, 255]);
    expect(base58decode(base58encode(b))).toEqual(b);
    expect(base58encode(new Uint8Array(32)).length).toBe(32); // 32 zero bytes are 32 ones
  });

  it("signs a one-instruction memo transaction the wallet's key verifies", async () => {
    const s = await signer(await newKey());
    const { wire, signature } = await memoTransaction(s, base58encode(new Uint8Array(32).fill(7)), "hello");
    expect(wire[0]).toBe(1);
    const message = wire.slice(65);
    expect([...message.slice(0, 4)]).toEqual([1, 0, 1, 2]);
    expect(new TextDecoder().decode(message.slice(-5))).toBe("hello");
    const pub = await crypto.subtle.importKey("raw", new Uint8Array(s.publicKey), { name: "Ed25519" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "Ed25519" }, pub, new Uint8Array(base58decode(signature)), new Uint8Array(message))).toBe(true);
  });

  it("uses the wallet's earlier memo instead of sending it again, but not a copy someone else paid for", async () => {
    const s = await signer(await newKey());
    let sends = 0;
    const call: Rpc = async (method, params) => {
      if (method === "getSignaturesForAddress") {
        return [{ signature: "planted", memo: "[9] memo text", err: null }, { signature: "earlier", memo: "[9] memo text", err: null }];
      }
      if (method === "getTransaction") {
        return { meta: { err: null }, transaction: { message: { accountKeys: [params[0] === "earlier" ? s.address : "someone else", s.address] } } };
      }
      if (method === "sendTransaction") sends++;
      throw new Error(method);
    };
    expect(await anchor(call, s, "memo text")).toBe("earlier");
    expect(sends).toBe(0);
    const planted: Rpc = async (method, params) => (method === "getTransaction" ? { meta: { err: null }, transaction: { message: { accountKeys: ["someone else"] } } } : call(method, params));
    expect(await findMemo(planted, s.address, "memo text")).toBeNull();
  });
});
