"""Validator: an edition is written only if every field matches a fresh database read.

Two layers:
1. The whole edition is rebuilt from a fresh read and compared field by field,
   so no value can be altered or added without detection.
2. Independent SQL checks re-derive the numbers a reader sees (tokens seen,
   busiest hour, each story's count, first and last launch, every token row)
   without the grouping code, plus the editorial checks: exact headline
   template, no quotation marks, nothing that fails the blocklist.

P0 has no model restyle, so a headline must equal the template filled with the
SQL count, theme and window. A restyle will need its own gate.
"""

from datetime import date, timedelta

from . import db, headline
from .edition import ATTRIBUTION, FIRST_EDITION_DAY, FRONT_PAGE_STORIES, build
from .normalise import has_quotation


def check_headline(text, count, theme, minutes):
    """Return a list of problems; empty means the headline passes."""
    problems = []
    expected = headline.write(count, theme, minutes)
    if text != expected:
        problems.append(f"differs from the template {expected!r}")
    if has_quotation(text):
        problems.append("contains a quotation mark")
    return problems


def _diff(want, got, path="edition"):
    if isinstance(want, dict) and isinstance(got, dict):
        out = []
        for k in sorted(want.keys() | got.keys()):
            if k not in got:
                out.append(f"{path}.{k} missing")
            elif k not in want:
                out.append(f"{path}.{k} is not part of an edition")
            else:
                out += _diff(want[k], got[k], f"{path}.{k}")
        return out
    if isinstance(want, list) and isinstance(got, list):
        if len(want) != len(got):
            return [f"{path} has {len(got)} items, recomputed {len(want)}"]
        return [x for i, (a, b) in enumerate(zip(want, got)) for x in _diff(a, b, f"{path}[{i}]")]
    if want == got and type(want) is type(got):
        return []
    return [f"{path} {got!r} != recomputed {want!r}"]


def validate(conn, edition, blocklist):
    """Return a list of problems; empty means the edition may be written."""
    day = date.fromisoformat(edition["covers"])
    keep = (edition.get("method") or {}).get("stories_kept", FRONT_PAGE_STORIES)
    try:
        generated = db.parse(edition.get("generated_at"))
    except (TypeError, ValueError):
        generated = None
    expected, _ = build(conn, day, blocklist, keep=keep, now=generated)
    p = _diff(expected, {k: v for k, v in edition.items() if k != "validation"})

    if edition.get("attribution") != ATTRIBUTION:
        p.append("attribution missing or altered")
    if edition.get("edition_date") != (day + timedelta(days=1)).isoformat():
        p.append("edition_date is not the day after the covered day")
    if edition.get("edition_number") != (day - FIRST_EDITION_DAY).days + 1:
        p.append("edition_number does not follow from the covered day")

    n = edition.get("numbers", {})
    seen = db.count_for_day(conn, day)
    if n.get("tokens_seen") != seen:
        p.append(f"tokens_seen {n.get('tokens_seen')} != SQL count {seen}")
    hour, hour_tokens = db.busiest_hour(conn, day) or ("00", 0)
    if n.get("busiest_hour_utc") != {"hour": int(hour), "tokens": hour_tokens}:
        p.append(f"busiest_hour_utc {n.get('busiest_hour_utc')} != SQL {hour}:00 ({hour_tokens})")
    try:
        p += _check_stories(conn, day, edition["stories"], blocklist)
    except (KeyError, TypeError, IndexError) as e:
        p.append(f"malformed story: {e!r}")
    return p


def _check_stories(conn, day, stories, blocklist):
    p = []
    used = set()
    previous = None
    for i, s in enumerate(stories, 1):
        label = f"story {i} ({s['theme']!r})"
        mints = [t["mint"] for t in s["tokens"]]
        if s["rank"] != i:
            p.append(f"{label}: rank {s['rank']} out of order")
        if len(set(mints)) != len(mints):
            p.append(f"{label}: duplicate mints")
        if used & set(mints):
            p.append(f"{label}: mints shared with an earlier story")
        used |= set(mints)
        if previous is not None and s["count"] > previous:
            p.append(f"{label}: count {s['count']} above the story ranked before it")
        previous = s["count"]

        count, first, last = db.story_stats(conn, day, mints)
        if s["count"] != count or len(mints) != count:
            p.append(f"{label}: count {s['count']} with {len(mints)} tokens != SQL count {count}")
        if (s["first_launch"], s["last_launch"]) != (first, last):
            p.append(f"{label}: first/last {s['first_launch']}/{s['last_launch']} != SQL {first}/{last}")
        if first and last:
            minutes = headline.window_minutes(db.parse(first), db.parse(last))
            if s["window_minutes"] != minutes:
                p.append(f"{label}: window_minutes {s['window_minutes']} != {minutes} from SQL")
            p += [f"{label}: headline {x}" for x in check_headline(s["headline"], count, s["theme"], minutes)]

        stored = db.tokens_by_mint(conn, mints)
        for t in s["tokens"]:
            row = stored.get(t["mint"])
            if row is None or any(t[k] != row[k] for k in ("name", "symbol", "launched_at", "dex", "pool")):
                p.append(f"{label}: token {t['mint']} differs from the database")
            if blocklist.hit(t["name"], t["symbol"]):
                p.append(f"{label}: token {t['mint']} fails the blocklist")
        if blocklist.hit(s["theme"], *(v["example"] for v in s["variants"])):
            p.append(f"{label}: theme or a variant name fails the blocklist")
    return p
