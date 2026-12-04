"""Extract the test fixture from launches.db: a small, real slice of 3 Dec 2026.

Run from the repo root: python3 tests/fixtures/make_fixture.py
Reads only. Writes tests/fixtures/tokens_2026-12-03.json.
"""

import json
import os
import sqlite3
import sys
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)

from builder.blocklist import Blocklist  # noqa: E402
from builder.normalise import key, normalise  # noqa: E402

DAY_START, DAY_END = "2026-12-03T00:00:00Z", "2026-12-04T00:00:00Z"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tokens_2026-12-03.json")

# (lower(trim(name)), how many, why)
PICKS = [
    ("glova", 6, "exact group"),
    ("dogbaton", 6, "exact group"),
    ("wrapped gta", 5, "exact group, exactly the minimum"),
    ("quantum inu", 4, "needs its near-variants to reach five"),
    ("quantus inu", 1, "internal substitution of quantum inu"),
    ("quantom inu", 1, "internal substitution of quantum inu"),
    ("moneyy", 3, "needs money to reach five"),
    ("money", 2, "doubled letter of moneyy"),
    ("op_cat", 5, "exact group"),
    ("pop_cat", 2, "edit at the start: must not join op_cat"),
    ("lmao", 4, "four tokens: below the minimum"),
    ("2 fucking apes", 5, "blocklist stem; five copies would make a story if not filtered"),
    ("callout or he dies", 2, "blocklist word"),
    ("positive approval trend", 1, "blocklist hit on the symbol only"),
    ("cockroach", 1, "must not trip the cock word"),
    ("warren buffet", 4, "four clean tokens; the symbol-blocked fifth would make a story if not filtered"),
    ("🚀", 2, "empty after normalising"),
]

# A clean name whose symbol ("WARREN RIP") is blocked: it shares the warren buffet key.
EXTRA_MINTS = ["8TsPXr3QMQoPb9T3MrGFJnPehufDCdvxBmyqtPFPpump"]

COLUMNS = ["mint", "name", "symbol", "image_url", "decimals", "coingecko_coin_id",
           "first_pool_address", "first_pool_created_at", "first_dex", "first_seen_at"]


def main():
    path = os.path.join(ROOT, "launches.db")
    conn = sqlite3.connect("file:" + urllib.parse.quote(path) + "?mode=ro", uri=True, timeout=10)
    cols = ", ".join(COLUMNS)
    tokens = []
    for name, n, _ in PICKS:
        rows = conn.execute(
            f"SELECT {cols} FROM tokens WHERE lower(trim(name)) = ? "
            "AND first_pool_created_at >= ? AND first_pool_created_at < ? "
            "ORDER BY first_pool_created_at, mint",
            (name, DAY_START, DAY_END),
        ).fetchall()
        rows = [r for r in rows if r[0] not in EXTRA_MINTS][:n]
        if len(rows) != n:
            sys.exit(f"wanted {n} of {name!r}, found {len(rows)}")
        tokens += rows

    tokens += conn.execute(
        f"SELECT {cols} FROM tokens WHERE mint IN ({','.join('?' * len(EXTRA_MINTS))})", EXTRA_MINTS
    ).fetchall()

    # Ten names seen once that day, clean, and unrelated to the picks above.
    blocklist = Blocklist.load()
    taken = {key(normalise(p[0])) for p in PICKS}
    singles = conn.execute(
        f"SELECT {cols} FROM tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ? "
        "AND lower(trim(name)) IN (SELECT lower(trim(name)) FROM tokens "
        "  WHERE first_pool_created_at >= ? AND first_pool_created_at < ? "
        "  GROUP BY 1 HAVING COUNT(*) = 1) "
        "ORDER BY mint LIMIT 200",
        (DAY_START, DAY_END, DAY_START, DAY_END),
    ).fetchall()
    picked = 0
    for r in singles:
        k = key(normalise(r[1]))
        if k and k not in taken and not blocklist.hit(r[1], r[2]) and r[1].isascii():
            tokens.append(r)
            taken.add(k)
            picked += 1
            if picked == 10:
                break

    # One token either side of the day, to test the boundaries.
    before = conn.execute(
        f"SELECT {cols} FROM tokens WHERE first_pool_created_at < ? "
        "ORDER BY first_pool_created_at DESC, mint LIMIT 1", (DAY_START,)).fetchone()
    after = conn.execute(
        f"SELECT {cols} FROM tokens WHERE first_pool_created_at >= ? "
        "ORDER BY first_pool_created_at, mint LIMIT 1", (DAY_END,)).fetchone()
    tokens += [before, after]

    polls = conn.execute(
        "SELECT * FROM polls WHERE kind = 'backfill' "
        "UNION ALL SELECT * FROM (SELECT * FROM polls WHERE kind = 'poll' ORDER BY started_at LIMIT 1) "
        "UNION ALL SELECT * FROM (SELECT * FROM polls WHERE started_at >= ? ORDER BY started_at LIMIT 1)",
        ("2026-12-04T00:30:00Z",),
    ).fetchall()
    conn.close()

    data = {
        "source": "launches.db, read-only extract",
        "day": "2026-12-03",
        "picks": [{"name": p[0], "count": p[1], "why": p[2]} for p in PICKS],
        "tokens": [dict(zip(COLUMNS, r)) for r in tokens],
        "polls": [dict(zip(["started_at", "kind", "pages", "new_pools", "new_tokens", "calls", "note"], r))
                  for r in polls],
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"wrote {OUT}: {len(data['tokens'])} tokens, {len(data['polls'])} polls")


if __name__ == "__main__":
    main()
