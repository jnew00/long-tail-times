// Verify an edition in the browser: hash its data and compare the hash with the one written to
// Solana in the edition's memo transaction. Everything shown comes from the data file and from a
// public Solana RPC, never from this page's own text.

export const WALLET = "Ec1QPnz1LwWxy1RLVK1uffJgAYXa5hUoCDqtmbZNwv2C"; // the anchor wallet that pays every memo
export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
// Free public RPCs that answer browsers. api.mainnet-beta.solana.com refuses them (checked 5 Dec 2026).
export const RPCS = ["https://solana-rpc.publicnode.com"];
const RPC_TIMEOUT_MS = 15_000;

/** Lowercase hex SHA-256 of some bytes. */
export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The memo, fee payer, success and time of a transaction as getTransaction returns it with
 * encoding jsonParsed; null when it is not a memo transaction. */
export function memoOf(tx) {
  const message = tx?.transaction?.message;
  const keys = message?.accountKeys ?? [];
  const payer = typeof keys[0] === "string" ? keys[0] : keys[0]?.pubkey;
  const ix = (message?.instructions ?? []).find((i) => i.programId === MEMO_PROGRAM);
  if (!ix || typeof ix.parsed !== "string") return null;
  return { memo: ix.parsed, payer: payer ?? null, ok: tx.meta?.err === null, time: tx.blockTime ?? null };
}

const MEMO = /^The Long Tail Times No\. (\d+), (\d{4}-\d{2}-\d{2}), sha256:([0-9a-f]{64})$/;

/** Whether data hashing to hash is the edition the memo anchors: the memo must come from the
 * anchor wallet, in a transaction that succeeded, name this edition and carry this hash. */
export function verdict(hash, m, edition) {
  if (!m) return { match: false, problems: ["the transaction carries no memo"] };
  const problems = [];
  const parts = MEMO.exec(m.memo);
  if (m.payer !== WALLET) problems.push(`the memo was not paid by the anchor wallet ${WALLET}`);
  if (!m.ok) problems.push("the memo transaction failed");
  if (!parts) problems.push("the memo is not an edition's memo");
  else {
    if (parts[1] !== String(edition.number) || parts[2] !== edition.date) problems.push(`the memo is for No. ${parts[1]}, ${parts[2]}`);
    if (parts[3] !== hash) problems.push("the hashes differ");
  }
  return { match: problems.length === 0, memoHash: parts?.[3] ?? null, problems };
}

/** The transaction from the first public RPC that answers. */
export async function transaction(signature, doFetch = fetch) {
  let last = null;
  for (const url of RPCS) {
    try {
      const resp = await doFetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS), // also bounds reading the body
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "getTransaction",
          params: [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }],
        }),
      });
      const body = await resp.json();
      if (resp.ok && body.result) return body.result;
      last = new Error(body.error?.message ?? (body.result === null ? "transaction not found" : `HTTP ${resp.status}`));
    } catch (e) {
      last = e;
    }
  }
  throw last ?? new Error("no Solana RPC answered");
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
  const memo = async () => (anchored ??= memoOf(await transaction(signature)));
  // One check at a time: both controls are off until it ends, so no result can replace a newer one.
  const check = async (read, what) => {
    button.disabled = input.disabled = true;
    let hash = null;
    try {
      say([`Hashing ${what}…`], "busy");
      hash = await sha256Hex(await read());
      say([`${what[0].toUpperCase()}${what.slice(1)} hashes to ${short(hash)}. Reading the memo from Solana…`], "busy");
      const m = await memo();
      const v = verdict(hash, m, edition);
      const lines = [v.match ? "Match." : "Mismatch.", `SHA-256 of ${what}: ${hash}`];
      if (m) lines.push(`Memo on Solana${m.time ? `, ${when(m.time)}` : ""}: ${m.memo}`, `Paid by ${m.payer}`);
      if (!v.match) lines.push(`Problem: ${v.problems.join("; ")}.`);
      say(lines, v.match ? "match" : "mismatch");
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
