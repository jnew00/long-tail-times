"""Validator: every number in an edition is checked against a fresh database read.

check_headline() is also the gate for any later model restyle (R4): the theme
must appear verbatim once, and once it is masked the only numbers allowed are
the token count, the hours and the minutes, each in its own place.
"""

import re
from collections import Counter
from datetime import date

from . import db, headline
from .edition import ATTRIBUTION, analyse

QUOTES = re.compile(r'["“”„‟«»‹›]')
LOOSE_APOSTROPHE = re.compile(r"(?<!\w)['‘’`]|['‘’`](?!\w)")
NUMBER = re.compile(r"\d[\d,]*")
NUMBER_WORDS = re.compile(
    r"\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|"
    r"fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|"
    r"sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|dozens?|"
    r"half|quarter|single|double|triple)\b",
    re.IGNORECASE,
)


def _num(s):
    return int(s.replace(",", ""))


def _labelled(text, unit):
    return [_num(n) for n in re.findall(r"(\d[\d,]*)(?:\s+[^\W\d]+){0,2}?\s+" + unit + r"\b", text)]


def check_headline(text, count, theme, minutes):
    """Return a list of problems; empty means the headline passes."""
    problems = []
    if not theme:
        return ["empty theme"]
    if text.count(theme) != 1:
        problems.append("theme does not appear verbatim exactly once")
    rest = text.replace(theme, " ", 1)
    if QUOTES.search(text) or LOOSE_APOSTROPHE.search(text):
        problems.append("contains a quotation mark")
    if NUMBER_WORDS.search(rest):
        problems.append("contains a number written as a word")
    hours, mins = divmod(minutes, 60)
    if _labelled(rest, "tokens?") != [count]:
        problems.append(f"token count is not {count:,}")
    if _labelled(rest, "hours?") != ([hours] if hours else []):
        problems.append(f"hours are not {hours}")
    if _labelled(rest, "minutes?") != ([mins] if mins else []):
        problems.append(f"minutes are not {mins}")
    expected = Counter([count] + ([hours] if hours else []) + ([mins] if mins else []))
    if Counter(_num(n) for n in NUMBER.findall(rest)) != expected:
        problems.append("contains a number other than the count, hours and minutes")
    return problems


def validate(conn, edition, blocklist):
    """Return a list of problems; empty means the edition may be written."""
    p = []
    day = date.fromisoformat(edition["covers"])
    n = edition["numbers"]

    if edition.get("attribution") != ATTRIBUTION:
        p.append("attribution missing or altered")

    seen = db.count_for_day(conn, day)
    if n["tokens_seen"] != seen:
        p.append(f"tokens_seen {n['tokens_seen']} != SQL count {seen}")
    hour, hour_tokens = db.busiest_hour(conn, day) or ("00", 0)
    if n["busiest_hour_utc"] != {"hour": int(hour), "tokens": hour_tokens}:
        p.append(f"busiest_hour_utc {n['busiest_hour_utc']} != SQL {hour}:00 ({hour_tokens})")
    if edition["method"]["first_dex"] != db.first_dex_counts(conn, day):
        p.append("first_dex breakdown differs from SQL")
    if edition["method"]["with_coingecko_coin_id"] != db.with_coin_id(conn, day):
        p.append("with_coingecko_coin_id differs from SQL")

    # Recompute the grouping from a fresh read of the day.
    fresh = analyse(db.tokens_for_day(conn, day), blocklist)
    for field, value in fresh["numbers"].items():
        if n.get(field) != value:
            p.append(f"numbers.{field} {n.get(field)!r} != recomputed {value!r}")
    if edition["filtered"] != fresh["filtered"]:
        p.append(f"filtered {edition['filtered']} != recomputed {fresh['filtered']}")
    if len(edition["stories"]) > len(fresh["stories"]):
        p.append("more stories than the recomputation found")

    used = set()
    previous = None
    for i, s in enumerate(edition["stories"], 1):
        label = f"story {i} ({s.get('theme')!r})"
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
        minutes = headline.window_minutes(db.parse(first), db.parse(last)) if first and last else None
        if s["window_minutes"] != minutes:
            p.append(f"{label}: window_minutes {s['window_minutes']} != {minutes} from SQL")
        if minutes is not None:
            p += [f"{label}: headline {x}" for x in check_headline(s["headline"], count, s["theme"], minutes)]

        stored = db.tokens_by_mint(conn, mints)
        for t in s["tokens"]:
            row = stored.get(t["mint"])
            if row is None or any(t[k] != row[k] for k in ("name", "symbol", "launched_at", "dex", "pool")):
                p.append(f"{label}: token {t['mint']} differs from the database")
            if blocklist.hit(t["name"], t["symbol"]):
                p.append(f"{label}: token {t['mint']} fails the blocklist")
        if blocklist.hit(s["theme"]):
            p.append(f"{label}: theme fails the blocklist")
        if i <= len(fresh["stories"]):
            if sorted(mints) != sorted(t["mint"] for t in fresh["stories"][i - 1]["tokens"]):
                p.append(f"{label}: tokens differ from the recomputed story {i}")
    return p
