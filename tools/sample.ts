/** Cut one published day out of a full copy of the database, for a judge to rebuild that edition:
 *   node tools/sample.ts --from FULL.db --date YYYY-MM-DD --out data/sample.db
 *
 * FULL.db is a SQLite copy of D1 (wrangler d1 export, loaded with sqlite3). The sample holds the
 * schema of every migration and, of the rows, what the builder and validator read for that day:
 * the day's tokens, the earliest token (its time is printed in the method), the tokens of the
 * stories the day's follow-up looks at again, and the small tables whole, each cut to what existed
 * when the day's edition was published. Collect, posts and the pools table are left empty. */
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { addDays, dayBounds } from "../src/builder/db.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  if (i < 0 || !process.argv[i + 1]) throw new Error(`usage: node tools/sample.ts --from FULL.db --date YYYY-MM-DD --out SAMPLE.db (missing ${name})`);
  return process.argv[i + 1];
};
const [from, day, out] = [arg("--from"), arg("--date"), arg("--out")];
const ROOT = new URL("../", import.meta.url).pathname;

rmSync(out, { force: true });
const db = new DatabaseSync(out);
for (const f of readdirSync(join(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort()) {
  db.exec(readFileSync(join(ROOT, "migrations", f), "utf8"));
}
db.exec(`ATTACH DATABASE '${from.replaceAll("'", "''")}' AS full`);
const published = db.prepare("SELECT published_at FROM full.editions WHERE covers = ?").get(day) as { published_at: string } | undefined;
if (!published) throw new Error(`no published edition covers ${day}`);
const until = published.published_at;
const [start, end] = dayBounds(day);
const run = (sql: string, ...args: (string | number)[]) => Number(db.prepare(sql).run(...args).changes);

const counts: Record<string, number> = {};
db.exec("BEGIN");
counts.tokens = run("INSERT INTO tokens SELECT * FROM full.tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ?", start, end);
counts.tokens += run("INSERT OR IGNORE INTO tokens SELECT * FROM full.tokens WHERE first_pool_created_at = (SELECT MIN(first_pool_created_at) FROM full.tokens)");
counts.tokens += run("INSERT OR IGNORE INTO tokens SELECT * FROM full.tokens WHERE mint IN " +
  "(SELECT mint FROM full.followup_members WHERE covers = ? UNION SELECT mint FROM full.followup_pools WHERE covers = ?)", day, day);
counts.polls = run("INSERT INTO polls SELECT * FROM full.polls WHERE started_at <= ?", until);
counts.news = run("INSERT INTO news SELECT * FROM full.news WHERE first_seen_at <= ?", until);
for (const t of ["news_links", "news_picks", "followups", "followup_stories", "followup_members", "followup_pools", "trending", "solana_trending", "listed_checks"]) {
  counts[t] = run(`INSERT INTO ${t} SELECT * FROM full.${t} WHERE covers = ?`, day);
}
counts.story_counts = run("INSERT INTO story_counts SELECT * FROM full.story_counts WHERE covers <= ?", day);
counts.story_checks = run("INSERT INTO story_checks SELECT * FROM full.story_checks WHERE covers BETWEEN ? AND ?", addDays(day, -7), day);
counts.nsfw_checks = run("INSERT INTO nsfw_checks SELECT * FROM full.nsfw_checks WHERE checked_at <= ?", until);
counts.image_checks = run("INSERT INTO image_checks SELECT * FROM full.image_checks WHERE mint IN (SELECT mint FROM main.tokens)");
counts.token_links = run("INSERT INTO token_links SELECT * FROM full.token_links WHERE mint IN (SELECT mint FROM main.tokens)");
counts.x_accounts = run("INSERT INTO x_accounts SELECT * FROM full.x_accounts");
counts.x_posts = run("INSERT INTO x_posts SELECT * FROM full.x_posts");
// Last: triggers refuse rows for a day whose edition is already in.
counts.editions = run("INSERT INTO editions SELECT * FROM full.editions WHERE covers <= ?", day);
db.exec("COMMIT");
db.exec("DETACH DATABASE full");
db.exec("VACUUM");
db.close();
console.log(`wrote ${out} for ${day} (edition published ${until}):`);
for (const [t, c] of Object.entries(counts)) console.log(`  ${t}: ${c}`);
