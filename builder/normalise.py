"""Token-name normalisation (PRD pipeline step 3) and the display rules for names."""

import functools
import re
import unicodedata

FILLER = frozenset({"coin", "token", "official"})

APOSTROPHES = frozenset("'’`")
# NFKC turns double and triple primes (″ ‴ ⁗ ‶ ‷) into runs of ′ and ‵, so those count as quotes too.
QUOTE_MARKS = frozenset("「」『』﹁﹂﹃﹄〝〞〟″‶〃′‵")

MAX_THEME_WORDS = 8
ABBREVIATIONS = frozenset("mr mrs ms dr st jr sr vs mt ft no".split())
_SENTENCE_BREAK = re.compile(r"(\S*?)([.!?;:])\s")


@functools.lru_cache(maxsize=4096)
def _is_quote(c):
    """Any quotation mark or apostrophe: Unicode Pi/Pf, any character named as a
    quotation mark or apostrophe (including ornaments such as ❝ ❞), CJK brackets, primes."""
    if c in APOSTROPHES or c in QUOTE_MARKS or unicodedata.category(c) in ("Pi", "Pf"):
        return True
    name = unicodedata.name(c, "")
    return "QUOTATION" in name or "APOSTROPHE" in name


def _in_word(s, i):
    return 0 < i < len(s) - 1 and s[i - 1].isalnum() and s[i + 1].isalnum()


def normalise(name, drop_quotes=False):
    """Lowercase, fold compatibility forms and accents, replace punctuation and
    emoji with spaces, drop filler words. Returns words joined by single spaces.
    drop_quotes deletes quotation marks instead, as display() does; the blocklist
    checks both forms."""
    if not name:
        return ""
    s = unicodedata.normalize("NFKC", name).casefold()
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
    s = unicodedata.normalize("NFC", s)
    if drop_quotes:
        s = "".join(c for c in s if not _is_quote(c))
    s = "".join(c if c.isalnum() else " " for c in s)
    return " ".join(w for w in s.split() if w not in FILLER)


def key(normalised):
    """Exact-match key: the normalised name without spaces."""
    return normalised.replace(" ", "")


def has_quotation(text):
    """True if text has a quotation mark, other than an apostrophe inside a word."""
    s = unicodedata.normalize("NFKC", text or "")
    return any(_is_quote(c) and not (c in APOSTROPHES and _in_word(s, i)) for i, c in enumerate(s))


def display(name):
    """A token name as a reader sees it: no quotation marks, single spaces."""
    s = unicodedata.normalize("NFKC", name or "")
    s = "".join(c for i, c in enumerate(s) if not (_is_quote(c) and not (c in APOSTROPHES and _in_word(s, i))))
    return " ".join(s.split())


def printable_theme(name):
    """The name as a headline theme, or None if it reads as more than a name:
    over MAX_THEME_WORDS words, or a second sentence (". ", "! ", "? ", "; ", ": ").
    A full stop after an initial or a common abbreviation (U.S., Mr.) is allowed.
    Trailing punctuation is dropped."""
    s = display(name).rstrip(".!?,;: ")
    if not s or len(s.split()) > MAX_THEME_WORDS:
        return None
    for m in _SENTENCE_BREAK.finditer(s):
        last = re.sub(r"\W", "", m.group(1).split(".")[-1])
        if not (m.group(2) == "." and (len(last) == 1 or last.lower() in ABBREVIATIONS)):
            return None
    return s
