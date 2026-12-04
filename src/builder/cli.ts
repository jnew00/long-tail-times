/** node src/builder/cli.ts --date YYYY-MM-DD --db FILE: build one edition of The Long Tail Times.
 *
 * The TypeScript twin of `python3 -m builder`. Exit codes: 0 written, 1 validation failed
 * (nothing written), 2 day not ready or bad arguments, 3 database read failed.
 * --db has no default: this build has no read-time budget, so never point it at the
 * collector's live launches.db; use a snapshot or a local copy of D1. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { localDb } from "../db/local.ts";
import { Blocklist } from "./blocklist.ts";
import { iso, parseDay } from "./db.ts";
import { FRONT_PAGE_STORIES, NotReady, build } from "./edition.ts";
import { commas, int } from "./py.ts";
import { render } from "./review.ts";
import { validate } from "./validate.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const BLOCKLIST = join(ROOT, "builder", "blocklist.txt");

const PROG = "node src/builder/cli.ts";
const USAGE = `usage: ${PROG} [-h] --date DATE --db DB [--out OUT] [--stories STORIES] [--review N]`;
const HELP = `${USAGE}

Build one edition of The Long Tail Times.

options:
  -h, --help         show this help message and exit
  --date DATE        covered UTC day, YYYY-MM-DD
  --db DB            SQLite file to read (a snapshot, never the live launches.db)
  --out OUT          output directory (default: out/ in the repo)
  --stories STORIES  stories stored in full (default: ${FRONT_PAGE_STORIES})
  --review N         also write out/review/DATE.md with the top N stories and every blocklist drop`;

interface Args {
  date: string;
  db: string;
  out: string;
  stories: number;
  review: number;
}

class ArgError extends Error {}

/** argparse's behaviour for these options: --opt VALUE or --opt=VALUE, unique prefixes. */
function parseArgs(argv: string[]): Args | "help" {
  const options = ["--date", "--db", "--out", "--stories", "--review", "--help"];
  const types: Record<string, [string, (s: string) => unknown]> = {
    "--date": ["fromisoformat", parseDay],
    "--stories": ["int", int],
    "--review": ["int", int],
  };
  const got: Record<string, unknown> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") return "help";
    if (!a.startsWith("--") || a === "--") throw new ArgError(`unrecognized arguments: ${argv.slice(i).join(" ")}`);
    const [flag, inline] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
    const matches = options.includes(flag) ? [flag] : options.filter((o) => o.startsWith(flag));
    if (matches.length > 1) throw new ArgError(`ambiguous option: ${flag} could match ${matches.join(", ")}`);
    if (!matches.length) throw new ArgError(`unrecognized arguments: ${a}`);
    const opt = matches[0];
    if (opt === "--help") return "help";
    let value = inline;
    if (value === undefined) {
      const next = argv[i + 1];
      if (next === undefined || (next.startsWith("-") && !/^-\d+$|^-\d*\.\d+$/.test(next))) {
        throw new ArgError(`argument ${opt}: expected one argument`);
      }
      value = next;
      i++;
    }
    const [typeName, convert] = types[opt] ?? ["str", (s: string) => s];
    try {
      got[opt] = convert(value);
    } catch {
      throw new ArgError(`argument ${opt}: invalid ${typeName} value: '${value}'`);
    }
  }
  const missing = ["--date", "--db"].filter((o) => !(o in got));
  if (missing.length) throw new ArgError(`the following arguments are required: ${missing.join(", ")}`);
  return {
    date: got["--date"] as string,
    db: got["--db"] as string,
    out: (got["--out"] as string | undefined) ?? join(ROOT, "out"),
    stories: (got["--stories"] as number | undefined) ?? FRONT_PAGE_STORIES,
    review: (got["--review"] as number | undefined) ?? 0,
  };
}

const isSqliteError = (e: unknown) => e instanceof Error && (e as { code?: string }).code === "ERR_SQLITE_ERROR";

export async function main(argv: string[]): Promise<number> {
  let args: Args | "help";
  try {
    args = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof ArgError)) throw e;
    console.error(`${USAGE}\n${PROG}: error: ${e.message}`);
    return 2;
  }
  if (args === "help") {
    console.log(HELP);
    return 0;
  }

  const blocklist = await Blocklist.fromText(readFileSync(BLOCKLIST, "utf8"));
  if (!existsSync(args.db)) throw new Error(`No such file or directory: '${args.db}'`);
  const conn = localDb(args.db, true);
  let edition: Awaited<ReturnType<typeof build>>[0];
  let analysis: Awaited<ReturnType<typeof build>>[1];
  let problems: string[];
  try {
    [edition, analysis] = await build(conn, args.date, blocklist, args.stories);
    problems = await validate(conn, edition, blocklist, args.stories);
  } catch (e) {
    if (e instanceof NotReady) {
      console.error(`not ready: ${e.message}`);
      return 2;
    }
    if (isSqliteError(e)) {
      console.error(`database read failed: ${(e as Error).message}`);
      return 3;
    }
    throw e;
  } finally {
    conn.close();
  }
  if (problems.length) {
    console.error(`validation failed with ${problems.length} problems; nothing written`);
    for (const p of problems.slice(0, 50)) console.error(`  ${p}`);
    return 1;
  }
  edition.validation = { passed: true, checked_at: iso(new Date()) };

  mkdirSync(join(args.out, "editions"), { recursive: true });
  const path = join(args.out, "editions", `${args.date}.json`);
  writeFileSync(path, JSON.stringify(edition, null, 2) + "\n", "utf8");
  const n = edition.numbers;
  console.log(`wrote ${path}`);
  console.log(`edition No. ${edition.edition_number} covering ${edition.covers}: ` +
    `${commas(n.tokens_seen)} tokens, ${commas(n.stories)} stories, validator passed ` +
    "(a draft: is_nsfw is checked by the publisher)");
  for (const s of edition.stories) console.log(`  ${s.rank}. ${s.headline}`);

  if (args.review) {
    mkdirSync(join(args.out, "review"), { recursive: true });
    const rpath = join(args.out, "review", `${args.date}.md`);
    writeFileSync(rpath, render(edition, analysis, args.review) + "\n", "utf8");
    console.log(`wrote ${rpath}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
