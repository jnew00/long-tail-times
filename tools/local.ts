/** Run the site on your machine, on an edition built from the sample day:
 *   npm run local                      (node tools/local.ts [--db FILE] [--date YYYY-MM-DD])
 *
 * Builds the edition from the sample as the publisher does, validator included, and stores it
 * the way the publisher does: the body in a local R2, the editions row and the day's story and
 * word counts in a local D1, both under out/local/. Each story image is copied from the live
 * site and checked against the SHA-256 it is named by. Then it starts the site Worker with
 * wrangler dev. No API key or Cloudflare account is needed. The local edition is not anchored on
 * Solana, so its footer says the anchor is pending, and Collect is off. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { getPlatformProxy } from "wrangler";
import { Blocklist } from "../src/builder/blocklist.ts";
import { BLOCKLIST } from "../src/builder/cli.ts";
import * as db from "../src/builder/db.ts";
import { FRONT_PAGE_STORIES, build, storyCounts, wordCounts } from "../src/builder/edition.ts";
import { validate } from "../src/builder/validate.ts";
import { localDb } from "../src/db/local.ts";
import type { Db } from "../src/db/types.ts";
import { imageKey, type ImageStore } from "../src/publisher/images.ts";
import type { Store } from "../src/publisher/job.ts";
import { bodyKey } from "../src/site/data.ts";
import { SITE_URL } from "../src/site/format.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CONFIG = join(ROOT, "wrangler.site.jsonc");
const STATE = join(ROOT, "out", "local", "state");
const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const dbPath = arg("--db", join(ROOT, "data", "sample-2026-12-08.db"));
const day = arg("--date", "2026-12-08");
const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
const wrangler = (...args: string[]) => {
  // CI=1: wrangler takes its default answer instead of asking before it applies the migrations.
  const r = spawnSync("npx", ["wrangler", ...args, "-c", CONFIG, "--persist-to", STATE], { cwd: ROOT, stdio: "inherit", env: { ...process.env, CI: "1" } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (!existsSync(dbPath) && existsSync(`${dbPath}.gz`)) {
  console.log(`unpacking ${dbPath}.gz`);
  writeFileSync(dbPath, gunzipSync(readFileSync(`${dbPath}.gz`)));
}

const blocklist = await Blocklist.fromText(readFileSync(BLOCKLIST, "utf8"));
const conn = localDb(dbPath, true);
const now = new Date();
const [edition, analysis] = await build(conn, day, blocklist, FRONT_PAGE_STORIES, now);
const problems = await validate(conn, edition, blocklist, FRONT_PAGE_STORIES, true);
conn.close();
if (problems.length) {
  for (const p of problems.slice(0, 20)) console.error(p);
  console.error(`validation failed with ${problems.length} problems; nothing stored`);
  process.exit(1);
}
edition.validation = { passed: true, checked_at: db.iso(now) };
const body = JSON.stringify(edition) + "\n";
console.log(`built No. ${edition.edition_number} (${edition.edition_date}) from ${dbPath}: validator passed`);

// A fresh local D1 and R2 on every run: editions rows cannot be changed or deleted (a trigger).
rmSync(STATE, { recursive: true, force: true });
wrangler("d1", "migrations", "apply", "long-tail-times", "--local");

const proxy = await getPlatformProxy<{ DB: Db; EDITIONS: Store & ImageStore }>({ configPath: CONFIG, persist: { path: join(STATE, "v3") }, remoteBindings: false });
const { DB, EDITIONS } = proxy.env;
await EDITIONS.put(bodyKey(edition.edition_date), body, { httpMetadata: { contentType: "application/json; charset=utf-8" } });
await DB.batch([
  ...db.storyCountStatements(DB, day, storyCounts(analysis.stories)),
  ...db.wordCountStatements(DB, day, wordCounts(analysis.kept, blocklist)),
  DB.prepare("INSERT INTO editions (covers, edition_date, edition_number, lead, sha256, signature, published_at) VALUES (?,?,?,?,?,NULL,?)")
    .bind(day, edition.edition_date, edition.edition_number, edition.stories[0]?.headline ?? null, sha256(body), db.iso(now)),
]);

let copied = 0;
const images = edition.stories.flatMap((s) => s.images.map((i) => i.sha256));
for (const sha of images) {
  const r = await fetch(`${SITE_URL}/img/${sha}.png`).catch(() => null);
  const png = r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  if (png && sha256(png) === sha) {
    await EDITIONS.put(imageKey(sha), png, { httpMetadata: { contentType: "image/png" } });
    copied++;
  } else console.warn(`image ${sha}: ${png ? "bytes do not match its name" : "could not be fetched"}; left out`);
}
await proxy.dispose();
console.log(`stored the edition, its counts and ${copied} of ${images.length} story images in ${STATE}`);

console.log("starting the site: open http://localhost:8787");
wrangler("dev");
