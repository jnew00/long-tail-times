"""python3 -m builder --date YYYY-MM-DD: build one edition of The Long Tail Times."""

import argparse
import json
import os
import sqlite3
import sys
from datetime import date, datetime, timezone

from . import db, review
from .blocklist import Blocklist
from .edition import FRONT_PAGE_STORIES, NotReady, build
from .validate import validate

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main(argv=None):
    ap = argparse.ArgumentParser(prog="python3 -m builder", description=__doc__)
    ap.add_argument("--date", required=True, type=date.fromisoformat, help="covered UTC day, YYYY-MM-DD")
    ap.add_argument("--db", default=db.DEFAULT_DB)
    ap.add_argument("--out", default=os.path.join(ROOT, "out"))
    ap.add_argument("--stories", type=int, default=FRONT_PAGE_STORIES, help="stories stored in full")
    ap.add_argument("--review", type=int, default=0, metavar="N",
                    help="also write out/review/DATE.md with the top N stories and every blocklist drop")
    args = ap.parse_args(argv)

    blocklist = Blocklist.load()
    conn = db.connect(args.db)
    try:
        edition, analysis = build(conn, args.date, blocklist, keep=args.stories)
        problems = validate(conn, edition, blocklist, keep=args.stories)
    except NotReady as e:
        print(f"not ready: {e}", file=sys.stderr)
        return 2
    except sqlite3.OperationalError as e:
        print(f"database read failed (busy, slow or over the {db.QUERY_BUDGET:g} s budget): {e}", file=sys.stderr)
        return 3
    finally:
        conn.close()
    if problems:
        print(f"validation failed with {len(problems)} problems; nothing written", file=sys.stderr)
        for p in problems[:50]:
            print(f"  {p}", file=sys.stderr)
        return 1
    edition["validation"] = {
        "passed": True,
        "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }

    os.makedirs(os.path.join(args.out, "editions"), exist_ok=True)
    path = os.path.join(args.out, "editions", f"{args.date}.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(edition, f, ensure_ascii=False, indent=2)
        f.write("\n")
    n = edition["numbers"]
    print(f"wrote {path}")
    print(f"edition No. {edition['edition_number']} covering {edition['covers']}: "
          f"{n['tokens_seen']:,} tokens, {n['stories']:,} stories, validator passed")
    for s in edition["stories"]:
        print(f"  {s['rank']}. {s['headline']}")

    if args.review:
        os.makedirs(os.path.join(args.out, "review"), exist_ok=True)
        rpath = os.path.join(args.out, "review", f"{args.date}.md")
        with open(rpath, "w", encoding="utf-8") as f:
            f.write(review.render(edition, analysis, args.review) + "\n")
        print(f"wrote {rpath}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
