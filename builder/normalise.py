"""Token-name normalisation (PRD pipeline step 3)."""

import re
import unicodedata

FILLER = frozenset({"coin", "token", "official"})

_QUOTES = re.compile(r'["“”„‟«»‹›]')
_LOOSE_APOSTROPHE = re.compile(r"(?<!\w)['‘’]|['‘’](?!\w)")


def normalise(name):
    """Lowercase, fold compatibility forms and accents, replace punctuation and
    emoji with spaces, drop filler words. Returns words joined by single spaces."""
    if not name:
        return ""
    s = unicodedata.normalize("NFKC", name).casefold()
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
    s = unicodedata.normalize("NFC", s)
    s = "".join(c if c.isalnum() else " " for c in s)
    return " ".join(w for w in s.split() if w not in FILLER)


def key(normalised):
    """Exact-match key: the normalised name without spaces."""
    return normalised.replace(" ", "")


def display(name):
    """A token name fit for a headline: no quotation marks, single spaces."""
    s = unicodedata.normalize("NFKC", name or "")
    s = _QUOTES.sub("", s)
    s = _LOOSE_APOSTROPHE.sub("", s)
    return " ".join(s.split())
