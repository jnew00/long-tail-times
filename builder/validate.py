"""Validator: an edition is written only if every field matches a fresh database read.

Two layers:
1. The whole edition is rebuilt from a fresh read and compared field by field,
   so no value can be altered or added without detection.
2. Independent SQL checks re-derive the numbers a reader sees (tokens seen,
   busiest hour, each story's count, first and last launch, every token row)
   without the grouping code, plus the editorial checks: exact headline
   template, no quotation marks, nothing that fails the blocklist.

P0 has no model restyle, so a headline must equal the template filled with the
SQL count, theme and window. A restyle will need its own gate. The printed
numbers are also parsed back independently of headline.write(), so a bug in the
writer cannot make both sides wrong in the same way.
"""

import re
from datetime import date, datetime, timedelta, timezone

from . import db, headline
from .edition import ATTRIBUTION, FIRST_EDITION_DAY, FRONT_PAGE_STORIES, build
from .normalise import has_quotation, printable_theme

PRINTED = re.compile(
    r"(?P<count>[1-9]\d{0,2}(?:,\d{3})*) tokens named for (?P<theme>.+) launched in "
    r"(?:(?P<hours>[1-9]\d*) hours?)?(?: (?=\d))?(?:(?P<minutes>[1-9]\d*) minutes?)?\."
)


def check_headline(text, count, theme, minutes):
    """Return a list of problems; empty means the headline passes."""
    problems = []
    expected = headline.write(count, theme, minutes)
    if text != expected:
        problems.append(f"differs from the template {expected!r}")
    m = PRINTED.fullmatch(text)
    if not m or not (m["hours"] or m["minutes"]):
        problems.append("does not parse as count, theme and window")
    else:
        if int(m["count"].replace(",", "")) != count:
            problems.append(f"printed count {m['count']} is not {count}")
        if m["theme"] != theme:
            problems.append("printed theme differs from the story theme")
        if (int(m["hours"] or 0), int(m["minutes"] or 0)) != divmod(minutes, 60):
            problems.append(f"printed window is not {minutes} minutes")
    if printable_theme(theme) != theme:
        problems.append("theme does not print as a single name")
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


def validate(conn, edition, blocklist, keep=FRONT_PAGE_STORIES):
    """Return a list of problems; empty means the edition may be written.
    keep is the builder's setting, never read from the edition itself."""
    p = []
    day = date.fromisoformat(edition["covers"])
    try:
        generated = db.parse(edition.get("generated_at"))
    except (TypeError, ValueError):
        generated = None
    day_end = db.parse(db.day_bounds(day)[1])
    if generated is None or not day_end <= generated <= datetime.now(timezone.utc) + timedelta(minutes=1):
        p.append(f"generated_at {edition.get('generated_at')!r} is not between the end of the day and now")
    expected, _ = build(conn, day, blocklist, keep=keep, now=generated)
    p += _diff(expected, {k: v for k, v in edition.items() if k != "validation"})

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
