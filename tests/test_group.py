import unittest
from datetime import datetime, timedelta, timezone

import support  # noqa: F401
from builder.group import build_stories, merge, near

T0 = datetime(2026, 12, 3, tzinfo=timezone.utc)


def tokens(k, n, start_min=0, step_min=1, name=None):
    return [{"key": k, "name": name or k, "mint": f"{k}-{i}",
             "launched": T0 + timedelta(minutes=start_min + i * step_min)} for i in range(n)]


class NearTest(unittest.TestCase):
    def test_doubled_letters_merge(self):
        self.assertTrue(near("moneyy", "moneyyy"))
        self.assertTrue(near("money", "moneyy"))

    def test_internal_typos_merge(self):
        self.assertTrue(near("quantum", "quantium"))        # added letter
        self.assertTrue(near("quantuminu", "quantusinu"))   # substitution
        self.assertTrue(near("quantumcat", "qauntumcat"))   # adjacent swap

    def test_edits_at_either_end_do_not_merge(self):
        self.assertFalse(near("opcat", "popcat"))
        self.assertFalse(near("pumpkin", "pumpkinu"))
        self.assertFalse(near("dogecoin", "cogecoin"))
        self.assertFalse(near("christmas", "christmax"))

    def test_short_keys_and_digit_changes_do_not_merge(self):
        self.assertFalse(near("donkey", "monkey"))
        self.assertFalse(near("stnks", "stenks"))
        self.assertFalse(near("trump2024x", "trump2025x"))


class MergeTest(unittest.TestCase):
    def test_no_chaining_through_an_attached_variant(self):
        toks = tokens("quantumcat", 6) + tokens("quantuscat", 2) + tokens("quantusbat", 1)
        groups = merge(toks)
        self.assertEqual(groups["quantumcat"], ["quantumcat", "quantuscat"])
        self.assertIn("quantusbat", groups)   # one edit from quantuscat, two from the root


class BuildStoriesTest(unittest.TestCase):
    def test_minimum_size_and_rank_by_count_then_tightness(self):
        toks = (tokens("loose", 6, step_min=60) + tokens("tight", 6, step_min=1)
                + tokens("biggest", 7) + tokens("small", 4))
        stories = build_stories(toks)
        self.assertEqual([s["root_key"] for s in stories], ["biggest", "tight", "loose"])
        self.assertEqual([s["rank"] for s in stories], [1, 2, 3])

    def test_theme_is_the_most_common_name(self):
        toks = tokens("glova", 3, name="GLOVA") + tokens("glova", 2, name="Glova")
        for i, t in enumerate(toks):
            t["mint"] = f"m{i}"
        self.assertEqual(build_stories(toks)[0]["theme"], "GLOVA")


if __name__ == "__main__":
    unittest.main()
