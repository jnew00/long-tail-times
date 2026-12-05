/** Collect this edition (R13) as a Solana Action, the protocol behind Blinks: GET describes the
 * action, POST hands the reader's wallet a mint transaction already signed by the paper, which
 * pays the fees and the rent. The copy is a Metaplex Core asset in the paper's collection, named
 * for the edition, whose metadata (served here) points at the share card and the edition hash.
 * See ../collect/core.ts. */
import type { Db } from "../db/types.ts";
import { COMPUTE_BUDGET_PROGRAM, CORE_PROGRAM, SYSTEM_PROGRAM, assetSigner, computeBudget, compile, createAsset, memo, onCurve, partiallySigned } from "../collect/core.ts";
import { MEMO_PROGRAM, base58decode, rpc, signer } from "../publisher/solana.ts";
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

export const apiPath = (editionDate: string) => `/api/actions/collect/${editionDate}`;
/** The page to send readers to: Dialect's Blink client, which wallets and X also understand. */
export const blinkUrl = (origin: string, editionDate: string) =>
  `https://dial.to/?action=${encodeURIComponent(`solana-action:${origin}${apiPath(editionDate)}`)}`;

export const copyName = (p: Published) => `The Long Tail Times No. ${p.edition.edition_number}`;

/** The action's description, for GET. disabled with a reason when this edition cannot be collected. */
export function describe(p: Published, origin: string, env: CollectEnv) {
  const e = p.edition;
  const why = !collecting(env) ? "Collecting is not open yet." : !p.signature ? "This edition is not anchored on Solana yet." : null;
  return {
    type: "action",
    icon: `${origin}/edition/${e.edition_date}/card.png`,
    title: copyName(p),
    description: `The front page for ${longDate(e.edition_date)}, built from the names of ${e.numbers.tokens_seen.toLocaleString("en-US")} Solana tokens launched on ` +
      `${longDate(e.covers)}, as a collectible in your wallet. It carries the edition's SHA-256. The paper pays the fees.`,
    label: "Collect, free",
    ...(why ? { disabled: true, error: { message: why } } : {}),
  };
}

/** The copy's metadata, in the Metaplex JSON standard. */
export function metadata(p: Published, origin: string) {
  const e = p.edition;
  const card = `${origin}/edition/${e.edition_date}/card.png`;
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

export const DEFAULT_DAILY_CAP = 50;
export const PER_REQUESTER = 10; // issues per requester per UTC day
// A blockhash stays valid for 150 blocks, at least 60 seconds. For 45 seconds after a transaction
// is signed the same one is handed out again; after that a new one is signed and counted.
export const LIVE_MS = 45_000;
const ASSET_ATTEMPTS = 3;

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** The daily cap from its setting; null when the setting is not a whole number, so nothing is issued. */
export function dailyCap(env: CollectEnv): number | null {
  const raw = env.COLLECT_DAILY_CAP ?? String(DEFAULT_DAILY_CAP);
  return /^\d{1,6}$/.test(raw.trim()) ? Number(raw.trim()) : null;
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

/** Who asked, for the per-requester limit: a hash of their IP address and the day, not the address itself. */
async function requesterOf(ip: string, day: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${ip} ${day}`));
  return [...new Uint8Array(d)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** POST: the mint transaction for wallet's copy of this edition, signed by the paper as fee
 * payer, collection authority and the copy's own key, for the wallet to sign and send. Each
 * newly signed transaction counts against the daily cap and the requester's limit, reserved in
 * one statement; within LIVE_MS the same transaction is handed out again instead. */
export async function mintTransaction(p: Published, account: unknown, origin: string, env: CollectEnv, db: Db, ip: string, clock = () => new Date()) {
  if (!collecting(env)) throw new Refused("Collecting is not open yet.");
  if (!p.signature) throw new Refused("This edition is not anchored on Solana yet.");
  const cap = dailyCap(env);
  if (cap === null) throw new Refused("Collecting is paused.");
  const payer = await signer(env.COLLECT_SECRET_KEY!);
  const reader = wallet(account);
  // Not one of the transaction's own accounts, which would leave the paper as its only signer.
  const own = [payer.address, env.COLLECT_COLLECTION, CORE_PROGRAM, SYSTEM_PROGRAM, COMPUTE_BUDGET_PROGRAM, MEMO_PROGRAM];
  if (reader === null || own.includes(reader)) throw new Refused("That is not a Solana wallet address.");
  const date = p.edition.edition_date;
  const n = p.edition.edition_number;
  const reply = (tx: string, asset: string) => ({
    type: "transaction", transaction: tx, message: `Your copy of No. ${n} will be ${asset}. The Long Tail Times pays the fees.`,
  });
  const liveSince = (t: Date) => iso(new Date(t.getTime() - LIVE_MS));

  const live = await db.prepare("SELECT tx, asset FROM collect_issues WHERE edition_date = ? AND wallet = ? AND issued_at > ? ORDER BY issued_at DESC LIMIT 1")
    .bind(date, reader, liveSince(clock())).first<{ tx: string; asset: string }>();
  if (live) return reply(live.tx, live.asset);

  // The cheap refusals first, before any call to the RPC.
  const count = async (sql: string, ...args: string[]) => (await db.prepare(sql).bind(...args).first<{ n: number }>())?.n ?? 0;
  const dayOf = (t: Date) => `${iso(t).slice(0, 10)}T00:00:00Z`;
  if ((await count("SELECT COUNT(*) AS n FROM collect_issues WHERE issued_at >= ?", dayOf(clock()))) >= cap) {
    throw new Refused("Today's free copies are all taken. Try again after midnight UTC.");
  }
  if ((await count("SELECT COUNT(*) AS n FROM collect_issues WHERE requester = ?", await requesterOf(ip, dayOf(clock())))) >= PER_REQUESTER) {
    throw new Refused("That is enough copies from here for today. Try again after midnight UTC.");
  }
  if (env.COLLECT_RPC_LIMIT && !(await env.COLLECT_RPC_LIMIT.limit({ key: "rpc" })).success) {
    throw new Refused("The paper is busy. Try again in a minute.");
  }

  // Already collected: a Core asset at any address this copy can have, or was issued at before
  // (the payer may have changed). Otherwise the first of its addresses with no account.
  const candidates = await Promise.all(Array.from({ length: ASSET_ATTEMPTS }, (_, i) => assetSigner(env.COLLECT_SECRET_KEY!, date, reader, i)));
  const { results: before } = await db.prepare("SELECT DISTINCT asset FROM collect_issues WHERE edition_date = ? AND wallet = ?")
    .bind(date, reader).all<{ asset: string }>();
  const addresses = [...new Set([...candidates.map((a) => a.address), ...before.map((r) => r.asset)])];
  const call = rpc(env.SOLANA_RPC!);
  const { value: accounts } = (await call("getMultipleAccounts", [addresses, { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: 0 } }])) as
    { value: ({ owner: string } | null)[] };
  if (accounts.some((a) => a?.owner === CORE_PROGRAM)) throw new Refused(`This wallet already holds its copy of No. ${n}.`);
  const asset = candidates.find((a, i) => !accounts[i] && a.address !== reader);
  if (!asset) throw new Refused("Other accounts already sit at this copy's addresses, so it cannot be minted.");

  const { value } = (await call("getLatestBlockhash", [{ commitment: "confirmed" }])) as { value: { blockhash: string } };
  const { message, signers } = compile(payer.address, [
    ...computeBudget(COMPUTE_UNITS, MICRO_LAMPORTS),
    createAsset({
      asset: asset.address, collection: env.COLLECT_COLLECTION!, authority: payer.address, payer: payer.address, owner: reader,
      name: copyName(p), uri: `${origin}/edition/${date}/collect.json`,
    }),
    memo(`Collected The Long Tail Times No. ${n}, ${date}`, reader),
  ], value.blockhash);
  const tx = btoa(String.fromCharCode(...(await partiallySigned(message, signers, [payer, asset]))));
  // The reservation, in one statement so two requests cannot both take the last place, and on
  // the clock at this moment so it counts against the day the signature is handed out. A
  // signed transaction leaves the Worker only if its row was written.
  const at = clock();
  const requester = await requesterOf(ip, dayOf(at));
  const r = await db.prepare(
    "INSERT INTO collect_issues (edition_date, wallet, asset, requester, issued_at, tx) SELECT ?,?,?,?,?,? " +
    "WHERE (SELECT COUNT(*) FROM collect_issues WHERE issued_at >= ?) < ? " +
    "AND (SELECT COUNT(*) FROM collect_issues WHERE requester = ?) < ? " +
    "AND NOT EXISTS (SELECT 1 FROM collect_issues WHERE edition_date = ? AND wallet = ? AND issued_at > ?)",
  ).bind(date, reader, asset.address, requester, iso(at), tx, dayOf(at), cap, requester, PER_REQUESTER, date, reader, liveSince(at)).run();
  if (r.meta.changes !== 1) throw new Refused("Today's free copies are all taken, or this copy was just handed out. Try again in a minute.");
  return reply(tx, asset.address);
}
