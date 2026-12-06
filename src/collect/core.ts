/** Collect this edition (R13): the transaction that mints one edition's front page as a
 * Metaplex Core asset in the paper's collection, owned by the reader, with the paper paying
 * the fees and the rent. Legacy transactions, built and signed here with WebCrypto, like the
 * memo anchor in ../publisher/solana.ts. */
import { MEMO_PROGRAM, base58decode, base58encode, shortvec, type Signer } from "../publisher/solana.ts";

export const CORE_PROGRAM = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
export const SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const PKCS8_PREFIX = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);

export interface Meta {
  key: string;
  signer: boolean;
  writable: boolean;
}

export interface Instruction {
  program: string;
  keys: Meta[];
  data: Uint8Array;
}

const P = 2n ** 255n - 19n;
const D = (((-121665n * inverse(121666n)) % P) + P) % P;
function power(b: bigint, e: bigint): bigint {
  let r = 1n;
  b %= P;
  for (; e > 0n; e >>= 1n, b = (b * b) % P) if (e & 1n) r = (r * b) % P;
  return r;
}
function inverse(x: bigint): bigint {
  return power(((x % P) + P) % P, P - 2n);
}

/** Whether 32 bytes are an Ed25519 public key, a point on the curve: an address that can sign.
 * Program-derived addresses are off the curve, so nothing can sign for them. */
export function onCurve(key: Uint8Array): boolean {
  if (key.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? key[i] & 0x7f : key[i]);
  if (y >= P) return false;
  const y2 = (y * y) % P;
  const x2 = (((y2 - 1n + P) % P) * inverse((D * y2 + 1n) % P)) % P;
  if (x2 === 0n) return (key[31] & 0x80) === 0;
  return power(x2, (P - 1n) / 2n) === 1n;
}

/** A 32-byte address from base58. */
export function address(text: string): Uint8Array {
  const b = base58decode(text);
  if (b.length !== 32) throw new Error("not a Solana address");
  return b;
}

const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const u64 = (n: number) => [...u32(n % 2 ** 32), ...u32(Math.floor(n / 2 ** 32))];
const str = (s: string) => {
  const b = new TextEncoder().encode(s);
  return [...u32(b.length), ...b];
};

/** A legacy message: the fee payer first, then the other signers (writable, then read-only),
 * then the other accounts (writable, then read-only). signers: the addresses whose signatures
 * the transaction needs, in their slots' order. */
export function compile(payer: string, instructions: Instruction[], blockhash: string): { message: Uint8Array; signers: string[] } {
  const flags = new Map<string, { signer: boolean; writable: boolean }>();
  const add = (key: string, signer: boolean, writable: boolean) => {
    const f = flags.get(key) ?? { signer: false, writable: false };
    flags.set(key, { signer: f.signer || signer, writable: f.writable || writable });
  };
  add(payer, true, true);
  for (const ix of instructions) {
    for (const k of ix.keys) add(k.key, k.signer, k.writable);
    add(ix.program, false, false);
  }
  const group = (signer: boolean, writable: boolean) =>
    [...flags].filter(([k, f]) => k !== payer && f.signer === signer && f.writable === writable).map(([k]) => k);
  const keys = [payer, ...group(true, true), ...group(true, false), ...group(false, true), ...group(false, false)];
  const index = new Map(keys.map((k, i) => [k, i]));
  const signers = keys.filter((k) => flags.get(k)!.signer);
  const bytes = [
    signers.length, group(true, false).length, group(false, false).length,
    ...shortvec(keys.length), ...keys.flatMap((k) => [...address(k)]),
    ...address(blockhash),
    ...shortvec(instructions.length),
  ];
  for (const ix of instructions) {
    bytes.push(index.get(ix.program)!, ...shortvec(ix.keys.length), ...ix.keys.map((k) => index.get(k.key)!), ...shortvec(ix.data.length), ...ix.data);
  }
  return { message: Uint8Array.from(bytes), signers };
}

/** The wire transaction with the given signers' signatures in their slots and the others left
 * zero, for a wallet to fill. */
export async function partiallySigned(message: Uint8Array, signers: string[], have: Signer[]): Promise<Uint8Array> {
  const sigs: Uint8Array[] = signers.map(() => new Uint8Array(64));
  for (const s of have) {
    const i = signers.indexOf(s.address);
    if (i < 0) throw new Error(`${s.address} does not sign this transaction`);
    sigs[i] = await s.sign(message);
  }
  return Uint8Array.from([...shortvec(signers.length), ...sigs.flatMap((s) => [...s]), ...message]);
}

/** mpl-core CreateCollectionV1 (discriminator 1): name, uri, no plugins. */
export function createCollection(o: { collection: string; updateAuthority: string; payer: string; name: string; uri: string }): Instruction {
  return {
    program: CORE_PROGRAM,
    keys: [
      { key: o.collection, signer: true, writable: true },
      { key: o.updateAuthority, signer: false, writable: false },
      { key: o.payer, signer: true, writable: true },
      { key: SYSTEM_PROGRAM, signer: false, writable: false },
    ],
    data: Uint8Array.from([1, ...str(o.name), ...str(o.uri), 0]),
  };
}

/** mpl-core CreateV1 (discriminator 0): an asset in a collection, which the collection's update
 * authority signs for. Optional accounts left out (update authority, log wrapper) are passed
 * as the program's own address, as mpl-core's clients do. */
export function createAsset(o: { asset: string; collection: string; authority: string; payer: string; owner: string; name: string; uri: string }): Instruction {
  return {
    program: CORE_PROGRAM,
    keys: [
      { key: o.asset, signer: true, writable: true },
      { key: o.collection, signer: false, writable: true },
      { key: o.authority, signer: true, writable: false },
      { key: o.payer, signer: true, writable: true },
      { key: o.owner, signer: false, writable: false },
      { key: CORE_PROGRAM, signer: false, writable: false },
      { key: SYSTEM_PROGRAM, signer: false, writable: false },
      { key: CORE_PROGRAM, signer: false, writable: false },
    ],
    // AccountState, name, uri, Some(no plugins)
    data: Uint8Array.from([0, 0, ...str(o.name), ...str(o.uri), 1, ...u32(0)]),
  };
}

/** mpl-core AddCollectionPluginV1 (discriminator 3) with the Royalties plugin (plugin 0): a
 * share of each sale, in basis points, split between creators whose percentages add up to 100.
 * No rule set, so any program may transfer a copy; the plugin's authority is left as the
 * collection's update authority. Marketplaces read it from the collection for every copy. */
export function collectionRoyalties(o: { collection: string; authority: string; payer: string; basisPoints: number; creators: { address: string; percentage: number }[] }): Instruction {
  if (!Number.isInteger(o.basisPoints) || o.basisPoints < 0 || o.basisPoints > 10_000) throw new Error("basis points must be a whole number from 0 to 10000");
  if (o.creators.length === 0 || o.creators.reduce((sum, c) => sum + c.percentage, 0) !== 100) throw new Error("creators' percentages must add up to 100");
  return {
    program: CORE_PROGRAM,
    keys: [
      { key: o.collection, signer: false, writable: true },
      { key: o.payer, signer: true, writable: true },
      { key: o.authority, signer: true, writable: false },
      { key: SYSTEM_PROGRAM, signer: false, writable: false },
      { key: CORE_PROGRAM, signer: false, writable: false },
    ],
    // Plugin::Royalties { basis_points, creators, RuleSet::None }, init_authority None
    data: Uint8Array.from([
      3, 0, o.basisPoints & 0xff, o.basisPoints >> 8, ...u32(o.creators.length),
      ...o.creators.flatMap((c) => [...base58decode(c.address), c.percentage]), 0, 0,
    ]),
  };
}

/** A memo the given account signs: what makes the reader a signer of the transaction. */
export const memo = (text: string, signer: string): Instruction =>
  ({ program: MEMO_PROGRAM, keys: [{ key: signer, signer: true, writable: false }], data: new TextEncoder().encode(text) });

/** Compute budget: a unit limit and a price per unit in micro-lamports, so the mint lands when the network is busy. */
export const computeBudget = (units: number, microLamports: number): Instruction[] => [
  { program: COMPUTE_BUDGET_PROGRAM, keys: [], data: Uint8Array.from([2, ...u32(units)]) },
  { program: COMPUTE_BUDGET_PROGRAM, keys: [], data: Uint8Array.from([3, ...u64(microLamports)]) },
];

/** A signer from a 32-byte Ed25519 seed. */
export async function seedSigner(seed: Uint8Array): Promise<Signer> {
  const pkcs8 = new Uint8Array(PKCS8_PREFIX.length + 32);
  pkcs8.set(PKCS8_PREFIX);
  pkcs8.set(seed, PKCS8_PREFIX.length);
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
  const jwk = (await crypto.subtle.exportKey("jwk", key)) as { x?: string };
  if (!jwk.x) throw new Error("this runtime does not export Ed25519 public keys");
  const publicKey = Uint8Array.from(atob(jwk.x.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  return {
    address: base58encode(publicKey),
    publicKey,
    sign: async (m) => new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, new Uint8Array(m))),
  };
}

/** An asset address for a wallet's copy of an edition: its key is derived from the paper's
 * secret, the edition and the wallet, so a second mint at the same address fails on chain.
 * attempt picks one of a few such addresses, for when someone has sent SOL to the first ones:
 * Core creates the asset's account with create_account, which fails on an account with lamports. */
export async function assetSigner(payerSecretKey: string, editionDate: string, wallet: string, attempt = 0): Promise<Signer> {
  const seed = base58decode(payerSecretKey.trim()).slice(0, 32);
  const mac = await crypto.subtle.importKey("raw", seed, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const text = `long-tail-times collect ${editionDate} ${wallet}${attempt ? ` ${attempt}` : ""}`;
  const derived = await crypto.subtle.sign("HMAC", mac, new TextEncoder().encode(text));
  return seedSigner(new Uint8Array(derived));
}
