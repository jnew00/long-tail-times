/** Anchor an edition on Solana: one memo transaction carrying its SHA-256, signed with
 * WebCrypto's Ed25519 (Workers and Node both have it), sent over JSON-RPC. */

export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
// PKCS#8 wrapping for a raw 32-byte Ed25519 seed (RFC 8410).
const PKCS8_PREFIX = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);

export function base58encode(bytes: Uint8Array): string {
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

export function base58decode(text: string): Uint8Array {
  let n = 0n;
  for (const c of text) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error("not base58");
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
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

/** Solana's compact-u16 length prefix. */
export function shortvec(n: number): number[] {
  const out: number[] = [];
  for (;;) {
    const b = n & 0x7f;
    n >>= 7;
    if (n === 0) return [...out, b];
    out.push(b | 0x80);
  }
}

export interface Signer {
  address: string;
  publicKey: Uint8Array;
  sign(message: Uint8Array): Promise<Uint8Array>;
}

/** A signer from a Solana secret key: base58 of the 32-byte seed and 32-byte public key. */
export async function signer(secretKey: string): Promise<Signer> {
  const raw = base58decode(secretKey.trim());
  if (raw.length !== 64) throw new Error("a Solana secret key is 64 bytes");
  const pkcs8 = new Uint8Array(PKCS8_PREFIX.length + 32);
  pkcs8.set(PKCS8_PREFIX);
  pkcs8.set(raw.subarray(0, 32), PKCS8_PREFIX.length);
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
  const publicKey = raw.slice(32);
  return {
    address: base58encode(publicKey),
    publicKey,
    sign: async (m) => new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, new Uint8Array(m))),
  };
}

/** The message of a legacy transaction with one memo instruction, paid by the signer. */
export function memoMessage(payer: Uint8Array, blockhash: string, memo: string): Uint8Array {
  const data = new TextEncoder().encode(memo);
  const bytes = [
    1, 0, 1, // one signature; no read-only signed accounts; one read-only unsigned (the program)
    ...shortvec(2), ...payer, ...base58decode(MEMO_PROGRAM),
    ...base58decode(blockhash),
    ...shortvec(1), 1, ...shortvec(0), ...shortvec(data.length), ...data,
  ];
  return Uint8Array.from(bytes);
}

export async function memoTransaction(s: Signer, blockhash: string, memo: string): Promise<{ wire: Uint8Array; signature: string }> {
  const message = memoMessage(s.publicKey, blockhash, memo);
  const sig = await s.sign(message);
  return { wire: Uint8Array.from([...shortvec(1), ...sig, ...message]), signature: base58encode(sig) };
}

export interface Rpc {
  (method: string, params: unknown[]): Promise<any>;
}

export function rpc(url: string, doFetch: typeof fetch = fetch): Rpc {
  return async (method, params) => {
    const resp = await doFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await resp.json()) as { result?: unknown; error?: { message: string } };
    if (!resp.ok || body.error) throw new Error(`${method}: ${body.error?.message ?? `HTTP ${resp.status}`}`);
    return body.result;
  };
}

const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The signature of a successful transaction paid (so signed) by this wallet whose memo
 * contains text, if any. The address's list also holds transactions others sent to it, and
 * anyone can copy a published memo into one, so each match's fee payer is checked. */
export async function findMemo(call: Rpc, address: string, text: string): Promise<string | null> {
  const recent = (await call("getSignaturesForAddress", [address, { limit: 50, commitment: "confirmed" }])) as
    { signature: string; memo: string | null; err: unknown }[];
  for (const r of recent) {
    if (r.err !== null || !r.memo?.includes(text)) continue;
    const tx = (await call("getTransaction", [r.signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }])) as
      { meta?: { err: unknown }; transaction?: { message?: { accountKeys?: string[] } } } | null;
    if (tx?.meta?.err === null && tx.transaction?.message?.accountKeys?.[0] === address) return r.signature;
  }
  return null;
}

/** Send the memo unless the wallet already sent it, and wait for confirmation. Returns the
 * signature once confirmed, or null if it has not confirmed yet (the next run looks again). */
export async function anchor(call: Rpc, s: Signer, memo: string, o: { sleep?: (ms: number) => Promise<void>; polls?: number } = {}): Promise<string | null> {
  const found = await findMemo(call, s.address, memo);
  if (found) return found;
  const { value } = (await call("getLatestBlockhash", [{ commitment: "confirmed" }])) as { value: { blockhash: string } };
  const tx = await memoTransaction(s, value.blockhash, memo);
  await call("sendTransaction", [toBase64(tx.wire), { encoding: "base64", preflightCommitment: "confirmed" }]);
  for (let i = 0; i < (o.polls ?? 20); i++) {
    await (o.sleep ?? wait)(2_000);
    const { value: [status] } = (await call("getSignatureStatuses", [[tx.signature]])) as
      { value: ({ err: unknown; confirmationStatus: string } | null)[] };
    if (status?.err) throw new Error(`memo transaction ${tx.signature} failed: ${JSON.stringify(status.err)}`);
    if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) return tx.signature;
  }
  return null;
}

/** The memo for one edition: what anyone can match against a hash of the published JSON. */
export const memoText = (number: number, editionDate: string, sha256: string) =>
  `The Long Tail Times No. ${number}, ${editionDate}, sha256:${sha256}`;
