"""Blocklist (PRD pipeline step 4). Runs on name and symbol before grouping.

blocklist.txt lines are `category  match  term`:
  word  the term (one or more words) appears as whole words in the normalised text
  stem  the term appears anywhere in the text with spaces removed
"""

import hashlib
import os

from .normalise import display, key, normalise

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "blocklist.txt")


class Blocklist:
    def __init__(self, entries, sha256=None):
        self.sha256 = sha256
        self.words = []   # (category, term)
        self.stems = []
        for category, match, term in entries:
            term = normalise(term)
            if not term:
                continue
            if match == "word":
                self.words.append((category, term))
            elif match == "stem":
                self.stems.append((category, key(term)))
            else:
                raise ValueError(f"unknown match type {match!r} for {term!r}")

    @classmethod
    def load(cls, path=PATH):
        entries = []
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.split("#", 1)[0].strip()
                if not line:
                    continue
                category, match, term = line.split(None, 2)
                entries.append((category, match, term))
        return cls(entries, sha256=file_sha256(path))

    def hit(self, *texts):
        """Return (category, term) for the first match in any text, or None.
        Each text is checked three ways: quotation marks as spaces (Moon“Death”),
        quotation marks deleted (as"sassination), and as display() shows it."""
        for text in texts:
            forms = {normalise(text), normalise(text, drop_quotes=True), normalise(display(text))}
            for norm in filter(None, forms):
                padded = f" {norm} "
                for category, term in self.words:
                    if f" {term} " in padded:
                        return category, term
                compact = key(norm)
                for category, stem in self.stems:
                    if stem in compact:
                        return category, stem
        return None


def file_sha256(path=PATH):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()
