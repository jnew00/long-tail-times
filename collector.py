#!/usr/bin/env python3
"""
The Long Tail Times: launch collector.

Polls CoinGecko's Solana new-pools feed and stores every new pool and its base
token in a local SQLite file (launches.db, next to this script). On first run it
backfills as far back as the feed allows (about 48 hours), then polls forever.

Standard library only. The API key is never printed or written to disk: it comes
from the CG_API_KEY environment variable or, if unset, from 1Password via `op`.

Run (Mac, keeps the machine awake while it runs):
    caffeinate -i python3 collector.py

Run on a server:
    CG_API_KEY=... nohup python3 collector.py >> collector.log 2>&1 &

Options:
    --interval 90        seconds between polls (default 90)
    --backfill-hours 48  how far back to page on an empty database (0 skips)
    --once               run one poll and exit
    --status             print what the database holds and exit
"""

import argparse
import json
import os
import signal
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = "https://pro-api.coingecko.com/api/v3"
HEADER = "x-cg-pro-api-key"
FEED = "/onchain/networks/solana/new_pools"
PAUSE = 0.2          # seconds between calls
MAX_PAGES_PER_POLL = 400

OP_REFERENCES = [
    "op://dev/Coingecko/main",
    "op://dev/Coingecko/credential",
    "op://dev/Coingecko/api key",
    "op://dev/Coingecko/password",
]

SCHEMA = """
CREATE TABLE IF NOT EXISTS pools (
    pool_address    TEXT PRIMARY KEY,
    base_mint       TEXT,
    quote_mint      TEXT,
    dex             TEXT,
    pool_name       TEXT,
    pool_created_at TEXT,
    reserve_in_usd  REAL,
    fdv_usd         REAL,
    collected_at    TEXT
);
CREATE INDEX IF NOT EXISTS pools_created ON pools(pool_created_at);
CREATE INDEX IF NOT EXISTS pools_base ON pools(base_mint);

CREATE TABLE IF NOT EXISTS tokens (
    mint                  TEXT PRIMARY KEY,
    name                  TEXT,
    symbol                TEXT,
    image_url             TEXT,
    decimals              INTEGER,
    coingecko_coin_id     TEXT,
    first_pool_address    TEXT,
    first_pool_created_at TEXT,
    first_dex             TEXT,
    first_seen_at         TEXT
);
CREATE INDEX IF NOT EXISTS tokens_first ON tokens(first_pool_created_at);

CREATE TABLE IF NOT EXISTS polls (
    started_at  TEXT,
    kind        TEXT,
    pages       INTEGER,
    new_pools   INTEGER,
    new_tokens  INTEGER,
    calls       INTEGER,
    note        TEXT
);
"""

STOP = {"now": False}


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def log(msg):
    print(f"{now_iso()}  {msg}", flush=True)


def load_key():
    key = os.environ.get("CG_API_KEY", "").strip()
    if key:
        return key
    for ref in OP_REFERENCES:
        try:
            out = subprocess.run(["op", "read", ref], capture_output=True, text=True, timeout=90)
        except FileNotFoundError:
            break
        except subprocess.TimeoutExpired:
            continue
        if out.returncode == 0 and out.stdout.strip():
            return out.stdout.strip()
    return None


def get(key, path, params, retries=5):
    """Return (status, parsed JSON or error string). Backs off on 429 and network errors."""
    url = BASE + path + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={HEADER: key, "accept": "application/json"})
    for attempt in range(retries):
        time.sleep(PAUSE)
        try:
            with urllib.request.urlopen(req, timeout=40) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8", "replace"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:200]
            if e.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(min(60, 5 * 2 ** attempt))
                continue
            return e.code, body
        except Exception as e:
            if attempt < retries - 1:
                time.sleep(min(60, 5 * 2 ** attempt))
                continue
            return 0, f"{type(e).__name__}: {e}"
    return 0, "no response"


def strip_net(token_id):
    """'solana_<mint>' -> '<mint>'"""
    if not token_id:
        return None
    return token_id.split("_", 1)[1] if token_id.startswith("solana_") else token_id


def rel_id(pool, name):
    return ((((pool.get("relationships") or {}).get(name) or {}).get("data")) or {}).get("id")


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def parse_page(body):
    """Return (pools, tokens_by_mint) from one feed page."""
    tokens = {}
    for inc in body.get("included") or []:
        if inc.get("type") != "token":
            continue
        a = inc.get("attributes") or {}
        mint = a.get("address") or strip_net(inc.get("id"))
        if mint:
            tokens[mint] = a
    pools = []
    for p in body.get("data") or []:
        a = p.get("attributes") or {}
        if not a.get("address"):
            continue
        pools.append({
            "pool_address": a["address"],
            "base_mint": strip_net(rel_id(p, "base_token")),
            "quote_mint": strip_net(rel_id(p, "quote_token")),
            "dex": rel_id(p, "dex"),
            "pool_name": a.get("name"),
            "pool_created_at": a.get("pool_created_at"),
            "reserve_in_usd": num(a.get("reserve_in_usd")),
            "fdv_usd": num(a.get("fdv_usd")),
        })
    return pools, tokens


def store(conn, pools, tokens):
    """Insert what is new. Return (new_pools, new_tokens)."""
    new_pools = new_tokens = 0
    stamp = now_iso()
    for p in pools:
        cur = conn.execute(
            "INSERT OR IGNORE INTO pools VALUES (?,?,?,?,?,?,?,?,?)",
            (p["pool_address"], p["base_mint"], p["quote_mint"], p["dex"], p["pool_name"],
             p["pool_created_at"], p["reserve_in_usd"], p["fdv_usd"], stamp),
        )
        new_pools += cur.rowcount
        mint = p["base_mint"]
        if not mint:
            continue
        a = tokens.get(mint) or {}
        row = conn.execute(
            "SELECT first_pool_created_at FROM tokens WHERE mint = ?", (mint,)
        ).fetchone()
        if row is None:
            conn.execute(
                "INSERT INTO tokens VALUES (?,?,?,?,?,?,?,?,?,?)",
                (mint, a.get("name"), a.get("symbol"), a.get("image_url"), a.get("decimals"),
                 a.get("coingecko_coin_id"), p["pool_address"], p["pool_created_at"],
                 p["dex"], stamp),
            )
            new_tokens += 1
        elif p["pool_created_at"] and (row[0] is None or p["pool_created_at"] < row[0]):
            # found an earlier pool for a token we already had (happens during backfill)
            conn.execute(
                "UPDATE tokens SET first_pool_address=?, first_pool_created_at=?, first_dex=? WHERE mint=?",
                (p["pool_address"], p["pool_created_at"], p["dex"], mint),
            )
    conn.commit()
    return new_pools, new_tokens


def record(conn, started, kind, pages, new_pools, new_tokens, calls, note=""):
    conn.execute("INSERT INTO polls VALUES (?,?,?,?,?,?,?)",
                 (started, kind, pages, new_pools, new_tokens, calls, note))
    conn.commit()


def poll(conn, key):
    """Read from page 1 until a full page holds nothing new."""
    started, pages, total_p, total_t, note = now_iso(), 0, 0, 0, ""
    for page in range(1, MAX_PAGES_PER_POLL + 1):
        if STOP["now"]:
            break
        status, body = get(key, FEED, {"include": "base_token,dex", "page": page})
        if status != 200 or not isinstance(body, dict):
            note = f"page {page} status {status}: {str(body)[:120]}"
            break
        pages = page
        pools, tokens = parse_page(body)
        if not pools:
            break
        n_p, n_t = store(conn, pools, tokens)
        total_p += n_p
        total_t += n_t
        if n_p == 0:
            break
    else:
        note = f"WARNING: no overlap after {MAX_PAGES_PER_POLL} pages; some launches may be missing"
    record(conn, started, "poll", pages, total_p, total_t, pages, note)
    log(f"poll: {pages} pages, {total_p} new pools, {total_t} new tokens" + (f"  [{note}]" if note else ""))
    return total_p


def backfill(conn, key, hours):
    """Page backwards until pools are older than the cutoff, or the feed ends."""
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
    started, page, total_p, total_t, note = now_iso(), 0, 0, 0, ""
    log(f"backfill: paging back to {cutoff} (this takes a while and several thousand calls)")
    while not STOP["now"]:
        page += 1
        status, body = get(key, FEED, {"include": "base_token,dex", "page": page})
        if status != 200 or not isinstance(body, dict):
            note = f"stopped at page {page}, status {status}: {str(body)[:120]}"
            break
        pools, tokens = parse_page(body)
        if not pools:
            note = f"feed ended at page {page}"
            break
        n_p, n_t = store(conn, pools, tokens)
        total_p += n_p
        total_t += n_t
        oldest = min((p["pool_created_at"] for p in pools if p["pool_created_at"]), default=None)
        if page % 100 == 0:
            log(f"backfill: page {page}, reached {oldest}, {total_p} pools, {total_t} tokens so far")
        if oldest and oldest < cutoff:
            note = f"reached cutoff at page {page}"
            break
    record(conn, started, "backfill", page, total_p, total_t, page, note)
    log(f"backfill done: {page} pages, {total_p} pools, {total_t} tokens  [{note}]")


def status(conn):
    pools = conn.execute("SELECT COUNT(*), MIN(pool_created_at), MAX(pool_created_at) FROM pools").fetchone()
    tokens = conn.execute("SELECT COUNT(*) FROM tokens").fetchone()[0]
    calls = conn.execute("SELECT COALESCE(SUM(calls),0) FROM polls").fetchone()[0]
    print(f"pools:  {pools[0]:,}  from {pools[1]} to {pools[2]}")
    print(f"tokens: {tokens:,}")
    print(f"API calls so far: {calls:,}")
    print("\nTokens launched per UTC day:")
    for day, n in conn.execute(
        "SELECT substr(first_pool_created_at,1,10), COUNT(*) FROM tokens GROUP BY 1 ORDER BY 1"
    ):
        print(f"  {day}  {n:,}")
    print("\nMost repeated names in the last 24 hours of data:")
    for name, n in conn.execute(
        """SELECT lower(trim(name)), COUNT(*) c FROM tokens
           WHERE first_pool_created_at >= (SELECT strftime('%Y-%m-%dT%H:%M:%SZ', MAX(pool_created_at), '-1 day') FROM pools)
             AND name IS NOT NULL GROUP BY 1 HAVING c >= 3 ORDER BY c DESC LIMIT 15"""
    ):
        print(f"  {n:>4}  {name}")
    warn = conn.execute("SELECT started_at, note FROM polls WHERE note LIKE 'WARNING%' ORDER BY started_at DESC LIMIT 5").fetchall()
    if warn:
        print("\nGap warnings:")
        for w in warn:
            print(f"  {w[0]}  {w[1]}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "launches.db"))
    ap.add_argument("--interval", type=int, default=90)
    ap.add_argument("--backfill-hours", type=float, default=48)
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--status", action="store_true")
    args = ap.parse_args()

    conn = sqlite3.connect(args.db)
    conn.executescript(SCHEMA)

    if args.status:
        status(conn)
        return

    key = load_key()
    if not key:
        print("No API key. Set CG_API_KEY, or check the field name with: op item get Coingecko --vault dev",
              file=sys.stderr)
        sys.exit(1)

    signal.signal(signal.SIGINT, lambda *_: STOP.update(now=True))
    signal.signal(signal.SIGTERM, lambda *_: STOP.update(now=True))

    log(f"database: {args.db}")
    empty = conn.execute("SELECT COUNT(*) FROM pools").fetchone()[0] == 0
    if empty and args.backfill_hours > 0:
        backfill(conn, key, args.backfill_hours)

    while not STOP["now"]:
        poll(conn, key)
        if args.once:
            break
        for _ in range(args.interval):
            if STOP["now"]:
                break
            time.sleep(1)
    log("stopped cleanly")


if __name__ == "__main__":
    main()
