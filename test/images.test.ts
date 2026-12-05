import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Blocklist } from "../src/builder/blocklist.ts";
import { IMAGES_SHOWN, build, storyImages } from "../src/builder/edition.ts";
import { validate } from "../src/builder/validate.ts";
import type { ImageCheck } from "../src/builder/db.ts";
import { imageKey, look, sniff, unlooked, type See } from "../src/publisher/images.ts";
import { DAY, type TestDb, loadBlocklist, memoryDb } from "./builder/support.ts";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const GIF = new TextEncoder().encode("GIF89a....");
/** A thumbnail that keeps the image's bytes, so different images hash differently. */
const THUMB = async (b: Uint8Array) => b;

/** Serves each URL as `bodies` says: bytes, an HTTP status, or a thrown network error; by
 * default a PNG of its own. */
function server(bodies: Record<string, Uint8Array | number | Error>): typeof fetch {
  return (async (url: string) => {
    const b = bodies[url] ?? Uint8Array.from([...PNG, ...new TextEncoder().encode(url)]);
    if (b instanceof Error) throw b;
    if (typeof b === "number") return new Response("no", { status: b });
    return new Response(b, { status: 200 });
  }) as typeof fetch;
}

function bucket() {
  const objects = new Map<string, Uint8Array>();
  return { objects, put: async (k: string, v: Uint8Array) => void objects.set(k, v) };
}

const passAll: See = async (images) => ({ model: "test-model", ok: images.map(() => true) });

describe("storyImages", () => {
  const ok = (sha: string): ImageCheck => ({ ok: 1, sha256: sha });
  it("takes passed images in launch order, skips refused ones and stops at one not looked at yet", () => {
    const checks = new Map<string, ImageCheck>([["a", ok("1")], ["b", { ok: 0, sha256: null }], ["c", { ok: null, sha256: null }], ["d", ok("4")], ["f", ok("6")]]);
    expect(storyImages(["a", "b", "c", "d", "e", "f"], checks)).toEqual([{ mint: "a", sha256: "1" }, { mint: "d", sha256: "4" }]);
  });
  it("shows a copy of an image once", () => {
    const checks = new Map<string, ImageCheck>([["a", ok("1")], ["b", ok("1")], ["c", ok("2")]]);
    expect(storyImages(["a", "b", "c"], checks)).toEqual([{ mint: "a", sha256: "1" }, { mint: "c", sha256: "2" }]);
  });
  it("shows at most IMAGES_SHOWN", () => {
    const mints = Array.from({ length: 20 }, (_, i) => `m${i}`);
    expect(storyImages(mints, new Map(mints.map((m) => [m, ok(m)])))).toHaveLength(IMAGES_SHOWN);
  });
});

describe("sniff", () => {
  it("knows images by their first bytes, not by what the server says", () => {
    expect(sniff(PNG)).toBe("image/png");
    expect(sniff(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniff(GIF)).toBe("image/gif");
    expect(sniff(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniff(new TextEncoder().encode("<svg xmlns="))).toBeNull();
  });
});

describe("image strips", () => {
  let conn: TestDb;
  let bl: Blocklist;
  beforeEach(async () => {
    conn = await memoryDb();
    bl = await loadBlocklist();
  });
  afterEach(() => conn.close());

  it("looks at each story's first images, stores the passed ones by hash and builds a strip the validator accepts", async () => {
    const groups = await unlooked(conn, DAY, bl, 9);
    expect(groups.length).toBeGreaterThan(0);
    const [g] = groups;
    const see: See = async (images) => ({ model: "test-model", ok: images.map((_, i) => i !== 1) });
    const thumb = async (b: Uint8Array, type: string) => (type === "image/gif" ? null : b);
    const store = bucket();
    const [looked, passed] = await look(conn, store, see, thumb, g, {
      fetch: server({ [g[0].url]: 404, [g[2].url]: GIF, [g[3].url]: new TextEncoder().encode("<html>") }),
    });
    expect(looked).toBe(g.length);
    // 404, GIF and HTML are not shown; of the rest Claude refuses the second it sees.
    expect(passed).toBe(g.length - 4);
    const rows = await conn.prepare("SELECT mint, ok, sha256 FROM image_checks").all<{ mint: string; ok: number | null; sha256: string | null }>();
    const by = new Map(rows.results.map((r) => [r.mint, r]));
    expect([0, 2, 3].map((i) => by.get(g[i].mint)!.ok)).toEqual([null, null, null]);
    // Claude sees g[1], g[4], g[5], ... and refuses g[4].
    expect(by.get(g[1].mint)!.ok).toBe(1);
    expect(by.get(g[4].mint)!.ok).toBe(0);
    const sha = by.get(g[1].mint)!.sha256!;
    expect(store.objects.get(imageKey(sha))).toEqual(Uint8Array.from([...PNG, ...new TextEncoder().encode(g[1].url)]));

    const [edition] = await build(conn, DAY, bl, 9);
    const story = edition.stories.find((s) => s.tokens.some((t) => t.mint === g[0].mint))!;
    // The strip stops where the looking stopped, so it holds the passed images among the group.
    expect(story.images.map((i) => i.mint)).toEqual(g.filter((t) => by.get(t.mint)?.ok === 1).map((t) => t.mint));
    expect(story.images[0].sha256).toBe(sha);
    expect(await validate(conn, edition, bl, 9)).toEqual([]);

    const tampered = async (mutate: (s: any) => void) => {
      const e = structuredClone(edition) as any;
      mutate(e.stories.find((s: any) => s.rank === story.rank));
      return (await validate(conn, e, bl, 9)).join("\n");
    };
    expect(await tampered((s) => { s.images[0].sha256 = "0".repeat(64); })).toMatch(/is not the image that passed/);
    expect(await tampered((s) => { s.images.push({ mint: g[4].mint, sha256: sha }); })).toMatch(/did not pass the image check/);
    if (story.images.length > 1) expect(await tampered((s) => s.images.reverse())).toMatch(/not in launch order/);
  });

  it("fetches only from CoinGecko's image hosts, follows no redirect and stops reading an oversized body", async () => {
    const [g] = await unlooked(conn, DAY, bl, 9);
    const asked: [string, RequestInit | undefined][] = [];
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({ pull: (c) => { pulled++; c.enqueue(new Uint8Array(500_000)); } });
    const fetchFn = (async (url: string, init?: RequestInit) => {
      asked.push([url, init]);
      if (url === g[1].url) return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/a.png" } });
      if (url === g[2].url) return new Response(endless);
      return new Response(PNG);
    }) as typeof fetch;
    const elsewhere = { mint: g[0].mint, url: "https://elsewhere.example/a.png" };
    const [looked, passed] = await look(conn, bucket(), passAll, THUMB, [elsewhere, g[1], g[2], g[3]], { fetch: fetchFn });
    expect([looked, passed]).toEqual([4, 1]);
    expect(asked.map(([url]) => url)).toEqual([g[1].url, g[2].url, g[3].url]);
    expect(asked.every(([, init]) => init?.redirect === "manual")).toBe(true);
    expect(pulled).toBeLessThan(10); // 2 MB and no further
  });

  it("saves nothing when an image cannot be fetched for now, so the next run asks again", async () => {
    const [g] = await unlooked(conn, DAY, bl, 9);
    await expect(look(conn, bucket(), passAll, THUMB, g, { fetch: server({ [g[1].url]: 503 }) })).rejects.toThrow(/503/);
    await expect(look(conn, bucket(), passAll, THUMB, g, { fetch: server({ [g[1].url]: new TypeError("network") }) })).rejects.toThrow();
    expect((await conn.prepare("SELECT COUNT(*) AS n FROM image_checks").first<{ n: number }>())!.n).toBe(0);
  });

  it("stops looking once every strip is full or out of candidates", async () => {
    for (let i = 0; i < 20; i++) {
      const groups = await unlooked(conn, DAY, bl, 9);
      if (!groups.length) break;
      for (const g of groups) await look(conn, bucket(), passAll, THUMB, g, { fetch: server({}) });
    }
    expect(await unlooked(conn, DAY, bl, 9)).toEqual([]);
    const [edition] = await build(conn, DAY, bl, 9);
    for (const s of edition.stories) expect(s.images.length).toBe(Math.min(IMAGES_SHOWN, s.tokens.length));
    expect(await validate(conn, edition, bl, 9)).toEqual([]);
  });
});
