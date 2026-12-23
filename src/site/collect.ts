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
  SITE_ORIGIN?: string; // the origin written into a copy's onchain URI, whatever host the request came to; the request's own where unset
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

// What a copy costs whoever pays: 0.00307 SOL for No. 3, of which 0.0015 is the Metaplex
// protocol's fee for making a Core asset, 0.00155 the account's rent and the rest the network fee.
export const COPY_COST = "about 0.003 SOL";
export const COPY_LAMPORTS = 3_100_000;
const COSTS = "Solana's storage rent and network fee, and the Metaplex protocol's fee for making the asset";

/** The action's description, for GET, with the free copies left. disabled with a reason when
 * this edition cannot be collected. closed: the copies that landed, once a later edition is out.
 * mine: whether this requester still has a free offer today. */
export function describe(p: Published, origin: string, env: CollectEnv, left: number, funded = true, closed: { copies: number; pending: number } | null = null, mine = true) {
  const e = p.edition;
  const n = e.edition_number;
  const why = closed ? `No. ${n} is closed: an edition can be collected only until the next one is published. ${closed.copies === 1 ? "1 copy was" : `${closed.copies.toLocaleString("en-US")} copies were`} collected.${closed.pending ? ` ${closed.pending} more ${closed.pending === 1 ? "is" : "are"} still being checked on Solana.` : ""}`
    : !collecting(env) ? "Collecting has closed."
    : !p.signature ? "This edition is not anchored on Solana yet."
    : null;
  const cap = dailyCap(env) ?? 0;
  const own = `you pay ${COPY_COST}: ${COSTS}. None of it goes to the paper, which never charges for a copy.`;
  const numbered = `Copies are numbered, and No. ${n} can be collected only until the next edition is published. Copies 1 to ${FIRST_PRINTING} are its first printing.`;
  const terms = closed || !collecting(env) ? ""
    : cap <= 0 ? `${numbered} To collect, ${own}`
    : !funded ? `${numbered} The paper pays for the first ${cap} copies, but its wallet cannot pay right now, so ${own}`
    : !mine ? `${numbered} The paper pays for the first ${cap} copies, at most ${PER_REQUESTER} a day from one network, and this network has had its offers today, so ${own}`
    : `${numbered} The paper pays for the first ${cap} copies, at most ${PER_REQUESTER} a day from one network: ${left} left. After that ${own}`;
  const resale = closed || !collecting(env) ? "" : ` If a copy is sold on, the collection asks for ${ROYALTY_PERCENT}% of the sale, paid to the wallet that funds free copies.`;
  return {
    type: "action",
    icon: `${origin}/edition/${e.edition_date}/collect.png`,
    title: copyName(p),
    description: `The front page for ${longDate(e.edition_date)}, built from the names of ${e.numbers.tokens_seen.toLocaleString("en-US")} Solana tokens launched on ` +
      `${longDate(e.covers)}, as a collectible in your wallet. It carries the edition's SHA-256. ${terms}${resale}`.trim(),
    label: left > 0 && funded && mine ? "Collect, free" : "Collect, protocol fees only",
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
 * the chain: landed where a Core account sits at the copy's address (a burned copy keeps its
 * account, one byte long), released where none does (the transaction failed or was never sent).
 * An address has one open reservation at a time and only the paper can sign for it, so an
 * account there is that reservation's copy. A released reservation gives its number back. `limited`: ask the RPC limit first.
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
    "SELECT rowid AS id, asset, last_valid_height AS last FROM collect_issues " +
    "WHERE landed IS NULL AND last_valid_height IS NOT NULL AND issued_at <= ? ORDER BY issued_at LIMIT ?",
  ).bind(iso(new Date(now.getTime() - SETTLE_AFTER_MS)), SETTLE_BATCH)
    .all<{ id: number; asset: string; last: number }>();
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
  const assets = [...new Set(expired.map((r) => r.asset))].slice(0, 100); // getMultipleAccounts takes 100
  const { context, value } = (await call("getMultipleAccounts", [assets, { encoding: "base64", commitment: "finalized", dataSlice: { offset: 0, length: 0 } }])) as
    { context?: { slot?: unknown }; value?: unknown };
  // Answered by a node that has not reached that slot: a copy it does not show proves nothing.
  if (typeof context?.slot !== "number" || context.slot < tip.absoluteSlot) return;
  // An answer that is not an account or null for each address settles nothing.
  if (!Array.isArray(value) || value.length !== assets.length) return;
  if (!value.every((v) => v === null || (typeof v === "object" && typeof (v as { owner?: unknown }).owner === "string"))) return;
  const made = new Set(assets.filter((_, i) => (value[i] as { owner: string } | null)?.owner === CORE_PROGRAM));
  const asked = expired.filter((r) => assets.includes(r.asset));
  const landed = asked.filter((r) => made.has(r.asset)).map((r) => r.id);
  await db.prepare("UPDATE collect_issues SET landed = (rowid IN (SELECT value FROM json_each(?))) WHERE landed IS NULL AND last_valid_height < ? AND rowid IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(landed), height, JSON.stringify(asked.map((r) => r.id))).run();
}

/** The copies of an edition the paper still pays for: its setting less the reservations that
 * hold a number within it, after settling, so one that was never sent does not keep its number. */
export async function freeLeft(env: CollectEnv, db: Db, editionDate: string, now = new Date()): Promise<number> {
  const cap = dailyCap(env) ?? 0;
  if (cap === 0) return 0;
  await settle(env, db, now);
  const held = await db.prepare("SELECT COUNT(*) AS n FROM collect_issues WHERE edition_date = ? AND serial <= ? AND landed IS NOT 0").bind(editionDate, cap).first<{ n: number }>();
  return Math.max(0, cap - (held?.n ?? 0));
}

/** The copies of an edition that landed, settled first, and the reservations not yet settled:
 * the figures a closed edition shows. Copies, not rows: before numbering one copy could have two. */
export async function copiesOf(env: CollectEnv, db: Db, editionDate: string, now = new Date()): Promise<{ copies: number; pending: number }> {
  await settle(env, db, now);
  const r = await db.prepare(
    "SELECT COUNT(DISTINCT CASE WHEN landed = 1 THEN asset END) AS copies, " +
    "COUNT(DISTINCT CASE WHEN landed IS NULL AND asset NOT IN (SELECT asset FROM collect_issues WHERE edition_date = ? AND landed = 1) THEN asset END) AS pending " +
    "FROM collect_issues WHERE edition_date = ?",
  ).bind(editionDate, editionDate).first<{ copies: number; pending: number }>();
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

/** Whether a balance covers one more copy: what the paper has already offered to pay for, and
 * may yet be charged, comes off it first. A paid copy that has landed but is not yet settled
 * is taken off twice, so near the floor this errs toward the reader paying. */
async function affords(db: Db, lamports: number): Promise<boolean> {
  const offers = await db.prepare("SELECT COUNT(*) AS n FROM collect_issues WHERE free = 1 AND landed IS NULL").first<{ n: number }>();
  return lamports - (offers?.n ?? 0) * COPY_LAMPORTS >= PAYER_FLOOR_LAMPORTS;
}

/** Whether the paper's wallet can pay for a copy now, by the rule the mint itself uses. */
export async function funded(env: CollectEnv, db: Db, now = Date.now()): Promise<boolean> {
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
  return affords(db, balance.lamports);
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

/** Whether a requester (see network) still has one of the day's free offers. */
export async function eligible(db: Db, ip: string, now = new Date()): Promise<boolean> {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM collect_issues WHERE requester = ? AND free = 1").bind(await requesterOf(ip, dayOf(now))).first<{ n: number }>();
  return (r?.n ?? 0) < PER_REQUESTER;
}

const MAX_SERIAL = 9_999_999; // as many digits as the copy's own page accepts

/** POST: the mint transaction for wallet's copy of this edition, signed by the paper as
 * collection authority and with the copy's own key, for the wallet to sign and send. Only the
 * latest edition can be collected: once a later one is published no transaction is handed out,
 * though one handed out just before can still land while its blockhash lasts, about a minute.
 *
 * A reservation is one row and one transaction. It holds the copy's number, the lowest free one
 * in its edition, from the statement that writes the row until it is settled. A wallet has one
 * open reservation of an edition at a time: within LIVE_MS the same transaction is handed out
 * again, and after that the wallet waits until the row is settled, so no second transaction is
 * ever signed for a number that one can still take.
 *
 * While the number is within the copies the paper pays for, the requester within their limit
 * and the paper's wallet able to, the paper is the fee payer and pays the rent. Otherwise the
 * reader's wallet pays, and the paper's key signs only as a read-only authority, so it spends
 * nothing. */
export async function mintTransaction(p: Published, account: unknown, origin: string, env: CollectEnv, db: Db, ip: string, clock = () => new Date()) {
  if (!collecting(env)) throw new Refused("Collecting has closed.");
  const date = p.edition.edition_date;
  const n = p.edition.edition_number;
  const CLOSED = `No. ${n} is closed: an edition can be collected only until the next one is published.`;
  if (!(await isLatest(db, date))) throw new Refused(CLOSED);
  if (!p.signature) throw new Refused("This edition is not anchored on Solana yet.");
  const cap = dailyCap(env) ?? 0;
  const payer = await signer(env.COLLECT_SECRET_KEY!);
  const reader = wallet(account);
  // Not one of the transaction's own accounts, which would leave the paper as its only signer.
  const own = [payer.address, env.COLLECT_COLLECTION, CORE_PROGRAM, SYSTEM_PROGRAM, COMPUTE_BUDGET_PROGRAM, MEMO_PROGRAM];
  if (reader === null || own.includes(reader)) throw new Refused("That is not a Solana wallet address.");
  const TAKEN = cap > 0 ? "The paper's free copies of this edition are taken." : "";
  const reply = (tx: string, asset: string, serial: number | null, free: boolean, why: string) => {
    const copy = serial ? `Your copy of No. ${n} is number ${serial}, of the ${printing(serial)} printing: ${asset}.` : `Your copy of No. ${n} will be ${asset}.`;
    return {
      type: "transaction", transaction: tx,
      message: free
        ? `${copy} The Long Tail Times pays the fees.`
        : `${why} ${copy} Your wallet pays ${COPY_COST}, to Solana and the Metaplex protocol; the paper charges nothing.`.trim(),
    };
  };

  // This wallet's open reservation of this edition, if any: its transaction again while that
  // can still be signed in time, then nothing until the row is settled.
  type Open = { tx: string; asset: string; serial: number | null; free: number; issued_at: string };
  // Read with the edition still the latest, so none is handed out once a later one is published.
  const reserved = () => db.prepare(
    "SELECT tx, asset, serial, free, issued_at FROM collect_issues WHERE edition_date = ? AND wallet = ? AND landed IS NULL " +
    "AND edition_date = (SELECT MAX(edition_date) FROM editions) ORDER BY issued_at DESC LIMIT 1",
  ).bind(date, reader).first<Open>();
  // Why a transaction handed out before was not free is not said again: it may no longer be so.
  const again = (r: Open) => reply(r.tx, r.asset, r.serial, r.free === 1, "");
  const waiting = (r: Open) => new Refused(`${r.serial ? `Number ${r.serial}` : "A copy"} is already reserved for this wallet. If its transaction was not sent, try again in about a minute.`);
  const start = clock();
  const open = await reserved();
  if (open) {
    const age = start.getTime() - Date.parse(open.issued_at);
    if (age < LIVE_MS) return again(open);
    if (age < SETTLE_AFTER_MS) throw waiting(open); // too young to settle: no need to ask the chain
  }
  // A requester at their limit is refused before any lookup is spent on them.
  const count = (requester: string) => db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(free), 0) AS free FROM collect_issues WHERE requester = ?").bind(requester).first<{ n: number; free: number }>();
  const LIMIT = "Too many copies were requested from this network today. Try again tomorrow.";
  if (((await count(await requesterOf(ip, dayOf(start))))?.n ?? 0) >= PER_REQUESTER_ALL) throw new Refused(LIMIT);

  if (env.COLLECT_RPC_LIMIT && !(await env.COLLECT_RPC_LIMIT.limit({ key: "rpc" })).success) {
    throw new Refused("The paper is busy. Try again in a minute.");
  }
  // Reservations that were never sent give their numbers back first, so the lowest free number
  // is the next one. They still count against their requester, so a requester who never sends
  // gets three free offers in a day, not three at a time.
  await settle(env, db, start, false);
  if (open) {
    const still = await reserved();
    if (still) throw waiting(still);
  }

  // Already collected: a Core asset at any address this copy can have, or was issued at before
  // (the payer may have changed). Otherwise the first of its addresses with no account. The
  // paper's own account rides along, last, for its balance.
  const candidates = await Promise.all(Array.from({ length: ASSET_ATTEMPTS }, (_, i) => assetSigner(env.COLLECT_SECRET_KEY!, date, reader, i)));
  const { results: before } = await db.prepare("SELECT DISTINCT asset FROM collect_issues WHERE edition_date = ? AND wallet = ?")
    .bind(date, reader).all<{ asset: string }>();
  const addresses = [...new Set([...candidates.map((a) => a.address), ...before.map((r) => r.asset)]), payer.address];
  // An RPC's own error text can repeat its URL, which carries a key: it goes no further than here.
  const ask = rpc(env.SOLANA_RPC!);
  const call = async (method: string, params: unknown[]) => {
    try {
      return await ask(method, params);
    } catch {
      throw new Error(`${method} failed`);
    }
  };
  const { value: accounts } = (await call("getMultipleAccounts", [addresses, { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: 0 } }])) as
    { value: ({ owner: string; lamports?: number } | null)[] };
  if (!Array.isArray(accounts) || accounts.length !== addresses.length) throw new Error("accounts not read");
  if (accounts.some((a) => a?.owner === CORE_PROGRAM)) throw new Refused(`This wallet has already collected its copy of No. ${n}.`);
  const asset = candidates.find((a, i) => !accounts[i] && a.address !== reader);
  if (!asset) throw new Refused("Other accounts already sit at this copy's addresses, so it cannot be minted.");
  balance = { at: Date.now(), lamports: accounts[addresses.length - 1]?.lamports ?? 0 };
  const canPay = await affords(db, balance.lamports);

  const { value } = (await call("getLatestBlockhash", [{ commitment: "confirmed" }])) as { value: { blockhash: string; lastValidBlockHeight?: unknown } };
  // Without the height its blockhash lasts to, a reservation could never be settled, and would hold its number for good.
  if (!Number.isSafeInteger(value?.lastValidBlockHeight)) throw new Error("no last valid block height");
  const height = value.lastValidBlockHeight as number;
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

  // The reservation, in one statement, so that two requests cannot take one number, a requester
  // cannot pass their limits, a wallet cannot have two open at once and a closed edition gets
  // none; and on the clock at this moment, so it counts against the day the signature is handed
  // out. A signed transaction leaves the Worker only if its row was written. A request that
  // loses its number to another takes the next.
  for (let attempt = 0; attempt < 5; attempt++) {
    const at = clock();
    const requester = await requesterOf(ip, dayOf(at));
    const mine = await count(requester);
    if ((mine?.n ?? 0) >= PER_REQUESTER_ALL) throw new Refused(LIMIT);
    const underLimit = (mine?.free ?? 0) < PER_REQUESTER;
    const serial = await lowest();
    if (serial > MAX_SERIAL) throw new Refused(`No more copies of No. ${n} can be made.`);
    const free = serial <= cap && underLimit && canPay;
    const tx = await mint(free ? payer.address : reader, serial);
    const r = await db.prepare(
      "INSERT OR IGNORE INTO collect_issues (edition_date, wallet, asset, requester, issued_at, tx, last_valid_height, serial, free) SELECT ?,?,?,?,?,?,?,?,? " +
      `WHERE NOT EXISTS (SELECT 1 FROM collect_issues WHERE ${HELD} AND serial = ?) ` +
      "AND (SELECT COUNT(*) FROM collect_issues WHERE requester = ?) < ? " +
      "AND (? = 0 OR (SELECT COUNT(*) FROM collect_issues WHERE requester = ? AND free = 1) < ?) " +
      "AND NOT EXISTS (SELECT 1 FROM collect_issues WHERE edition_date = ? AND wallet = ? AND landed IS NULL) " +
      "AND ? = (SELECT MAX(edition_date) FROM editions)",
    ).bind(
      date, reader, asset.address, requester, iso(at), tx, height, serial, free ? 1 : 0,
      date, serial,
      requester, PER_REQUESTER_ALL,
      free ? 1 : 0, requester, PER_REQUESTER,
      date, reader,
      date,
    ).run();
    if (r.meta.changes === 1) {
      const why = serial > cap ? TAKEN
        : !underLimit ? `The paper offers ${PER_REQUESTER} free copies a day to one network, and this one has had them.`
        : "The paper cannot pay for copies right now.";
      return reply(tx, asset.address, serial, free, why);
    }
    // Not written. Another request of this wallet's got there first: its transaction is the one.
    const theirs = await reserved();
    if (theirs) return again(theirs);
    if (!(await isLatest(db, date))) throw new Refused(CLOSED);
  }
  throw new Refused("The paper is busy. Try again in a minute.");
}
