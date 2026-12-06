/** Set up and test Collect this edition (R13). Run with Node 22.
 *
 *   node tools/collect.ts keygen | op item create --vault Dev --format json -
 *       a new payer wallet as a 1Password item; prints only its address (to stderr)
 *   COLLECT_SECRET_KEY=op://… SOLANA_RPC=op://… op run -- node tools/collect.ts create-collection https://SITE
 *       creates the paper's Core collection, paid by the payer, which becomes its update authority
 *   SOLANA_RPC=op://… op run -- node tools/collect.ts test-mint https://SITE 2026-12-04
 *       collects a copy into a new throwaway wallet through the live action, as a wallet would
 *
 * Secrets come in through the environment and are never printed. */
import { collectionRoyalties, compile, computeBudget, createCollection, seedSigner, CORE_PROGRAM } from "../src/collect/core.ts";
import { base58encode, rpc, signer, shortvec, type Rpc, type Signer } from "../src/publisher/solana.ts";
import { parseTransaction } from "../public/verify.js";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};

async function newKey(): Promise<{ s: Signer; secret: string }> {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const s = await seedSigner(seed);
  return { s, secret: base58encode(Uint8Array.from([...seed, ...s.publicKey])) };
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

async function send(call: Rpc, wire: Uint8Array): Promise<string> {
  const sig = (await call("sendTransaction", [b64(wire), { encoding: "base64", preflightCommitment: "confirmed" }])) as string;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const { value: [st] } = (await call("getSignatureStatuses", [[sig]])) as { value: ({ err: unknown; confirmationStatus: string } | null)[] };
    if (st?.err) throw new Error(`${sig} failed: ${JSON.stringify(st.err)}`);
    if (st && st.confirmationStatus !== "processed") return sig;
  }
  throw new Error(`${sig} not confirmed after a minute`);
}

const [cmd, site, date] = process.argv.slice(2);
if (cmd === "keygen") {
  const { s, secret } = await newKey();
  process.stdout.write(JSON.stringify({
    title: "Solana · long-tail-times collect payer",
    category: "API_CREDENTIAL",
    fields: [
      { id: "credential", type: "CONCEALED", label: "credential", value: secret },
      { id: "username", type: "STRING", label: "username", value: s.address },
      { id: "notesPlain", type: "STRING", purpose: "NOTES", label: "notesPlain",
        value: `Mainnet hot wallet for R13 Collect: pays fees and rent for readers' copies and is the collection's update authority. Address ${s.address}. Keep a small balance. Secret is base58 seed||pubkey.` },
    ],
  }));
  process.stderr.write(`payer address: ${s.address}\n`);
} else if (cmd === "create-collection") {
  const call = rpc(need("SOLANA_RPC"));
  const payer = await signer(need("COLLECT_SECRET_KEY"));
  const collection = (await newKey()).s;
  const { value } = (await call("getLatestBlockhash", [{ commitment: "confirmed" }])) as { value: { blockhash: string } };
  const { message, signers } = compile(payer.address, [
    ...computeBudget(60_000, 20_000),
    createCollection({ collection: collection.address, updateAuthority: payer.address, payer: payer.address, name: "The Long Tail Times", uri: `${site}/collection.json` }),
  ], value.blockhash);
  const sigs = await Promise.all(signers.map((a) => (a === payer.address ? payer : collection).sign(message)));
  const wire = Uint8Array.from([...shortvec(sigs.length), ...sigs.flatMap((x) => [...x]), ...message]);
  console.log(`collection ${collection.address} created in ${await send(call, wire)}`);
} else if (cmd === "test-mint") {
  const call = rpc(need("SOLANA_RPC"));
  const reader = (await newKey()).s;
  const resp = await fetch(`${site}/api/actions/collect/${date}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: reader.address }) });
  const body = (await resp.json()) as { transaction?: string; message: string };
  if (!body.transaction) throw new Error(`the action refused: ${body.message}`);
  const wire = Uint8Array.from(Buffer.from(body.transaction, "base64"));
  const tx = parseTransaction(wire);
  const slot = tx.keys.indexOf(reader.address);
  if (slot < 0 || slot >= tx.signatures.length) throw new Error("the reader is not a signer");
  const sig = await reader.sign(tx.message);
  const signed = Uint8Array.from(wire);
  signed.set(sig, 1 + 64 * slot); // one-byte signature count, then 64 bytes per slot
  const landed = await send(call, signed);
  const asset = tx.keys[1];
  const info = (await call("getAccountInfo", [asset, { encoding: "base64", commitment: "confirmed" }])) as { value: { owner: string } | null };
  console.log(`reader ${reader.address} collected ${asset} in ${landed}; owner program ${info.value?.owner} (${info.value?.owner === CORE_PROGRAM ? "Core" : "NOT Core"})`);
} else if (cmd === "royalties") {
  // royalties COLLECTION BASIS_POINTS RECIPIENT [AUTHORITY]: with AUTHORITY, only simulates
  // as that address, with no key; without it, signs with COLLECT_SECRET_KEY, simulates and sends.
  const [, collection, bps, recipient, as] = process.argv.slice(2);
  const call = rpc(need("SOLANA_RPC"));
  const payer = as ? null : await signer(need("COLLECT_SECRET_KEY"));
  const authority = as ?? payer!.address;
  const { value } = (await call("getLatestBlockhash", [{ commitment: "confirmed" }])) as { value: { blockhash: string } };
  const { message, signers } = compile(authority, [
    ...computeBudget(60_000, 20_000),
    collectionRoyalties({ collection, authority, payer: authority, basisPoints: Number(bps), creators: [{ address: recipient, percentage: 100 }] }),
  ], value.blockhash);
  const sigs = payer ? [await payer.sign(message)] : signers.map(() => new Uint8Array(64));
  const wire = Uint8Array.from([...shortvec(sigs.length), ...sigs.flatMap((x) => [...x]), ...message]);
  const sim = (await call("simulateTransaction", [b64(wire), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: !payer, commitment: "confirmed" }])) as
    { value: { err: unknown; logs: string[] | null; unitsConsumed?: number } };
  if (sim.value.err) throw new Error(`simulation failed: ${JSON.stringify(sim.value.err)}\n${(sim.value.logs ?? []).join("\n")}`);
  console.log(`simulation passed (${sim.value.unitsConsumed} units): ${Number(bps) / 100}% to ${recipient} on ${collection}`);
  if (payer) console.log(`royalties set in ${await send(call, wire)}`);
} else {
  console.error("usage: keygen | create-collection SITE | test-mint SITE DATE | royalties COLLECTION BASIS_POINTS RECIPIENT [AUTHORITY]");
  process.exit(2);
}
