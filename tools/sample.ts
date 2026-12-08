/** Cut one published day out of a full copy of the database, for a judge to rebuild that edition:
 *   node tools/sample.ts --from FULL.db --date YYYY-MM-DD --out data/sample.db
 *
 * FULL.db is a SQLite copy of D1 (wrangler d1 export, loaded with sqlite3). The sample holds the
 * schema of every migration and, of the rows, what the builder and validator read for that day:
 * the day's tokens, the earliest token (its time is printed in the method), the tokens of the
 * stories the day's follow-up looks at again, and the small tables, each cut to what was saved
 * by the time the edition's Solana memo landed, read from a public RPC: the publish run times its
 * checks as they arrive, after its published_at, and sends the memo last, and later runs judge
 * accounts and names this edition never saw. Without a memo, the cut is the end of the edition
 * date, after which the next day's runs begin.
 * Collect, posts and the pools table are left empty. */
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { addDays, dayBounds } from "../src/builder/db.ts";
import { transaction } from "../public/verify.js";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  if (i < 0 || !process.argv[i + 1]) throw new Error(`usage: node tools/sample.ts --from FULL.db --date YYYY-MM-DD --out SAMPLE.db (missing ${name})`);
  return process.argv[i + 1];
};
const [from, day, out] = [arg("--from"), arg("--date"), arg("--out")];
const ROOT = new URL("../", import.meta.url).pathname;
if (existsSync(out) && realpathSync(out) === realpathSync(from)) throw new Error("--out must not be the --from database");
if (resolve(out) === realpathSync(from)) throw new Error("--out must not be the --from database");

rmSync(out, { force: true });
const db = new DatabaseSync(out);
for (const f of readdirSync(join(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort()) {
  db.exec(readFileSync(join(ROOT, "migrations", f), "utf8"));
}
db.exec(`ATTACH DATABASE '${from.replaceAll("'", "''")}' AS full`);
const published = db.prepare("SELECT published_at, signature FROM full.editions WHERE covers = ?").get(day) as { published_at: string; signature: string | null } | undefined;
if (!published) throw new Error(`no published edition covers ${day}`);
const until = published.published_at;
const [start, end] = dayBounds(day);
let cut = dayBounds(addDays(day, 1))[1]; // the next day's publish runs begin after it ends
if (published.signature) {
  const tx = await transaction(published.signature) as { blockTime?: number | null };
  if (tx.blockTime) cut = new Date((tx.blockTime + 1) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
} else console.warn(`No. ${day} has no memo; cutting at ${cut}`);
const run = (sql: string, ...args: (string | number)[]) => Number(db.prepare(sql).run(...args).changes);

const counts: Record<string, number> = {};
db.exec("BEGIN");
counts.tokens = run("INSERT INTO tokens SELECT * FROM full.tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ?", start, end);
counts.tokens += run("INSERT OR IGNORE INTO tokens SELECT * FROM full.tokens WHERE first_pool_created_at = (SELECT MIN(first_pool_created_at) FROM full.tokens)");
counts.tokens += run("INSERT OR IGNORE INTO tokens SELECT * FROM full.tokens WHERE mint IN " +
  "(SELECT mint FROM full.followup_members WHERE covers = ? UNION SELECT mint FROM full.followup_pools WHERE covers = ?)", day, day);
counts.polls = run("INSERT INTO polls SELECT * FROM full.polls WHERE started_at <= ?", until);
counts.news = run("INSERT INTO news SELECT * FROM full.news WHERE first_seen_at < ?", cut);
for (const t of ["news_links", "news_picks", "followups", "followup_stories", "followup_members", "followup_pools", "trending", "solana_trending", "listed_checks"]) {
  counts[t] = run(`INSERT INTO ${t} SELECT * FROM full.${t} WHERE covers = ?`, day);
}
counts.story_counts = run("INSERT INTO story_counts SELECT * FROM full.story_counts WHERE covers <= ?", day);
counts.story_checks = run("INSERT INTO story_checks SELECT * FROM full.story_checks WHERE covers BETWEEN ? AND ?", addDays(day, -7), day);
counts.nsfw_checks = run("INSERT INTO nsfw_checks SELECT * FROM full.nsfw_checks WHERE checked_at < ?", cut);
counts.image_checks = run("INSERT INTO image_checks SELECT * FROM full.image_checks WHERE mint IN (SELECT mint FROM main.tokens) AND checked_at < ?", cut);
counts.token_links = run("INSERT INTO token_links SELECT * FROM full.token_links WHERE mint IN (SELECT mint FROM main.tokens) AND fetched_at < ?", cut);
counts.x_accounts = run("INSERT INTO x_accounts SELECT * FROM full.x_accounts WHERE judged_at < ?", cut);
counts.x_posts = run("INSERT INTO x_posts SELECT * FROM full.x_posts WHERE checked_at < ?", cut);
// Last: triggers refuse rows for a day whose edition is already in.
counts.editions = run("INSERT INTO editions SELECT * FROM full.editions WHERE covers <= ?", day);
db.exec("COMMIT");
db.exec("DETACH DATABASE full");
db.exec("VACUUM");
db.close();
console.log(`wrote ${out} for ${day} (edition published ${until}, rows cut at ${cut}):`);
for (const [t, c] of Object.entries(counts)) console.log(`  ${t}: ${c}`);
