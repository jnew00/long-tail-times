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
  COLLECT_DAILY_CAP?: string; // copies of an edition the paper pays for (an edition is collected for about a day)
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


/** A copy's name. Copies are numbered within their edition from No. 4; earlier ones have no number. */
export const copyName = (p: Published, serial?: number | null) => `The Long Tail Times No. ${p.edition.edition_number}${serial ? ` #${serial}` : ""}`;

export const FIRST_PRINTING = 25; // an edition's copies 1 to 25
export const printing = (serial: number) => (serial <= FIRST_PRINTING ? "first" : "second");
export const ROYALTY_PERCENT = 5; // on the collection (tools/collect.ts royalties), paid to the wallet that funds free copies

/** Whether an edition is the latest published: only that one can be collected. */
export const isLatest = async (db: Db, editionDate: string) =>
  (await db.prepare("SELECT MAX(edition_date) AS d FROM editions").first<{ d: string | null }>())?.d === editionDate;

export const COPY_COST = "about 0.003 SOL"; // a copy's rent, 0.00305 SOL for No. 2, and its fees

/** The action's description, for GET, with the free copies left. disabled with a reason when
 * this edition cannot be collected. closed: the copies that landed, once a later edition is out. */
export function describe(p: Published, origin: string, env: CollectEnv, left: number, funded = true, closed: { copies: number; pending: number } | null = null) {
  const e = p.edition;
  const n = e.edition_number;
  const why = closed ? `No. ${n} is closed: an edition can be collected only until the next one is published. ${closed.copies === 1 ? "1 copy was" : `${closed.copies.toLocaleString("en-US")} copies were`} collected.${closed.pending ? ` ${closed.pending} more ${closed.pending === 1 ? "is" : "are"} still being checked on Solana.` : ""}`
    : !collecting(env) ? "Collecting is not open yet."
    : !p.signature ? "This edition is not anchored on Solana yet."
    : null;
  const cap = dailyCap(env) ?? 0;
  const own = `you pay only Solana's own costs, ${COPY_COST} for storage and network fees. None of it goes to the paper, which never charges for a copy.`;
  const numbered = `Copies are numbered, and No. ${n} can be collected only until the next edition is published. Copies 1 to ${FIRST_PRINTING} are its first printing.`;
  const terms = closed ? ""
    : cap <= 0 ? `${numbered} To collect, ${own}`
    : funded ? `${numbered} The paper pays for the first ${cap} copies: ${left} left. After that ${own}`
    : `${numbered} The paper pays for the first ${cap} copies, but its wallet cannot pay right now: ${own}`;
  const resale = closed ? "" : ` If a copy is sold on, the collection asks for ${ROYALTY_PERCENT}% of the sale, paid to the wallet that funds free copies.`;
  return {
    type: "action",
    icon: `${origin}/edition/${e.edition_date}/collect.png`,
    title: copyName(p),
    description: `The front page for ${longDate(e.edition_date)}, built from the names of ${e.numbers.tokens_seen.toLocaleString("en-US")} Solana tokens launched on ` +
      `${longDate(e.covers)}, as a collectible in your wallet. It carries the edition's SHA-256. ${terms}${resale}`.trim(),
    label: left > 0 && funded ? "Collect, free" : "Collect, Solana fees only",
    ...(why ? { disabled: true, error: { message: why } } : {}),
  };
}

/** The copy's metadata, in the Metaplex JSON standard. */
export function metadata(p: Published, origin: string, serial?: number) {
  const e = p.edition;
  const card = serial ? `${origin}/edition/${e.edition_date}/copy/${serial}.png` : `${origin}/edition/${e.edition_date}/collect.png`;
  return {
    name: copyName(p, serial),
    symbol: "LTT",
    description: `The front page of The Long Tail Times for ${longDate(e.edition_date)}: the names of the ${e.numbers.tokens_seen.toLocaleString("en-US")} ` +
      `Solana tokens launched on ${longDate(e.covers)}, UTC. Data by Coingecko API.`,
    image: card,
    external_url: `${origin}/edition/${e.edition_date}`,
    attributes: [
      { trait_type: "Edition", value: e.edition_number },
      ...(serial ? [{ trait_type: "Copy", value: serial }, { trait_type: "Printing", value: printing(serial) === "first" ? "First" : "Second" }] : []),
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
export const RENEW_MS = 5 * 60_000; // how long after its first transaction a reservation can take a newer one
export const PER_REQUESTER_ALL = 12; // reservations of any kind per requester per UTC day: each holds a number until it lands or expires
// Below this the paper's wallet cannot be relied on to pay for a copy (about 0.003 SOL) and stay
// rent-exempt itself, so the reader's wallet pays.
export const PAYER_FLOOR_LAMPORTS = 5_000_000;
// A blockhash stays valid for 150 blocks, at least 60 seconds. For 45 seconds after a transaction
// is signed the same one is handed out again; after that a new one is signed and counted.
export const LIVE_MS = 45_000;
const ASSET_ATTEMPTS = 3;

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** How many of an edition's copies the paper pays for, from its setting (named for the day,
 * since an edition is collected for about one); null when the setting is not a whole number,
 * and then no copy is free. */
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
const SETTLE_BATCH = 200;
const SETTLE_TIMEOUT_MS = 3_000;
let settleTriedAt = -Infinity;

/** Settle the reservations whose transactions have expired, of any edition, each by its copy on
 * the chain: landed where the copy exists under the reservation's number, or was made and then
 * burned; released where there is none (the transaction failed, was never sent, or another
 * reservation's made the copy). A released reservation gives its number back. `limited`: ask the RPC limit first.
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

const NAME_AT = 66; // in a Core asset's account: key, owner, the collection as update authority, then the name
const NAME_BYTES = 4 + 96;
const BURNED = -1; // a burned copy: Core keeps its account, one byte long, so its name is gone

/** The number at the end of a copy's name as its account holds it; null when it has none. */
export function serialOnChain(data: string): number | null {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  if (bytes.length < 4) return null;
  const length = bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24);
  const m = /#(\d+)$/.exec(new TextDecoder().decode(bytes.subarray(4, 4 + length)));
  return m ? Number(m[1]) : null;
}

async function settleOnce(env: CollectEnv, db: Db, now: Date, limited: boolean): Promise<void> {
  const { results } = await db.prepare(
    "SELECT rowid AS id, asset, serial, last_valid_height AS last FROM collect_issues " +
    "WHERE landed IS NULL AND last_valid_height IS NOT NULL AND issued_at <= ? ORDER BY issued_at LIMIT ?",
  ).bind(iso(new Date(now.getTime() - SETTLE_AFTER_MS)), SETTLE_BATCH)
    .all<{ id: number; asset: string; serial: number | null; last: number }>();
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
  // Every transaction of a reservation makes the same account with the same name, so the
  // copy as finalized says whether one of them landed, whoever paid its fee.
  const assets = [...new Set(expired.map((r) => r.asset))].slice(0, 100); // getMultipleAccounts takes 100
  const { context, value } = (await call("getMultipleAccounts", [assets, { encoding: "base64", commitment: "finalized", dataSlice: { offset: NAME_AT, length: NAME_BYTES } }])) as
    { context?: { slot?: unknown }; value?: ({ owner?: unknown; data?: unknown } | null)[] };
  // Answered by a node that has not reached that slot: a copy it does not show proves nothing.
  if (typeof context?.slot !== "number" || context.slot < tip.absoluteSlot) return;
  if (!Array.isArray(value) || value.length !== assets.length) return;
  const held = new Map<string, number | null>(); // the copies that exist, with their numbers
  assets.forEach((a, i) => {
    const v = value[i];
    if (v?.owner === CORE_PROGRAM && Array.isArray(v.data) && typeof v.data[0] === "string") held.set(a, v.data[0] === "" ? BURNED : serialOnChain(v.data[0]));
  });
  const asked = expired.filter((r) => assets.includes(r.asset));
  // A burned copy was this reservation's: an earlier one of the same address was released
  // only after its transaction had expired with no copy made.
  const landed = asked.filter((r) => held.has(r.asset) && (held.get(r.asset) === BURNED || held.get(r.asset) === (r.serial ?? null))).map((r) => r.id);
  // Not a row whose wallet has asked again since it was read: its newer transaction can still land.
  await db.prepare("UPDATE collect_issues SET landed = (rowid IN (SELECT value FROM json_each(?))) WHERE landed IS NULL AND last_valid_height < ? AND rowid IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(landed), height, JSON.stringify(asked.map((r) => r.id))).run();
}

/** The copies of an edition the paper still pays for: its setting less the reservations that
 * hold a number within it. When none seem left, expired reservations are settled first, so one
 * that was never sent does not keep its number. */
export async function freeLeft(env: CollectEnv, db: Db, editionDate: string, now = new Date()): Promise<number> {
  const cap = dailyCap(env) ?? 0;
  const left = async () => {
    const held = await db.prepare("SELECT COUNT(*) AS n FROM collect_issues WHERE edition_date = ? AND serial <= ? AND landed IS NOT 0").bind(editionDate, cap).first<{ n: number }>();
    return Math.max(0, cap - (held?.n ?? 0));
  };
  const n = await left();
  if (n > 0 || cap === 0) return n;
  await settle(env, db, now);
  return left();
}

/** The copies of an edition that landed, settled first, and the reservations not yet settled:
 * the figures a closed edition shows. Copies, not rows: before numbering one copy could have two. */
export async function copiesOf(env: CollectEnv, db: Db, editionDate: string, now = new Date()): Promise<{ copies: number; pending: number }> {
  await settle(env, db, now);
  const r = await db.prepare(
    "SELECT COUNT(DISTINCT CASE WHEN landed = 1 THEN asset END) AS copies, COUNT(DISTINCT CASE WHEN landed IS NULL AND last_valid_height IS NOT NULL THEN asset END) AS pending " +
    "FROM collect_issues WHERE edition_date = ?",
  ).bind(editionDate).first<{ copies: number; pending: number }>();
  return { copies: r?.copies ?? 0, pending: r?.pending ?? 0 };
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

/** Whether a handed-out transaction has the paper as fee payer: its first signature is then the
 * paper's, where a reader's slot is left empty for the wallet. */
const paperPays = (tx: string) => {
  const wire = atob(tx);
  for (let i = 1; i <= 64; i++) if (wire.charCodeAt(i) !== 0) return true;
  return false;
};

/** POST: the mint transaction for wallet's copy of this edition, signed by the paper as
 * collection authority and with the copy's own key, for the wallet to sign and send. Only the
 * latest edition can be collected: once a later one is published no transaction is handed out,
 * though one handed out just before can still land while its blockhash lasts, about a minute.
 * Every transaction is a row that holds the copy's number,
 * the lowest free one in its edition, reserved in one statement; within LIVE_MS the same one is
 * handed out again, and for RENEW_MS a wallet whose reservation is still open keeps its number
 * under a newer transaction. `free` records that the paper signed as payer for the reservation
 * at least once; who pays a given transaction is read from the transaction. While the number is within the copies the paper pays for, and the requester
 * within their limit, the paper is the fee payer and pays the rent. Otherwise the reader's
 * wallet pays, and the paper's key signs only as a read-only authority, so it spends nothing. */
export async function mintTransaction(p: Published, account: unknown, origin: string, env: CollectEnv, db: Db, ip: string, clock = () => new Date()) {
  if (!collecting(env)) throw new Refused("Collecting is not open yet.");
  const date = p.edition.edition_date;
  const n = p.edition.edition_number;
  if (!(await isLatest(db, date))) throw new Refused(`No. ${n} is closed: an edition can be collected only until the next one is published.`);
  if (!p.signature) throw new Refused("This edition is not anchored on Solana yet.");
  const cap = dailyCap(env) ?? 0;
  const payer = await signer(env.COLLECT_SECRET_KEY!);
  const reader = wallet(account);
  // Not one of the transaction's own accounts, which would leave the paper as its only signer.
  const own = [payer.address, env.COLLECT_COLLECTION, CORE_PROGRAM, SYSTEM_PROGRAM, COMPUTE_BUDGET_PROGRAM, MEMO_PROGRAM];
  if (reader === null || own.includes(reader)) throw new Refused("That is not a Solana wallet address.");
  const TAKEN = cap > 0 ? "The paper's free copies of this edition are taken." : "";
  const reply = (tx: string, asset: string, serial: number | null, free: boolean, why = TAKEN) => {
    const copy = serial ? `Your copy of No. ${n} is number ${serial}, of the ${printing(serial)} printing: ${asset}.` : `Your copy of No. ${n} will be ${asset}.`;
    return {
      type: "transaction", transaction: tx,
      message: free
        ? `${copy} The Long Tail Times pays the fees.`
        : `${why} ${copy} Your wallet pays only Solana's storage and network fees, ${COPY_COST}; the paper charges nothing.`.trim(),
    };
  };
  const liveSince = (t: Date) => iso(new Date(t.getTime() - LIVE_MS));
  const live = () => db.prepare("SELECT tx, asset, serial, free FROM collect_issues WHERE edition_date = ? AND wallet = ? AND issued_at > ? ORDER BY issued_at DESC LIMIT 1")
    .bind(date, reader, liveSince(clock())).first<{ tx: string; asset: string; serial: number | null; free: number }>();
  /** A transaction handed out before, again: why it was not free is known only where its number says so. */
  const replay = (r: { tx: string; asset: string; serial: number | null }) => reply(r.tx, r.asset, r.serial, paperPays(r.tx), r.serial !== null && r.serial > cap ? TAKEN : "");
  const again = await live();
  if (again) return replay(again);

  if (env.COLLECT_RPC_LIMIT && !(await env.COLLECT_RPC_LIMIT.limit({ key: "rpc" })).success) {
    throw new Refused("The paper is busy. Try again in a minute.");
  }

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
  balance = { at: Date.now(), lamports: accounts[addresses.length - 1]?.lamports ?? 0 };
  const canPay = balance.lamports >= PAYER_FLOOR_LAMPORTS;

  const { value } = (await call("getLatestBlockhash", [{ commitment: "confirmed" }])) as { value: { blockhash: string; lastValidBlockHeight?: unknown } };
  /** Copy number `serial`, with `funder` as fee payer and rent payer: the paper, or the reader. */
  const mint = async (funder: string, serial: number) => {
    const { message, signers } = compile(funder, [
      ...computeBudget(COMPUTE_UNITS, MICRO_LAMPORTS),
      createAsset({
        asset: asset.address, collection: env.COLLECT_COLLECTION!, authority: payer.address, payer: funder, owner: reader,
        name: copyName(p, serial), uri: `${origin}/edition/${date}/copy/${serial}.json`,
      }),
      memo(`Collected The Long Tail Times No. ${n}, ${date}`, reader),
    ], value.blockhash);
    return btoa(String.fromCharCode(...(await partiallySigned(message, signers, [payer, asset]))));
  };
  const HELD = "edition_date = ? AND serial IS NOT NULL AND landed IS NOT 0";
  /** The lowest number no reservation of this edition holds. */
  const lowest = async () => (await db.prepare(
    `SELECT MIN(s) AS s FROM (SELECT 1 AS s UNION ALL SELECT serial + 1 FROM collect_issues WHERE ${HELD}) WHERE s NOT IN (SELECT serial FROM collect_issues WHERE ${HELD})`,
  ).bind(date, date).first<{ s: number }>())!.s;

  // Without the height its blockhash lasts to, a reservation could never be settled, and would hold its number for good.
  if (!Number.isSafeInteger(value.lastValidBlockHeight)) throw new Error("no last valid block height");
  const height = value.lastValidBlockHeight as number;
  /** Why a copy within the paper's own is not free, for the message. */
  const why = (serial: number, underLimit: boolean) =>
    serial > cap ? TAKEN : !underLimit ? `The paper pays for ${PER_REQUESTER} copies a day from one network, and this one has had them.` : "The paper cannot pay for copies right now.";

  // The reservation, in one statement so two requests cannot both take a number, and on the
  // clock at this moment so it counts against the day the signature is handed out. A signed
  // transaction leaves the Worker only if its row was written. A request that loses its number
  // to another takes the next.
  for (let attempt = 0; attempt < 3; attempt++) {
    const at = clock();
    const requester = await requesterOf(ip, dayOf(at));
    const mine = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(free), 0) AS free FROM collect_issues WHERE requester = ?").bind(requester).first<{ n: number; free: number }>();
    const underLimit = (mine?.free ?? 0) < PER_REQUESTER;

    // Reservations that were never sent give their numbers back first, so the lowest free number
    // is the next one. They still count against their requester, so a requester who never sends
    // gets three free offers, not three at a time.
    if (attempt === 0) await settle(env, db, at, false);

    // This wallet's open reservation of the same copy keeps its number: the row takes the newer
    // transaction, which makes the same account under the same name as the older one. Who pays
    // stays as first decided, the paper only while it can: asking again never earns a free copy,
    // and `free` stays set, since the paper's earlier transaction can still land. The row keeps
    // its first time and the latest height any of its transactions lasts to, so its number is not
    // given back while one of them can still land, and is not held past RENEW_MS by asking again.
    const open = await db.prepare("SELECT rowid AS id, serial, free, issued_at FROM collect_issues WHERE edition_date = ? AND wallet = ? AND asset = ? AND serial IS NOT NULL AND landed IS NULL ORDER BY issued_at DESC LIMIT 1")
      .bind(date, reader, asset.address).first<{ id: number; serial: number; free: number; issued_at: string }>();
    if (open) {
      if (at.getTime() - Date.parse(open.issued_at) > RENEW_MS) {
        throw new Refused(`Number ${open.serial} was held for this wallet, but none of its transactions has been sent. Try again in a few minutes.`);
      }
      const free = open.free === 1 && canPay;
      const tx = await mint(free ? payer.address : reader, open.serial);
      const r = await db.prepare(
        "UPDATE collect_issues SET tx = ?, last_valid_height = MAX(COALESCE(last_valid_height, 0), ?) WHERE rowid = ? AND landed IS NULL AND ? = (SELECT MAX(edition_date) FROM editions)",
      ).bind(tx, height, open.id, date).run();
      if (r.meta.changes === 1) return reply(tx, asset.address, open.serial, free, open.serial > cap ? TAKEN : open.free === 1 ? "The paper cannot pay for copies right now." : "");
      continue;
    }

    if ((mine?.n ?? 0) >= PER_REQUESTER_ALL) throw new Refused("Too many copies were requested from this network today. Try again tomorrow.");
    const serial = await lowest();
    const offered = serial <= cap && underLimit;
    const free = offered && canPay;
    const tx = await mint(free ? payer.address : reader, serial);
    const r = await db.prepare(
      "INSERT OR IGNORE INTO collect_issues (edition_date, wallet, asset, requester, issued_at, tx, last_valid_height, serial, free) SELECT ?,?,?,?,?,?,?,?,? " +
      `WHERE NOT EXISTS (SELECT 1 FROM collect_issues WHERE ${HELD} AND serial = ?) ` +
      "AND (SELECT COUNT(*) FROM collect_issues WHERE requester = ?) < ? " +
      "AND (SELECT COUNT(*) FROM collect_issues WHERE requester = ? AND free = 1) < ? " +
      "AND NOT EXISTS (SELECT 1 FROM collect_issues WHERE edition_date = ? AND wallet = ? AND (issued_at > ? OR (asset = ? AND serial IS NOT NULL AND landed IS NULL))) " +
      "AND ? = (SELECT MAX(edition_date) FROM editions)",
    ).bind(
      date, reader, asset.address, requester, iso(at), tx, height, serial, free ? 1 : 0,
      date, serial, requester, PER_REQUESTER_ALL, requester, free ? PER_REQUESTER : Number.MAX_SAFE_INTEGER, date, reader, liveSince(at), asset.address, date,
    ).run();
    if (r.meta.changes === 1) return reply(tx, asset.address, serial, free, why(serial, underLimit));
    // Lost to another request of this wallet's: its transaction is the one to hand out.
    const theirs = await live();
    if (theirs) return replay(theirs);
  }
  throw new Refused("The paper is busy. Try again in a minute.");
}
