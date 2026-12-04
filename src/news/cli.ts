/** node src/news/cli.ts --date YYYY-MM-DD --db <sqlite> [--stories 9] [--dry-run]
 * Choose the news for one covered day and save it in news_links. Needs ANTHROPIC_API_KEY. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { localDb } from "../db/local.ts";
import { Blocklist } from "../builder/blocklist.ts";
import * as db from "../builder/db.ts";
import { FRONT_PAGE_STORIES } from "../builder/edition.ts";
import { claudeAsk, render } from "./claude.ts";
import { pickNews, storiesForPick } from "./pick.ts";

const { values } = parseArgs({ options: {
  date: { type: "string" }, db: { type: "string" }, stories: { type: "string" }, "dry-run": { type: "boolean" },
  model: { type: "string" },
} });
if (!values.date || !values.db) {
  console.error("usage: node src/news/cli.ts --date YYYY-MM-DD --db <sqlite> [--stories 9] [--dry-run]");
  process.exit(2);
}
const day = db.parseDay(values.date);
const keep = values.stories ? Number(values.stories) : FRONT_PAGE_STORIES; // checkKeep rejects anything but 1..100
const blocklist = await Blocklist.fromText(readFileSync(new URL("../../builder/blocklist.txt", import.meta.url), "utf8"));
const conn = localDb(values.db);
try {
  if (values["dry-run"]) {
    console.log(render((await storiesForPick(conn, day, blocklist, keep)).filter((s) => s.candidates.length)) || "no candidates");
  } else {
    const r = await pickNews(conn, day, blocklist, claudeAsk(undefined, values.model), keep);
    console.log(`${r.model}: ${r.stories} stories with candidates, ${r.candidates} candidates`);
    for (const l of r.links) console.log(`  ${l.story_key}: ${l.urls.join("  ")}`);
  }
} finally {
  conn.close();
}
