// Verify an edition in the browser: hash its data and compare the hash with the one written to
// Solana in the edition's memo transaction. The transaction is fetched raw from a public RPC and
// its Ed25519 signature is checked here against the anchor wallet, so the memo and its signer are
// proven by the signature, not taken from the RPC's word.

export const WALLET = "Ec1QPnz1LwWxy1RLVK1uffJgAYXa5hUoCDqtmbZNwv2C"; // the anchor wallet that signs every memo
export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
// Free public RPCs that answer browsers, tried in order. publicnode keeps about a day and a half
// of transactions; Tatum's gateway keeps more. api.mainnet-beta.solana.com refuses browsers.
export const RPCS = ["https://solana-rpc.publicnode.com", "https://solana-mainnet.gateway.tatum.io"];
const RPC_TIMEOUT_MS = 15_000;
const LIST_LIMIT = 1000; // getSignaturesForAddress's most per call
const MAX_OTHERS = 10; // other memos naming the edition that are fetched and checked
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Lowercase hex SHA-256 of some bytes. */
export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function base58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

export function base58decode(text) {
  let n = 0n;
  for (const c of text) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error("not base58");
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const c of text) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** A transaction's wire bytes: its signatures, the signed message, the message's account keys
 * and the text of each memo instruction. Legacy and version 0 messages. */
export function parseTransaction(wire) {
  let at = 0;
  const need = (n) => {
    if (at + n > wire.length) throw new Error("the transaction is cut short");
    const out = wire.subarray(at, at + n);
    at += n;
    return out;
  };
  const shortvec = () => {
    let n = 0;
    for (let shift = 0; ; shift += 7) {
      const b = need(1)[0];
      n |= (b & 0x7f) << shift;
      if (!(b & 0x80)) return n;
      if (shift >= 14) throw new Error("bad length"); // three bytes at most
    }
  };
  const signatures = Array.from({ length: shortvec() }, () => need(64));
  const start = at;
  if (wire[at] & 0x80) need(1); // version prefix
  need(3); // header
  const keys = Array.from({ length: shortvec() }, () => base58encode(need(32)));
  need(32); // recent blockhash
  const memos = [];
  const count = shortvec();
  for (let i = 0; i < count; i++) {
    const program = keys[need(1)[0]];
    need(shortvec()); // account indexes
    const data = need(shortvec());
    if (program !== MEMO_PROGRAM) continue;
    try {
      memos.push(new TextDecoder("utf-8", { fatal: true }).decode(data));
    } catch {
      memos.push(null); // not text, so not an edition memo
    }
  }
  return { signatures, message: wire.subarray(start), keys, memos };
}

/** Whether signature signs message for address; null when this browser has no Ed25519. */
export async function signedBy(signature, message, address) {
  let key;
  try {
    key = await crypto.subtle.importKey("raw", base58decode(address), { name: "Ed25519" }, false, ["verify"]);
  } catch {
    return null;
  }
  return crypto.subtle.verify({ name: "Ed25519" }, key, signature, message);
}

/** What a getTransaction result (encoding base64) proves: the memo, its fee payer, whether the
 * payer's signature is valid and is the one asked for, and what the RPC reports of its outcome. */
export async function anchorOf(result, signature) {
  const [b64, encoding] = result?.transaction ?? [];
  if (encoding !== "base64" || typeof b64 !== "string") throw new Error("the RPC did not return the raw transaction");
  const wire = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const tx = parseTransaction(wire);
  const payer = tx.keys[0] ?? null;
  const first = tx.signatures[0];
  return {
    memo: tx.memos.length === 1 ? tx.memos[0] : null,
    payer,
    asked: !!first && base58encode(first) === signature,
    signed: first && payer ? await signedBy(first, tx.message, payer) : false,
    ok: result.meta?.err === null,
    time: result.blockTime ?? null,
  };
}

const MEMO = /^The Long Tail Times No\. (\d+), (\d{4}-\d{2}-\d{2}), sha256:([0-9a-f]{64})$/;

/** Whether data hashing to hash is the edition the memo anchors: one memo, signed by the anchor
 * wallet in the transaction asked for, reported successful, naming this edition and carrying this
 * hash. others: the wallet's other transactions whose memo names this edition (anchorOf each, or
 * null if they could not all be listed); none signed by the wallet may carry another hash.
 * unproven: nothing else is wrong, but this browser could not check the signature. */
export function verdict(hash, a, edition, others = null) {
  const problems = [];
  if (!a.asked) problems.push("the RPC returned a different transaction");
  if (a.payer !== WALLET) problems.push(`the memo was not paid by the anchor wallet ${WALLET}`);
  if (a.signed === false) problems.push("the transaction's signature does not check");
  if (!a.ok) problems.push("the memo transaction failed");
  const parts = a.memo === null ? null : MEMO.exec(a.memo);
  if (!parts) problems.push("the transaction carries no edition memo");
  else {
    if (parts[1] !== String(edition.number) || parts[2] !== edition.date) problems.push(`the memo is for No. ${parts[1]}, ${parts[2]}`);
    if (parts[3] !== hash) problems.push("the hashes differ");
  }
  const conflict = (o) => {
    const q = o.memo === null ? null : MEMO.exec(o.memo);
    return o.asked && o.payer === WALLET && o.signed !== false && o.ok && q && q[1] === String(edition.number) && q[3] !== parts?.[3];
  };
  if (others?.some(conflict)) problems.push(`the anchor wallet signed another memo for No. ${edition.number} with a different hash`);
  const unproven = problems.length === 0 && a.signed === null;
  return { match: problems.length === 0 && !unproven, unproven, problems };
}

/** One JSON-RPC call, to the first public RPC that answers it. A null result (an RPC without
 * that much history) counts as no answer. */
export async function rpc(method, params, doFetch = fetch) {
  let last = null;
  for (const url of RPCS) {
    try {
      const resp = await doFetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS), // also bounds reading the body
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const body = await resp.json();
      if (resp.ok && body.result != null) return body.result;
      last = new Error(body.error?.message ?? (body.result === null ? "transaction not found" : `HTTP ${resp.status}`));
    } catch (e) {
      last = e;
    }
  }
  throw last ?? new Error("no Solana RPC answered");
}

export const transaction = (signature, doFetch) =>
  rpc("getTransaction", [signature, { encoding: "base64", maxSupportedTransactionVersion: 0, commitment: "confirmed" }], doFetch);

/** The anchor wallet's other transactions whose memo names edition number, each read with
 * anchorOf; null when the list could not be read whole. The address's list also holds
 * transactions others sent to it, so verdict counts only those the wallet signed. A list
 * without the asked transaction is cut short (an RPC's history ends), and one at the limit
 * may be. */
export async function otherAnchors(signature, number, doFetch) {
  try {
    const list = await rpc("getSignaturesForAddress", [WALLET, { limit: LIST_LIMIT, commitment: "confirmed" }], doFetch);
    if (!Array.isArray(list) || list.length >= LIST_LIMIT || !list.some((r) => r.signature === signature)) return null;
    const prefix = `The Long Tail Times No. ${number}, `;
    const named = list.filter((r) => r.err === null && r.signature !== signature && r.memo?.includes(prefix));
    if (named.length > MAX_OTHERS) return null;
    const out = [];
    for (const r of named) out.push(await anchorOf(await transaction(r.signature, doFetch), r.signature));
    return out;
  } catch {
    return null;
  }
}

const short = (h) => `${h.slice(0, 10)}…${h.slice(-6)}`;
const when = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

function init(box) {
  const edition = { number: Number(box.dataset.number), date: box.dataset.date };
  const signature = box.dataset.signature;
  const out = box.querySelector("[data-out]");
  const button = box.querySelector("[data-verify]");
  const input = box.querySelector("[data-file]");
  let anchored = null;
  const say = (lines, state) => {
    out.replaceChildren(...lines.map((l) => Object.assign(document.createElement("p"), { textContent: l })));
    box.dataset.state = state ?? "";
  };
  const anchor = async () => (anchored ??= [await anchorOf(await transaction(signature), signature), await otherAnchors(signature, edition.number)]);
  // One check at a time: both controls are off until it ends, so no result can replace a newer one.
  const check = async (read, what) => {
    button.disabled = input.disabled = true;
    let hash = null;
    try {
      say([`Hashing ${what}…`], "busy");
      hash = await sha256Hex(await read());
      say([`${what[0].toUpperCase()}${what.slice(1)} hashes to ${short(hash)}. Reading the memo from Solana…`], "busy");
      const [a, others] = await anchor();
      const v = verdict(hash, a, edition, others);
      const state = v.match ? "match" : v.unproven ? "unproven" : "mismatch";
      const lines = [{ match: "Match.", unproven: "The hashes agree, but the memo is not proven.", mismatch: "Mismatch." }[state], `SHA-256 of ${what}: ${hash}`];
      if (a.memo) lines.push(`Memo on Solana${a.time ? `, ${when(a.time)}` : ""}: ${a.memo}`);
      lines.push(a.signed === null
        ? `Paid by ${a.payer}. This browser cannot check Ed25519 signatures, so the memo is not proven to come from that wallet.`
        : `Paid and signed by ${a.payer}${a.signed ? "; the signature checks in this browser" : ""}.`);
      if (others === null) lines.push(`The anchor wallet's transactions could not all be listed, so a second memo for No. ${edition.number} was not ruled out.`);
      if (v.problems.length) lines.push(`Problem: ${v.problems.join("; ")}.`);
      say(lines, state);
    } catch (e) {
      const lines = [`Could not finish: ${e instanceof Error ? e.message : String(e)}.`];
      if (hash) lines.push(`SHA-256 of ${what}: ${hash}`, `Compare it by eye with the memo at https://solscan.io/tx/${signature}`);
      say(lines, "error");
    } finally {
      button.disabled = input.disabled = false;
    }
  };
  button.addEventListener("click", () => check(async () => {
    const resp = await fetch(`/edition/${edition.date}.json`, { cache: "no-store" });
    if (!resp.ok) throw new Error(`the edition data did not load (HTTP ${resp.status})`);
    return resp.arrayBuffer();
  }, "the edition data"));
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = ""; // picking the same file again starts a new check
    if (file) check(() => file.arrayBuffer(), `your copy (${file.name})`);
  });
  box.hidden = false;
}

if (typeof document !== "undefined") document.querySelectorAll("[data-anchor]").forEach(init);
