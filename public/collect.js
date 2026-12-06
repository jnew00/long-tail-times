// Collect this edition: the paper's Solana Action (POST /api/actions/collect/DATE) prepares the
// copy's transaction, already signed by the paper; the reader's wallet adds its signature and
// sends it. Wallets are found through the Wallet Standard, which Phantom, Solflare, Backpack and
// others announce to the page, in their extensions and in their apps' browsers.
import { RPCS, base58encode } from "/verify.js";

const CHAIN = "solana:mainnet";
const CONNECT = "standard:connect";
const SIGN_AND_SEND = "solana:signAndSendTransaction";
const SIGN = "solana:signTransaction";
const WAIT_MS = 1500; // how long wallets have to announce themselves before "no wallet" shows
const CONFIRM_TRIES = 20; // status checks, 3 seconds apart

const usable = (w) => (w.chains ?? []).includes(CHAIN) && w.features?.[CONNECT] && (w.features[SIGN_AND_SEND] || w.features[SIGN]);

async function rpc(method, params) {
  let last;
  for (const url of RPCS) {
    try {
      const resp = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const body = await resp.json();
      if (body.error) throw new Error(body.error.message ?? "the RPC refused the request");
      return body.result;
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

const bytesToBase64 = (bytes) => btoa(String.fromCharCode(...bytes));

/** The transaction's id when the paper pays: its signature is the first and is already there.
 * When the reader pays, the first signature is theirs and is still empty. */
function paperSignature(transaction) {
  const first = transaction.subarray(1, 65);
  return transaction[0] >= 1 && first.length === 64 && first.some((b) => b !== 0) ? base58encode(first) : null;
}

/** Wallets throw Errors, strings and plain { code, message } objects. */
const reason = (e) => (typeof e === "string" ? e : e?.message ?? e?.error?.message ?? "the wallet gave no reason");

/** "landed", "failed", or "pending" after `tries` checks 3 seconds apart. */
/** The copy's address: the transaction's second account, whoever pays. */
function copyAddress(transaction) {
  const at = 1 + 64 * transaction[0] + 3 + 1 + 32;
  return transaction[0] >= 1 && transaction.length >= at + 32 ? base58encode(transaction.subarray(at, at + 32)) : null;
}

const CORE_PROGRAM = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";

/** Whether the copy exists on Solana, asked a few times: its account is there once a mint has landed. */
async function made(address, tries) {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const owner = await rpc("getAccountInfo", [address, { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: 0 } }])
      .then((r) => r?.value?.owner).catch(() => null);
    if (owner === CORE_PROGRAM) return true;
  }
  return false;
}

async function outcome(signature, tries) {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const status = await rpc("getSignatureStatuses", [[signature]]).then((r) => r?.value?.[0]).catch(() => null);
    if (status?.err) return "failed";
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return "landed";
  }
  return "pending";
}

function init(box) {
  const date = box.dataset.date;
  const list = box.querySelector("[data-wallets]");
  const none = box.querySelector("[data-none]");
  const out = box.querySelector("[data-out]");
  const seen = new Set();

  const say = (lines, state = "") => {
    out.replaceChildren(...lines.filter(Boolean).map((l) => {
      const p = document.createElement("p");
      p.append(l);
      return p;
    }));
    box.dataset.state = state;
  };
  const busy = (on) => list.querySelectorAll("button").forEach((b) => { b.disabled = on; });
  const txLink = (signature) => {
    const a = document.createElement("a");
    a.href = `https://solscan.io/tx/${signature}`;
    a.rel = "noopener";
    a.textContent = `See the transaction on Solscan (${signature.slice(0, 8)}…)`;
    return a;
  };

  async function collect(w) {
    busy(true);
    let asked = null; // the paper-paid transaction's id, once the wallet has been asked to sign it
    let copy = null; // the copy's address, from then on
    let note;
    try {
      say([`Connecting to ${w.name}…`]);
      const { accounts } = await w.features[CONNECT].connect();
      const account = accounts.find((a) => (a.chains ?? [CHAIN]).includes(CHAIN));
      if (!account) throw new Error(`${w.name} shared no Solana account`);

      say(["Preparing your copy…"]);
      const resp = await fetch(`/api/actions/collect/${date}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account: account.address }),
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok || typeof body.transaction !== "string") throw new Error(body.message ?? `the paper answered HTTP ${resp.status}`);

      say([body.message, `Approve the transaction in ${w.name}.`]);
      const transaction = Uint8Array.from(atob(body.transaction), (c) => c.charCodeAt(0));
      note = body.message;
      asked = paperSignature(transaction);
      copy = copyAddress(transaction);
      let signature;
      if (w.features[SIGN_AND_SEND]) {
        const [r] = await w.features[SIGN_AND_SEND].signAndSendTransaction({ account, transaction, chain: CHAIN });
        signature = base58encode(r.signature);
      } else {
        const [r] = await w.features[SIGN].signTransaction({ account, transaction, chain: CHAIN });
        signature = await rpc("sendTransaction", [bytesToBase64(r.signedTransaction), { encoding: "base64" }]);
      }

      say(["Sent. Waiting for Solana to confirm…", body.message, txLink(signature)], "sent");
      asked = null; // from here the signature in hand is the one to report
      const result = await outcome(signature, CONFIRM_TRIES);
      if (result === "failed") throw Object.assign(new Error("Solana rejected the transaction"), { signature });
      if (result === "landed") say(["Collected. The copy is in your wallet.", body.message, txLink(signature)], "done");
      else say(["Sent, but not confirmed yet. Check the transaction in a minute.", body.message, txLink(signature)], "sent");
    } catch (e) {
      // Declined in the wallet: nothing was sent, so there is nothing to look for.
      if (e?.code === 4001 || /reject|declin|denied|cancel/i.test(reason(e))) {
        say([`Not collected: ${reason(e).replace(/\.$/, "")}.`], "error");
        return;
      }
      // A wallet can report any other error for a transaction it did send, so the chain is asked before the reader
      // is told: for the paper-paid transaction by its id, and for either kind by the copy's own account.
      if (asked || copy) say(["Checking whether the transaction was sent…"]);
      if (asked && (await outcome(asked, 5)) === "landed") {
        say(["Collected. The copy is in your wallet.", note, txLink(asked)], "done");
        return;
      }
      if (copy && (await made(copy, asked ? 1 : 5))) {
        say(["Collected. The copy is in your wallet.", note], "done");
        return;
      }
      // Not seen is not the same as not sent: a transaction the wallet did send can still land for about a minute.
      say([
        `Not collected so far: ${reason(e).replace(/\.$/, "")}.`,
        copy ? "If your wallet did send the transaction, the copy can still arrive within a minute; check your wallet before trying again." : null,
        e?.signature ? txLink(e.signature) : null,
      ], "error");
    } finally {
      busy(false);
    }
  }

  const add = (w) => {
    if (seen.has(w) || !usable(w)) return;
    seen.add(w);
    const b = document.createElement("button");
    b.type = "button";
    if (typeof w.icon === "string" && w.icon.startsWith("data:image/")) {
      const img = document.createElement("img");
      img.src = w.icon;
      img.alt = "";
      b.append(img);
    }
    b.append(`${box.dataset.label} ${w.name}`);
    b.addEventListener("click", () => collect(w));
    list.append(b);
    none.hidden = true;
  };

  // The Wallet Standard handshake, as @wallet-standard/app does it: wallets loaded before this
  // script answer app-ready; wallets loaded after announce themselves with register-wallet.
  const api = Object.freeze({ register: (...wallets) => (wallets.forEach(add), () => {}) });
  window.addEventListener("wallet-standard:register-wallet", (e) => e.detail?.(api));
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  setTimeout(() => { if (!seen.size) none.hidden = false; }, WAIT_MS);
  box.hidden = false;
}

if (typeof document !== "undefined") document.querySelectorAll("[data-collect]").forEach(init);
