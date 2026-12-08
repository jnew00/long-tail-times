/** Check a published edition against a copy of the database:
 *   node tools/verify.ts --db data/sample.db --date YYYY-MM-DD [--body FILE]
 *
 * --date is the covered UTC day, as for npm run edition. The edition's body is fetched from the
 * site (or read from --body). Three checks, each printed:
 *   1. its SHA-256 equals the hash in the database's editions row;
 *   2. the Solana memo of that row's transaction carries the same hash and was signed by the anchor
 *      wallet (the check the site's Verify button runs, public/verify.js, against public RPCs);
 *   3. the validator passes it: it rebuilds the edition from the database and compares every
 *      field, recounts the visible numbers in independent SQL, and checks is_nsfw for every name
 *      shown, as the publisher did before writing it.
 * Exits 0 when all three pass. */
import { readFileSync } from "node:fs";
import { Blocklist } from "../src/builder/blocklist.ts";
import { BLOCKLIST } from "../src/builder/cli.ts";
import { FRONT_PAGE_STORIES, SCHEMA } from "../src/builder/edition.ts";
import { validate } from "../src/builder/validate.ts";
import { localDb } from "../src/db/local.ts";
import { SITE_URL } from "../src/site/format.ts";
import { anchorOf, otherAnchors, sha256Hex, transaction, verdict } from "../public/verify.js";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const [dbPath, day, bodyPath] = [arg("--db"), arg("--date"), arg("--body")];
if (!dbPath || !day) {
  console.error("usage: node tools/verify.ts --db SAMPLE.db --date YYYY-MM-DD [--body FILE]");
  process.exit(2);
}

const conn = localDb(dbPath, true);
const row = await conn.prepare("SELECT edition_date, edition_number, sha256, signature FROM editions WHERE covers = ?").bind(day)
  .first<{ edition_date: string; edition_number: number; sha256: string; signature: string | null }>();
if (!row) {
  console.error(`no edition in ${dbPath} covers ${day}`);
  process.exit(2);
}
const label = `No. ${row.edition_number} (${row.edition_date})`;
let bytes: Uint8Array;
if (bodyPath) bytes = readFileSync(bodyPath);
else {
  const url = `${SITE_URL}/edition/${row.edition_date}.json`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  bytes = new Uint8Array(await r.arrayBuffer());
}
let failed = 0;
const report = (ok: boolean, line: string, more: string[] = []) => {
  if (!ok) failed++;
  console.log(`${ok ? "pass" : "FAIL"}  ${line}`);
  for (const m of more.slice(0, 50)) console.log(`        ${m}`);
};

const hash = await sha256Hex(bytes);
report(hash === row.sha256, `${label} body hashes to ${hash}`, hash === row.sha256 ? [] : [`the editions row says ${row.sha256}`]);

if (!row.signature) report(false, `${label} has no Solana memo yet`);
else {
  try {
    const a = await anchorOf(await transaction(row.signature), row.signature);
    const v = verdict(hash, a, { number: row.edition_number, date: row.edition_date }, await otherAnchors(row.signature, row.edition_number));
    report(v.match, `memo ${row.signature}: ${a.memo ?? "none"}`, [`signed by ${a.payer}`, ...v.problems]);
  } catch (e) {
    report(false, `memo ${row.signature}: could not be read (${(e as Error).message})`, [`compare by eye at https://solscan.io/tx/${row.signature}`]);
  }
}

const edition = JSON.parse(new TextDecoder().decode(bytes));
if (edition.schema !== SCHEMA) {
  report(false, `validator: ${label} has schema ${edition.schema}, and this builder makes schema ${SCHEMA}; ` +
    "check it with the commit that built it");
} else {
  const problems = await validate(conn, edition, await Blocklist.fromText(readFileSync(BLOCKLIST, "utf8")), FRONT_PAGE_STORIES, true);
  report(problems.length === 0, `validator: ${problems.length} problems rebuilding ${label} from ${dbPath}`, problems);
}
conn.close();
process.exitCode = failed ? 1 : 0;
