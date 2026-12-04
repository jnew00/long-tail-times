"""Token-name normalisation (PRD pipeline step 3)."""

import unicodedata

FILLER = frozenset({"coin", "token", "official"})

APOSTROPHES = frozenset("'’`")
QUOTE_MARKS = frozenset('"＂「」『』〝〞〟‚„‟﹁﹂﹃﹄')


def _is_quote(c):
    """Any quotation mark or apostrophe: ASCII, typographic (Unicode Pi/Pf), CJK brackets."""
    return c in QUOTE_MARKS or c in APOSTROPHES or unicodedata.category(c) in ("Pi", "Pf")


def _in_word(s, i):
    return 0 < i < len(s) - 1 and s[i - 1].isalnum() and s[i + 1].isalnum()


def normalise(name):
    """Lowercase, fold compatibility forms and accents, delete quotation marks and
    apostrophes, replace other punctuation and emoji with spaces, drop filler words.
    Returns words joined by single spaces."""
    if not name:
        return ""
    s = unicodedata.normalize("NFKC", name).casefold()
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
    s = unicodedata.normalize("NFC", s)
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
    """A token name fit for a headline: no quotation marks, single spaces.
    Only deletes characters that normalise() also deletes, so the blocklist
    sees the same letters a reader does."""
    s = unicodedata.normalize("NFKC", name or "")
    s = "".join(c for i, c in enumerate(s) if not (_is_quote(c) and not (c in APOSTROPHES and _in_word(s, i))))
    return " ".join(s.split())
