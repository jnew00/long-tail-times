"""Assemble one edition (one UTC day) as a JSON-ready dict."""

from datetime import date, datetime, timedelta, timezone

from . import db, group, headline
from .normalise import key, normalise

FIRST_EDITION_DAY = date(2026, 12, 2)   # first complete UTC day in launches.db
FRONT_PAGE_STORIES = 9                  # lead + 8
ATTRIBUTION = "Data by Coingecko API"
SETTLE = timedelta(minutes=10)          # a poll must start this long after the day ends


class NotReady(Exception):
    pass


def check_ready(conn, day):
    """Raise NotReady unless the collector covers the whole day. Returns coverage."""
    earliest, first_live, latest = db.coverage(conn)
    start, end = (db.parse(t) for t in db.day_bounds(day))
    if day < FIRST_EDITION_DAY:
        raise NotReady(f"editions start on {FIRST_EDITION_DAY}")
    if earliest is None or db.parse(earliest) > start:
        raise NotReady(f"collection starts at {earliest}, after {db.iso(start)}")
    if latest is None or db.parse(latest) < end + SETTLE:
        raise NotReady(f"latest poll started at {latest}; need one after {db.iso(end + SETTLE)}")
    return earliest, first_live, latest


def analyse(rows, blocklist):
    """Blocklist, normalise and group one day's rows. Pure: no database access."""
    kept, blocked, unnamed = [], [], []
    for r in rows:
        hit = blocklist.hit(r["name"], r["symbol"])
        if hit:
            blocked.append({**r, "category": hit[0], "term": hit[1]})
            continue
        k = key(normalise(r["name"]))
        if not k:
            unnamed.append(r)
            continue
        kept.append({**r, "key": k, "launched": db.parse(r["launched_at"])})
    stories = group.build_stories(kept)
    in_stories = sum(s["count"] for s in stories)
    mc_name, mc_count = group.most_copied(kept)
    return {
        "rows": len(rows),
        "kept": kept,
        "blocked": blocked,
        "unnamed": unnamed,
        "stories": stories,
        "numbers": {
            "stories": len(stories),
            "tokens_in_stories": in_stories,
            "share_in_stories": round(in_stories / len(rows), 4) if rows else 0.0,
            "most_copied": {"name": mc_name, "count": mc_count},
        },
        "filtered": {"blocklisted": len(blocked), "unnamed": len(unnamed)},
    }


def story_json(s, rank):
    first, last = s["tokens"][0]["launched"], s["tokens"][-1]["launched"]
    minutes = headline.window_minutes(first, last)
    return {
        "rank": rank,
        "theme": s["theme"],
        "count": s["count"],
        "first_launch": db.iso(first),
        "last_launch": db.iso(last),
        "window_minutes": minutes,
        "headline": headline.write(s["count"], s["theme"], minutes),
        "span80_seconds": s["span80_seconds"],
        "variants": s["variants"],
        "tokens": [
            {k: t[k] for k in ("mint", "name", "symbol", "launched_at", "dex", "pool")}
            for t in s["tokens"]
        ],
    }


def build(conn, day, blocklist, keep=FRONT_PAGE_STORIES, now=None):
    """Return (edition dict, analysis). Raises NotReady for an incomplete day."""
    earliest, first_live, _ = check_ready(conn, day)
    rows = db.tokens_for_day(conn, day)
    a = analyse(rows, blocklist)
    hour, hour_tokens = db.busiest_hour(conn, day) or ("00", 0)
    start = db.parse(db.day_bounds(day)[0])
    edition = {
        "schema": 1,
        "covers": day.isoformat(),
        "edition_date": (day + timedelta(days=1)).isoformat(),
        "edition_number": (day - FIRST_EDITION_DAY).days + 1,
        "backfilled": first_live is None or db.parse(first_live) > start,
        "generated_at": db.iso(now or datetime.now(timezone.utc)),
        "attribution": ATTRIBUTION,
        "numbers": {
            "tokens_seen": len(rows),
            **a["numbers"],
            "busiest_hour_utc": {"hour": int(hour), "tokens": hour_tokens},
        },
        "filtered": a["filtered"],
        "method": {
            **group.method(),
            "blocklist_sha256": blocklist.sha256,
            "collection_started": earliest,
            "first_live_poll": first_live,
            "first_dex": db.first_dex_counts(conn, day),
            "with_coingecko_coin_id": db.with_coin_id(conn, day),
            "stories_kept": keep,
        },
        # Front page: the top stories whose name prints as a theme. Every story still counts in numbers.
        "stories": [story_json(s, rank) for rank, s in
                    enumerate([s for s in a["stories"] if s["theme"]][:keep], 1)],
    }
    return edition, a
