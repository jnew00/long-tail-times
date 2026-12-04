import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/builder/blocklist.ts";
import { build } from "../src/builder/edition.ts";
import { validate } from "../src/builder/validate.ts";
import { api } from "../src/collector/feed.ts";
import { runOnce, type Deps, type Store } from "../src/publisher/job.ts";
import { anchor, base58decode, base58encode, memoTransaction, signer, type Rpc } from "../src/publisher/solana.ts";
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
      if (o.onlyIf.get("If-None-Match") === "*" && objects.has(k)) return null;
      objects.set(k, v);
      return {};
    },
  };
}

/** A Solana RPC that confirms whatever it is sent, and remembers each memo. */
function fakeChain() {
  const sent: { signature: string; memo: string }[] = [];
  const call: Rpc = async (method, params) => {
    if (method === "getSignaturesForAddress") return sent.map((s) => ({ signature: s.signature, memo: `[${s.memo.length}] ${s.memo}`, err: null }));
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
      sent.push({ signature: base58encode(wire.slice(1, 65)), memo: text });
      return sent.at(-1)!.signature;
    }
    if (method === "getSignatureStatuses") return { value: [{ err: null, confirmationStatus: "confirmed" }] };
    throw new Error(method);
  };
  return { call, sent };
}

/** CoinGecko token info that flags every name containing "Inu". */
function fakeCoinGecko() {
  const names = new Map(fixture().tokens.map((t) => [t.mint as string, t.name as string]));
  let calls = 0;
  const f = (async (url: string) => {
    calls++;
    const mint = /tokens\/([^/]+)\/info/.exec(String(url))![1];
    return new Response(JSON.stringify({ data: { attributes: { is_nsfw: /inu/i.test(names.get(mint) ?? "") } } }));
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

    expect(chain.sent).toHaveLength(1);
    expect(chain.sent[0].memo).toBe(`The Long Tail Times No. 2, 2026-12-04, sha256:${row!.sha256}`);
    expect(row!.signature).toBe(chain.sent[0].signature);

    expect(await runOnce(dp)).toBe("up to date");
    expect(chain.sent).toHaveLength(1);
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

  it("uses the wallet's earlier memo instead of sending it again", async () => {
    const s = await signer(await newKey());
    let sends = 0;
    const call: Rpc = async (method) => {
      if (method === "getSignaturesForAddress") return [{ signature: "earlier", memo: "[9] memo text", err: null }];
      if (method === "sendTransaction") sends++;
      throw new Error(method);
    };
    expect(await anchor(call, s, "memo text")).toBe("earlier");
    expect(sends).toBe(0);
  });
});
