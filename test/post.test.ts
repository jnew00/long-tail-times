import { describe, expect, it } from "vitest";
import { MAX_ATTEMPTS, TOKEN_KEY, postPending, postText, weighted } from "../src/publisher/post.ts";
import { sha256Hex } from "../src/site/data.ts";
import { loadBlocklist, memoryDb } from "./builder/support.ts";

const bl = await loadBlocklist();

const body = (stories: { theme: string; headline: string }[]) => JSON.stringify({
  edition_number: 7, edition_date: "2026-12-09", covers: "2026-12-08", numbers: { tokens_seen: 45000 }, stories,
});

async function setup(stories = [{ theme: "HENRY", headline: "379 tokens named for HENRY launched, half within 1 hour 11 minutes." }]) {
  const d = await memoryDb();
  await d.prepare("INSERT INTO editions (covers, edition_date, edition_number, lead, sha256, signature, published_at) VALUES (?,?,?,?,?,?,?)")
    .bind("2026-12-08", "2026-12-09", 7, stories[0].headline, await sha256Hex(body(stories)), "sig7", "2026-12-09T00:20:00Z").run();
  const objects = new Map([["editions/2026-12-09.json", body(stories)]]);
  const store = { get: async (k: string) => (objects.has(k) ? { text: async () => objects.get(k)! } : null) };
  const kv = new Map([[TOKEN_KEY, "r1"]]);
  const tokens = { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => void kv.set(k, v) };
  const calls: { url: string; init?: RequestInit }[] = [];
  let failPost = false;
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/card.png")) return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } });
    if (String(url).endsWith("/2/oauth2/token")) {
      const sent = new URLSearchParams(String(init!.body)).get("refresh_token")!;
      return Response.json({ access_token: `a-${sent}`, refresh_token: `${sent}+` });
    }
    if (String(url).endsWith("/2/media/upload")) return Response.json({ data: { id: "m1" } });
    if (String(url).endsWith("/2/tweets")) return failPost ? new Response("busy", { status: 503 }) : Response.json({ data: { id: "p1" } });
    return new Response("?", { status: 404 });
  }) as typeof globalThis.fetch;
  const x = { clientId: "cid", clientSecret: "cs", tokens, fetch };
  return { d, store, kv, calls, x, fail: (v: boolean) => { failPost = v; } };
}

describe("posting to X", () => {
  it("posts an anchored edition once, with its card and link, and saves the refresh token X hands back", async () => {
    const { d, store, kv, calls, x } = await setup();
    const lines: string[] = [];
    await postPending(d, store, bl, x, new Date("2026-12-09T00:40:00Z"), (l) => lines.push(l));
    expect(lines).toEqual(["x: No. 7 posted as p1"]);
    expect(kv.get(TOKEN_KEY)).toBe("r1+");
    const tweet = calls.find((c) => c.url.endsWith("/2/tweets"))!;
    expect((tweet.init!.headers as Record<string, string>).Authorization).toBe("Bearer a-r1");
    expect(JSON.parse(String(tweet.init!.body))).toEqual({
      text: "379 tokens named for HENRY launched, half within 1 hour 11 minutes.\n\nThe Long Tail Times, No. 7: Solana launches of " +
        "8 December 2026. Data by Coingecko API.\n\nhttps://longtailtimes.inceptyon.io/edition/2026-12-09",
      media: { media_ids: ["m1"] },
    });
    const upload = calls.find((c) => c.url.endsWith("/2/media/upload"))!.init!.body as FormData;
    expect(upload.get("media_category")).toBe("tweet_image");
    // A second run posts nothing.
    await postPending(d, store, bl, x, new Date("2026-12-09T00:50:00Z"), (l) => lines.push(l));
    expect(calls.filter((c) => c.url.endsWith("/2/tweets"))).toHaveLength(1);
    expect(await d.prepare("SELECT post_id, attempts FROM posts").first()).toEqual({ post_id: "p1", attempts: 1 });
  });

  it("tries a failed post again on the next run, up to its limit, and never an old edition", async () => {
    const { d, store, calls, x, fail } = await setup();
    fail(true);
    const lines: string[] = [];
    for (let i = 0; i < MAX_ATTEMPTS + 1; i++) await postPending(d, store, bl, x, new Date(`2026-12-09T0${i + 1}:00:00Z`), (l) => lines.push(l));
    expect(calls.filter((c) => c.url.endsWith("/2/tweets"))).toHaveLength(MAX_ATTEMPTS);
    expect(lines[0]).toMatch(/^x: No\. 7 not posted: X \/2\/tweets: HTTP 503/);
    const fresh = await setup();
    await postPending(fresh.d, fresh.store, bl, fresh.x, new Date("2026-12-09T13:00:00Z"), () => {});
    expect(fresh.calls).toHaveLength(0);
  });

  it("spends no attempt before the paper has signed in", async () => {
    const { d, store, kv, calls, x } = await setup();
    kv.delete(TOKEN_KEY);
    const lines: string[] = [];
    await postPending(d, store, bl, x, new Date("2026-12-09T00:40:00Z"), (l) => lines.push(l));
    expect(lines).toEqual(["x: not signed in (run tools/x_auth.ts); nothing posted"]);
    expect(calls).toHaveLength(0);
    expect((await d.prepare("SELECT COUNT(*) n FROM posts").first())?.n).toBe(0);
  });

  it("leads with the first headline whose theme has no death word", () => {
    const text = postText(JSON.parse(body([
      { theme: "RIP Bob", headline: "12 tokens named for RIP Bob launched, half within 3 minutes." },
      { theme: "Rocket", headline: "9 tokens named for Rocket launched, half within 4 minutes." },
    ])), bl);
    expect(text.startsWith("9 tokens named for Rocket")).toBe(true);
    expect(text).not.toContain("RIP");
    // Too long once weighted (CJK counts 2): the day's count instead, never a cut headline.
    const long = postText(JSON.parse(body([{ theme: "猫".repeat(80), headline: `1,221 tokens named for ${"猫".repeat(80)} launched, half within 9 hours 46 minutes.` }])), bl);
    expect(long.startsWith("45,000 Solana tokens launched on 8 December 2026, UTC.")).toBe(true);
    expect(weighted(long)).toBeLessThanOrEqual(280);
    // A theme X would turn into a link is passed over.
    const linked = postText(JSON.parse(body([
      { theme: "pump.fun", headline: "40 tokens named for pump.fun launched, half within 3 minutes." },
      { theme: "Rocket", headline: "9 tokens named for Rocket launched, half within 4 minutes." },
    ])), bl);
    expect(linked.startsWith("9 tokens named for Rocket")).toBe(true);
    expect(weighted("a.com b.com 猫")).toBe(23 + 1 + 23 + 1 + 2);
  });

  it("does not post a body that is not the anchored one", async () => {
    const { d, calls, x } = await setup();
    const store = { get: async () => ({ text: async () => body([{ theme: "Other", headline: "5 tokens named for Other launched, half within 1 minute." }]) }) };
    const lines: string[] = [];
    await postPending(d, store, bl, x, new Date("2026-12-09T00:40:00Z"), (l) => lines.push(l));
    expect(lines).toEqual(["x: No. 7 not posted: stored body missing or not its SHA-256"]);
    expect(calls).toHaveLength(0);
  });
});
