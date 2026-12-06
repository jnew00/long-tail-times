/** Collect this edition (R13) as a Solana Action, the protocol behind Blinks: GET describes the
 * action, POST hands the reader's wallet a mint transaction already signed by the paper, which
 * pays the fees and the rent. The copy is a Metaplex Core asset in the paper's collection, named
 * for the edition, whose metadata (served here) points at the share card and the edition hash.
 * See ../collect/core.ts. */
import type { Db } from "../db/types.ts";
import { COMPUTE_BUDGET_PROGRAM, CORE_PROGRAM, SYSTEM_PROGRAM, assetSigner, computeBudget, compile, createAsset, memo, onCurve, partiallySigned } from "../collect/core.ts";
import { MEMO_PROGRAM, base58decode, base58encode, rpc, signer } from "../publisher/solana.ts";
import type { Published } from "./data.ts";
import { longDate } from "./format.ts";

export interface CollectEnv {
  COLLECT_SECRET_KEY?: string; // the payer and collection authority, a hot wallet with a small balance
  COLLECT_COLLECTION?: string; // the collection's address (tools/collect.ts creates it)
  COLLECT_DAILY_CAP?: string; // copies issued per UTC day, across editions
  SOLANA_RPC?: string; // a mainnet RPC that serves Workers (public ones refuse them)
  COLLECT_LIMIT?: RateLimit; // POSTs per IP address a minute
  COLLECT_RPC_LIMIT?: RateLimit; // RPC lookups a minute, all requesters together: the RPC's quota is shared with the publisher
}
interface RateLimit {
  limit(o: { key: string }): Promise<{ success: boolean }>;
}

export const ACTION_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "X-Action-Version": "2.4",
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", // mainnet
};
const COMPUTE_UNITS = 80_000;
const MICRO_LAMPORTS = 20_000; // per unit: 0.0000016 SOL a mint, so it lands when the network is busy

/** Whether the site can mint: a payer, a collection and an RPC are all set. */
export const collecting = (env: CollectEnv) => Boolean(env.COLLECT_SECRET_KEY && env.COLLECT_COLLECTION && env.SOLANA_RPC);


export const copyName = (p: Published) => `The Long Tail Times No. ${p.edition.edition_number}`;

export const COPY_COST = "about 0.003 SOL"; // a copy's rent, 0.00305 SOL for No. 2, and its fees

/** The action's description, for GET, with the free copies left today. disabled with a reason
 * when this edition cannot be collected. */
export function describe(p: Published, origin: string, env: CollectEnv, left: number, funded = true) {
  const e = p.edition;
  const why = !collecting(env) ? "Collecting is not open yet." : !p.signature ? "This edition is not anchored on Solana yet." : null;
  const cap = dailyCap(env) ?? 0;
  const own = `you pay only Solana's own costs, ${COPY_COST} for storage and network fees. None of it goes to the paper, which never charges for a copy.`;
  const terms = cap <= 0 ? `To collect, ${own}`
    : funded ? `The paper pays for the first ${cap} copies each day, across all editions: ${left} left today. After that ${own}`
    : `The paper pays for the first ${cap} copies each day, but its wallet cannot pay right now: ${own}`;
  return {
    type: "action",
    icon: `${origin}/edition/${e.edition_date}/card.png`,
    title: copyName(p),
    description: `The front page for ${longDate(e.edition_date)}, built from the names of ${e.numbers.tokens_seen.toLocaleString("en-US")} Solana tokens launched on ` +
      `${longDate(e.covers)}, as a collectible in your wallet. It carries the edition's SHA-256. ${terms}`,
    label: left > 0 && funded ? "Collect, free" : "Collect, Solana fees only",
    ...(why ? { disabled: true, error: { message: why } } : {}),
  };
}

/** The copy's metadata, in the Metaplex JSON standard. */
export function metadata(p: Published, origin: string) {
  const e = p.edition;
  const card = `${origin}/edition/${e.edition_date}/collect.png`;
  return {
    name: copyName(p),
    symbol: "LTT",
    description: `The front page of The Long Tail Times for ${longDate(e.edition_date)}: the names of the ${e.numbers.tokens_seen.toLocaleString("en-US")} ` +
      `Solana tokens launched on ${longDate(e.covers)}, UTC. Data by Coingecko API.`,
    image: card,
    external_url: `${origin}/edition/${e.edition_date}`,
    attributes: [
      { trait_type: "Edition", value: e.edition_number },
      { trait_type: "Covers", value: e.covers },
      { trait_type: "Tokens launched", value: e.numbers.tokens_seen },
      { trait_type: "SHA-256", value: p.sha256 },
      ...(p.signature ? [{ trait_type: "Anchor transaction", value: p.signature }] : []),
    ],
    properties: { category: "image", files: [{ uri: card, type: "image/png" }] },
  };
}

export class Refused extends Error {}

export const DEFAULT_DAILY_CAP = 25;
export const PER_REQUESTER = 3; // free copies per requester per UTC day
// Below this the paper's wallet cannot be relied on to pay for a copy (about 0.003 SOL) and stay
// rent-exempt itself, so the reader's wallet pays.
export const PAYER_FLOOR_LAMPORTS = 5_000_000;
// A blockhash stays valid for 150 blocks, at least 60 seconds. For 45 seconds after a transaction
// is signed the same one is handed out again; after that a new one is signed and counted.
export const LIVE_MS = 45_000;
const ASSET_ATTEMPTS = 3;

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** The free copies a day from its setting; null when the setting is not a whole number, and
 * then no copy is free. */
export function dailyCap(env: CollectEnv): number | null {
  const raw = env.COLLECT_DAILY_CAP ?? String(DEFAULT_DAILY_CAP);
  return /^\d{1,6}$/.test(raw.trim()) ? Number(raw.trim()) : null;
}

const dayOf = (t: Date) => `${iso(t).slice(0, 10)}T00:00:00Z`;

// A reservation is settled once its transaction can no longer land: the finalized block height
// has passed the last one its blockhash allows. That takes a minute or more, so the chain is
// not asked about a younger one, nor more often than every SETTLE_EVERY_MS by one running Worker.
export const SETTLE_AFTER_MS = 90_000;
export const SETTLE_EVERY_MS = 15_000;
const SETTLE_BATCH = 200; // getSignatureStatuses takes 256
const SETTLE_TIMEOUT_MS = 3_000;
let settleTriedAt = -Infinity;

/** Settle today's reservations whose transactions have expired, each by its own signature:
 * landed where the transaction succeeded, released where it failed or was never sent. A released
 * reservation no longer counts against the daily cap. `limited`: ask the RPC limit first.
 * Only the time of the last try is shared between requests, set before any waiting, so
 * requests that arrive together do not each ask. A failure settles nothing. */
export async function settle(env: CollectEnv, db: Db, now = new Date(), limited = true): Promise<void> {
  // Either side of the last try: a request that read its clock just before it does not ask too.
  if (Math.abs(now.getTime() - settleTriedAt) < SETTLE_EVERY_MS) return;
  settleTriedAt = Math.max(settleTriedAt, now.getTime());
  try {
    await settleOnce(env, db, now, limited);
  } catch {
    // unreadable: the reservations stay as they are, counted
  }
}

async function settleOnce(env: CollectEnv, db: Db, now: Date, limited: boolean): Promise<void> {
  const { results } = await db.prepare(
    "SELECT rowid AS id, tx, last_valid_height AS last FROM collect_issues " +
    "WHERE landed IS NULL AND last_valid_height IS NOT NULL AND issued_at >= ? AND issued_at <= ? ORDER BY issued_at LIMIT ?",
  ).bind(dayOf(now), iso(new Date(now.getTime() - SETTLE_AFTER_MS)), SETTLE_BATCH).all<{ id: number; tx: string; last: number }>();
  if (!results.length) return;
  if (limited && env.COLLECT_RPC_LIMIT && !(await env.COLLECT_RPC_LIMIT.limit({ key: "rpc" })).success) return;
  const quick: typeof fetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(SETTLE_TIMEOUT_MS) });
  const call = rpc(env.SOLANA_RPC!, quick);
  // The finalized height first, with its slot: a transaction that landed did so at or before
  // its last valid height, in a block before that slot.
  const tip = (await call("getEpochInfo", [{ commitment: "finalized" }])) as { absoluteSlot?: unknown; blockHeight?: unknown };
  if (typeof tip?.absoluteSlot !== "number" || typeof tip.blockHeight !== "number") return;
  const height = tip.blockHeight;
  const expired = results.filter((r) => r.last < height);
  if (!expired.length) return;
  // The transaction's id is its first signature, the paper's as fee payer.
  const signatures = expired.map((r) => base58encode(Uint8Array.from(atob(r.tx), (c) => c.charCodeAt(0)).subarray(1, 65)));
  const { context, value } = (await call("getSignatureStatuses", [signatures, { searchTransactionHistory: true }])) as
    { context?: { slot?: unknown }; value?: ({ err: unknown } | null)[] };
  // Answered by a node that has not reached that slot: an unseen signature proves nothing.
  if (typeof context?.slot !== "number" || context.slot < tip.absoluteSlot) return;
  if (!Array.isArray(value) || value.length !== expired.length) return;
  const landed = expired.filter((_, i) => value[i] && value[i]!.err === null).map((r) => r.id);
  await db.prepare("UPDATE collect_issues SET landed = (rowid IN (SELECT value FROM json_each(?))) WHERE landed IS NULL AND rowid IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(landed), JSON.stringify(expired.map((r) => r.id))).run();
}

/** The free copies left today, across all editions. When none seem left, expired reservations
 * are settled first, so one that was never sent does not hold its place for the day. */
export async function freeLeft(env: CollectEnv, db: Db, now = new Date()): Promise<number> {
  const cap = dailyCap(env) ?? 0;
  const left = async () => {
    const issued = await db.prepare("SELECT COUNT(*) AS n FROM collect_issues WHERE issued_at >= ? AND landed IS NOT 0").bind(dayOf(now)).first<{ n: number }>();
    return Math.max(0, cap - (issued?.n ?? 0));
  };
  const n = await left();
  if (n > 0 || cap === 0) return n;
  await settle(env, db, now);
  return left();
}

// The paper's balance as last read, for the offer: read at most once a minute by each running
// Worker, within the RPC limit, and whenever a mint is prepared. A read that fails keeps the
// last answer. Before any answer the balance counts as enough: the offer then says free, and
// the mint, which reads the balance itself, decides.
const BALANCE_FOR_MS = 60_000;
const BALANCE_TIMEOUT_MS = 3_000;
let balance: { at: number; lamports: number } | null = null;

/** Forget the balance and the last settling (tests). */
export const forgetState = () => { balance = null; settleTriedAt = -Infinity; };

/** Whether the paper's wallet can pay for a copy now. */
export async function funded(env: CollectEnv, now = Date.now()): Promise<boolean> {
  if (!collecting(env)) return true;
  if (!balance || now - balance.at >= BALANCE_FOR_MS) {
    // Marked as read before the lookup, so requests that arrive during it use the last answer
    // instead of each asking too.
    balance = { at: now, lamports: balance?.lamports ?? Infinity };
    try {
      if (!env.COLLECT_RPC_LIMIT || (await env.COLLECT_RPC_LIMIT.limit({ key: "rpc" })).success) {
        const quick: typeof fetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS) });
        const r = (await rpc(env.SOLANA_RPC!, quick)("getBalance", [(await signer(env.COLLECT_SECRET_KEY!)).address, { commitment: "confirmed" }])) as { value?: unknown };
        if (typeof r?.value === "number") balance = { at: now, lamports: r.value };
      }
    } catch {
      // unreadable: the last answer stands
    }
  }
  return balance.lamports >= PAYER_FLOOR_LAMPORTS;
}

/** A wallet address a reader can sign for: base58 of 32 bytes on the Ed25519 curve. */
function wallet(account: unknown): string | null {
  if (typeof account !== "string" || account.length < 32 || account.length > 44) return null;
  try {
    return onCurve(base58decode(account)) ? account : null;
  } catch {
    return null;
  }
}

/** The network a request came from, for the limits: an IPv4 address as it is, an IPv6 address's
 * first 64 bits, since one home connection has every address under them. Anything that does not
 * read as IPv6 is returned unchanged. */
export function network(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail, more] = ip.toLowerCase().split("::");
  if (more !== undefined) return ip;
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...new Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** Who asked, for the per-requester limit: a hash of their network (see network) and the day, not the address itself. */
async function requesterOf(ip: string, day: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${ip} ${day}`));
  return [...new Uint8Array(d)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** POST: the mint transaction for wallet's copy of this edition, signed by the paper as
 * collection authority and with the copy's own key, for the wallet to sign and send. While free
 * copies are left the paper is also the fee payer and pays the rent: each such transaction is a
 * row counted against the daily cap and the requester's limit, reserved in one statement, and
 * within LIVE_MS the same one is handed out again. After that the reader's wallet pays, and the
 * paper's key signs only as a read-only authority, so it spends nothing. */
export async function mintTransaction(p: Published, account: unknown, origin: string, env: CollectEnv, db: Db, ip: string, clock = () => new Date()) {
  if (!collecting(env)) throw new Refused("Collecting is not open yet.");
  if (!p.signature) throw new Refused("This edition is not anchored on Solana yet.");
  const cap = dailyCap(env) ?? 0;
  const payer = await signer(env.COLLECT_SECRET_KEY!);
  const reader = wallet(account);
  // Not one of the transaction's own accounts, which would leave the paper as its only signer.
  const own = [payer.address, env.COLLECT_COLLECTION, CORE_PROGRAM, SYSTEM_PROGRAM, COMPUTE_BUDGET_PROGRAM, MEMO_PROGRAM];
  if (reader === null || own.includes(reader)) throw new Refused("That is not a Solana wallet address.");
  const date = p.edition.edition_date;
  const n = p.edition.edition_number;
  const reply = (tx: string, asset: string, free: boolean, why = "Today's free copies are taken.") => ({
    type: "transaction", transaction: tx,
    message: free
      ? `Your copy of No. ${n} will be ${asset}. The Long Tail Times pays the fees.`
      : `${why} Your copy of No. ${n} will be ${asset}. Your wallet pays only Solana's storage and network fees, ${COPY_COST}; the paper charges nothing.`,
  });
  const liveSince = (t: Date) => iso(new Date(t.getTime() - LIVE_MS));

  const live = await db.prepare("SELECT tx, asset FROM collect_issues WHERE edition_date = ? AND wallet = ? AND issued_at > ? ORDER BY issued_at DESC LIMIT 1")
    .bind(date, reader, liveSince(clock())).first<{ tx: string; asset: string }>();
  if (live) return reply(live.tx, live.asset, true);

  if (env.COLLECT_RPC_LIMIT && !(await env.COLLECT_RPC_LIMIT.limit({ key: "rpc" })).success) {
    throw new Refused("The paper is busy. Try again in a minute.");
  }
  // Reservations that were never sent stop counting against the day. They still count against
  // their requester, so a requester who never sends gets three, not three at a time.
  const count = async (sql: string, ...args: string[]) => (await db.prepare(sql).bind(...args).first<{ n: number }>())?.n ?? 0;
  const taken = () => count("SELECT COUNT(*) AS n FROM collect_issues WHERE issued_at >= ? AND landed IS NOT 0", dayOf(clock()));
  if (cap > 0 && (await taken()) >= cap) await settle(env, db, clock(), false);
  const free = (await taken()) < cap &&
    (await count("SELECT COUNT(*) AS n FROM collect_issues WHERE requester = ?", await requesterOf(ip, dayOf(clock())))) < PER_REQUESTER;

  // Already collected: a Core asset at any address this copy can have, or was issued at before
  // (the payer may have changed). Otherwise the first of its addresses with no account. The
  // paper's own account rides along, last, for its balance.
  const candidates = await Promise.all(Array.from({ length: ASSET_ATTEMPTS }, (_, i) => assetSigner(env.COLLECT_SECRET_KEY!, date, reader, i)));
  const { results: before } = await db.prepare("SELECT DISTINCT asset FROM collect_issues WHERE edition_date = ? AND wallet = ?")
    .bind(date, reader).all<{ asset: string }>();
  const addresses = [...new Set([...candidates.map((a) => a.address), ...before.map((r) => r.asset)]), payer.address];
  const call = rpc(env.SOLANA_RPC!);
  const { value: accounts } = (await call("getMultipleAccounts", [addresses, { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: 0 } }])) as
    { value: ({ owner: string; lamports?: number } | null)[] };
  if (accounts.some((a) => a?.owner === CORE_PROGRAM)) throw new Refused(`This wallet already holds its copy of No. ${n}.`);
  const asset = candidates.find((a, i) => !accounts[i] && a.address !== reader);
  if (!asset) throw new Refused("Other accounts already sit at this copy's addresses, so it cannot be minted.");

  const { value } = (await call("getLatestBlockhash", [{ commitment: "confirmed" }])) as { value: { blockhash: string; lastValidBlockHeight?: unknown } };
  /** The mint with `funder` as fee payer and rent payer: the paper, or the reader. */
  const mint = async (funder: string) => {
    const { message, signers } = compile(funder, [
      ...computeBudget(COMPUTE_UNITS, MICRO_LAMPORTS),
      createAsset({
        asset: asset.address, collection: env.COLLECT_COLLECTION!, authority: payer.address, payer: funder, owner: reader,
        name: copyName(p), uri: `${origin}/edition/${date}/collect.json`,
      }),
      memo(`Collected The Long Tail Times No. ${n}, ${date}`, reader),
    ], value.blockhash);
    return btoa(String.fromCharCode(...(await partiallySigned(message, signers, [payer, asset]))));
  };
  if (!free) return reply(await mint(reader), asset.address, false);
  balance = { at: Date.now(), lamports: accounts[addresses.length - 1]?.lamports ?? 0 };
  if (balance.lamports < PAYER_FLOOR_LAMPORTS) {
    return reply(await mint(reader), asset.address, false, "The paper cannot pay for copies right now.");
  }
  const tx = await mint(payer.address);
  // The same signed transaction as one already reserved (the RPC gave the same blockhash): it
  // can land once, so it is handed out again without a second reservation.
  const same = await db.prepare("SELECT 1 AS n FROM collect_issues WHERE edition_date = ? AND wallet = ? AND tx = ? LIMIT 1").bind(date, reader, tx).first<{ n: number }>();
  if (same) return reply(tx, asset.address, true);
  // The reservation, in one statement so two requests cannot both take the last place, and on
  // the clock at this moment so it counts against the day the signature is handed out. A
  // signed transaction leaves the Worker only if its row was written.
  const at = clock();
  const requester = await requesterOf(ip, dayOf(at));
  const r = await db.prepare(
    "INSERT INTO collect_issues (edition_date, wallet, asset, requester, issued_at, tx, last_valid_height) SELECT ?,?,?,?,?,?,? " +
    "WHERE (SELECT COUNT(*) FROM collect_issues WHERE issued_at >= ? AND landed IS NOT 0) < ? " +
    "AND (SELECT COUNT(*) FROM collect_issues WHERE requester = ?) < ? " +
    "AND NOT EXISTS (SELECT 1 FROM collect_issues WHERE edition_date = ? AND wallet = ? AND issued_at > ?)",
  ).bind(date, reader, asset.address, requester, iso(at), tx, Number.isSafeInteger(value.lastValidBlockHeight) ? (value.lastValidBlockHeight as number) : null, dayOf(at), cap, requester, PER_REQUESTER, date, reader, liveSince(at)).run();
  // Lost to another request: the last free copy went, or this one was just handed out free.
  if (r.meta.changes !== 1) return reply(await mint(reader), asset.address, false);
  return reply(tx, asset.address, true);
}
