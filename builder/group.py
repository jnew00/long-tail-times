"""Grouping and ranking (PRD pipeline steps 5 and 6), without embeddings.

Exact: tokens whose normalised keys are equal form one group.
Near-exact: exact groups are walked largest first; each one attaches to an
existing root group whose key is one typo away, or becomes a root itself.
Only roots are matched against, so a chain of one-edit steps never merges.
An edit at either end is not a typo: it usually changes the name
(popcat/opcat, pumpkin/pumpkinu, dogecoin/cogecoin). Only doubling or undoubling
a letter is allowed there.
"""

import math
from collections import Counter, defaultdict

from .normalise import display, printable_theme

MIN_STORY = 5
NEAR_STRETCH_MIN = 4  # a doubled or undoubled letter (moneyy/moneyyy): shorter key length
NEAR_INDEL_MIN = 7    # any other letter added or dropped, not at either end: shorter key length
NEAR_SUB_MIN = 8      # one substitution or adjacent swap, not at either end: key length


def method():
    return {
        "unit": "distinct base-token mint, dated by its first pool's pool_created_at",
        "min_story_tokens": MIN_STORY,
        "near_exact": (
            f"one letter doubled or undoubled when the shorter key has >= {NEAR_STRETCH_MIN} chars; "
            f"one letter added or dropped, not at either end, when the shorter key has >= {NEAR_INDEL_MIN} chars; "
            f"one substitution or adjacent swap, not at either end, when the keys have >= {NEAR_SUB_MIN} chars; "
            "digits must be identical; no chaining"
        ),
        "rank": "token count, then the 10th-90th percentile launch span (shorter first), then theme",
    }


def _digits(k):
    return "".join(c for c in k if c.isdigit())


def _deletions(k):
    return {k} | {k[:i] + k[i + 1:] for i in range(len(k))}


def one_edit(a, b):
    """'indel', 'sub' or 'swap' if a and b are exactly one such edit apart, else None."""
    if a == b or abs(len(a) - len(b)) > 1:
        return None
    if len(a) == len(b):
        diff = [i for i in range(len(a)) if a[i] != b[i]]
        if len(diff) == 1:
            return "sub"
        if (len(diff) == 2 and diff[1] == diff[0] + 1
                and a[diff[0]] == b[diff[1]] and a[diff[1]] == b[diff[0]]):
            return "swap"
        return None
    short, long_ = (a, b) if len(a) < len(b) else (b, a)
    i = 0
    while i < len(short) and short[i] == long_[i]:
        i += 1
    return "indel" if short[i:] == long_[i + 1:] else None


def near(a, b):
    kind = one_edit(a, b)
    if kind is None or _digits(a) != _digits(b):
        return False
    short, long_ = (a, b) if len(a) <= len(b) else (b, a)
    if kind != "indel":
        diff = [i for i in range(len(a)) if a[i] != b[i]]
        return len(short) >= NEAR_SUB_MIN and diff[0] > 0 and diff[-1] < len(a) - 1
    i = 0
    while i < len(short) and short[i] == long_[i]:
        i += 1
    doubled = (i > 0 and long_[i] == long_[i - 1]) or (i + 1 < len(long_) and long_[i] == long_[i + 1])
    if doubled:
        return len(short) >= NEAR_STRETCH_MIN
    return 0 < i < len(long_) - 1 and len(short) >= NEAR_INDEL_MIN


def merge(tokens):
    """tokens: dicts with 'key'. Returns {root_key: [member keys, root first]}."""
    exact = defaultdict(int)
    for t in tokens:
        exact[t["key"]] += 1
    size = {}                     # root key -> tokens so far
    members = {}                  # root key -> keys
    index = defaultdict(set)      # deletion variant -> root keys
    for k in sorted(exact, key=lambda k: (-exact[k], k)):
        best = None
        if len(k) >= NEAR_STRETCH_MIN:
            candidates = set()
            for v in _deletions(k):
                candidates |= index.get(v, set())
            matches = [r for r in candidates if near(k, r)]
            if matches:
                best = min(matches, key=lambda r: (-size[r], r))
        if best is None:
            members[k] = [k]
            size[k] = exact[k]
            for v in _deletions(k):
                index[v].add(k)
        else:
            members[best].append(k)
            size[best] += exact[k]
    return members


def _span80(times):
    """Seconds between the 10th and 90th percentile launch (nearest rank)."""
    n = len(times)
    lo = times[math.floor(0.1 * (n - 1))]
    hi = times[math.ceil(0.9 * (n - 1))]
    return int((hi - lo).total_seconds())


def _example(names):
    """Most common display form; ties go to the earliest (names are time-ordered)."""
    counts = Counter(display(n) for n in names)
    counts.pop("", None)
    return counts.most_common(1)[0][0] if counts else ""


def _theme(names):
    """Most common name that prints as a headline theme, or None if none does."""
    counts = Counter(printable_theme(n) for n in names)
    counts.pop(None, None)
    return counts.most_common(1)[0][0] if counts else None


def build_stories(tokens):
    """tokens: dicts with key, name, launched (datetime), mint. Kept tokens only.
    Returns every group of MIN_STORY or more, ranked, without headlines."""
    by_key = defaultdict(list)
    for t in sorted(tokens, key=lambda t: (t["launched"], t["mint"])):
        by_key[t["key"]].append(t)
    stories = []
    for root, keys in merge(tokens).items():
        group = sorted((t for k in keys for t in by_key[k]), key=lambda t: (t["launched"], t["mint"]))
        if len(group) < MIN_STORY:
            continue
        variants = sorted(
            ({"key": k, "count": len(by_key[k]), "example": _example(t["name"] for t in by_key[k])}
             for k in keys),
            key=lambda v: (-v["count"], v["key"]),
        )
        stories.append({
            "root_key": root,
            "theme": _theme(t["name"] for t in group),
            "count": len(group),
            "span80_seconds": _span80([t["launched"] for t in group]),
            "variants": variants,
            "tokens": group,
        })
    stories.sort(key=lambda s: (-s["count"], s["span80_seconds"], s["theme"] or "", s["root_key"]))
    for rank, s in enumerate(stories, 1):
        s["rank"] = rank
    return stories


def most_copied(tokens):
    """The largest exact-key group with a printable name: (name, count). Ties go to the key."""
    by_key = defaultdict(list)
    for t in sorted(tokens, key=lambda t: (t["launched"], t["mint"])):
        by_key[t["key"]].append(t)
    for k in sorted(by_key, key=lambda k: (-len(by_key[k]), k)):
        theme = _theme(t["name"] for t in by_key[k])
        if theme:
            return theme, len(by_key[k])
    return None, 0
