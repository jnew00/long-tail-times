"""Read-only access to launches.db.

The collector writes this file in rollback-journal mode and gives up on a lock
after 5 s, so every read here is one statement, fetched in full, and aborted if
it runs past QUERY_BUDGET seconds. Never hold a cursor open across other work.
"""

import os
import sqlite3
import time
import urllib.parse
from datetime import datetime, timedelta, timezone

DEFAULT_DB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "launches.db")
CHUNK = 500
QUERY_BUDGET = 2.0   # seconds a single read may hold its lock

TOKEN_COLUMNS = "mint, name, symbol, first_pool_created_at, first_dex, first_pool_address, coingecko_coin_id"


def connect(path=DEFAULT_DB):
    if not os.path.exists(path):
        raise FileNotFoundError(path)
    uri = "file:" + urllib.parse.quote(os.path.abspath(path)) + "?mode=ro"
    return sqlite3.connect(uri, uri=True, timeout=10, isolation_level=None)


def _run(conn, sql, args=(), one=False):
    """Run one read and fetch it all; SQLite interrupts it past QUERY_BUDGET."""
    deadline = time.monotonic() + QUERY_BUDGET
    conn.set_progress_handler(lambda: time.monotonic() > deadline, 10_000)
    try:
        cur = conn.execute(sql, args)
        return cur.fetchone() if one else cur.fetchall()
    finally:
        conn.set_progress_handler(None, 0)


def iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse(ts):
    return datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def day_bounds(day):
    start = datetime(day.year, day.month, day.day, tzinfo=timezone.utc)
    return iso(start), iso(start + timedelta(days=1))


def _row(r):
    return {
        "mint": r[0], "name": r[1], "symbol": r[2], "launched_at": r[3],
        "dex": r[4], "pool": r[5], "coingecko_coin_id": r[6],
    }


def tokens_for_day(conn, day):
    rows = _run(conn,
                f"SELECT {TOKEN_COLUMNS} FROM tokens "
                "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? "
                "ORDER BY first_pool_created_at, mint",
                day_bounds(day))
    return [_row(r) for r in rows]


def tokens_by_mint(conn, mints):
    out = {}
    mints = list(mints)
    for i in range(0, len(mints), CHUNK):
        chunk = mints[i:i + CHUNK]
        rows = _run(conn, f"SELECT {TOKEN_COLUMNS} FROM tokens WHERE mint IN ({','.join('?' * len(chunk))})", chunk)
        out.update((r[0], _row(r)) for r in rows)
    return out


def story_stats(conn, day, mints):
    """(count, first, last) for these mints within the day, straight from SQL."""
    count, first, last = 0, None, None
    mints = list(mints)
    for i in range(0, len(mints), CHUNK):
        chunk = mints[i:i + CHUNK]
        c, lo, hi = _run(conn,
                         "SELECT COUNT(*), MIN(first_pool_created_at), MAX(first_pool_created_at) FROM tokens "
                         "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? "
                         f"AND mint IN ({','.join('?' * len(chunk))})",
                         (*day_bounds(day), *chunk), one=True)
        count += c
        if lo and (first is None or lo < first):
            first = lo
        if hi and (last is None or hi > last):
            last = hi
    return count, first, last


def count_for_day(conn, day):
    return _run(conn,
                "SELECT COUNT(*) FROM tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ?",
                day_bounds(day), one=True)[0]


def busiest_hour(conn, day):
    """(hour 'HH', tokens) with the most first pools; ties go to the earlier hour."""
    return _run(conn,
                "SELECT substr(first_pool_created_at, 12, 2) h, COUNT(*) c FROM tokens "
                "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? "
                "GROUP BY h ORDER BY c DESC, h LIMIT 1",
                day_bounds(day), one=True)


def first_dex_counts(conn, day):
    rows = _run(conn,
                "SELECT COALESCE(first_dex, 'unknown'), COUNT(*) c FROM tokens "
                "WHERE first_pool_created_at >= ? AND first_pool_created_at < ? "
                "GROUP BY 1 ORDER BY c DESC, 1",
                day_bounds(day))
    return dict(rows)


def with_coin_id(conn, day):
    return _run(conn,
                "SELECT COUNT(*) FROM tokens WHERE first_pool_created_at >= ? AND first_pool_created_at < ? "
                "AND coingecko_coin_id IS NOT NULL AND coingecko_coin_id <> ''",
                day_bounds(day), one=True)[0]


def coverage(conn):
    """(earliest first pool in tokens, first live poll start, latest poll start)."""
    earliest = _run(conn, "SELECT MIN(first_pool_created_at) FROM tokens", one=True)[0]
    first_live, latest = _run(conn,
                              "SELECT MIN(CASE WHEN kind = 'poll' THEN started_at END), MAX(started_at) FROM polls",
                              one=True)
    return earliest, first_live, latest
