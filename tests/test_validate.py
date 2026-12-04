import copy
import unittest
from unittest import mock

import support
from builder.blocklist import Blocklist
from builder.edition import build
from builder.validate import check_headline, validate

GOOD = "294 tokens named for GLOVA launched in 14 hours 35 minutes."


class CheckHeadlineTest(unittest.TestCase):
    def test_template_passes(self):
        self.assertEqual(check_headline(GOOD, 294, "GLOVA", 875), [])
        self.assertEqual(check_headline("6 tokens named for GTA 6 launched in 1 hour.", 6, "GTA 6", 60), [])
        self.assertEqual(check_headline("6 tokens named for in launched in 7 minutes.", 6, "in", 7), [])

    def test_anything_but_the_template_is_rejected(self):
        for bad in (
            GOOD.replace("294", "295"),                                   # wrong count
            "-" + GOOD,                                                   # signed
            GOOD.replace("14 hours", ".14 hours"),                        # fractional
            "294 tokens named for GLOVA launched in 35 hours 14 minutes.",  # swapped
            GOOD[:-1] + ", up 12 on the day.",                            # extra number
            GOOD[:-1] + ". A trillion followed.",                         # number word
            "294 tokens named for GLOVA will launch in 14 hours 35 minutes. Insiders coordinated the pump.",
        ):
            self.assertTrue(check_headline(bad, 294, "GLOVA", 875), bad)

    def test_printed_numbers_are_checked_without_the_writer(self):
        def buggy(count, theme, minutes, write=__import__("builder.headline").headline.write):
            return write(count + 1 if count >= 1000 else count, theme, minutes)
        with mock.patch("builder.headline.write", buggy):
            problems = check_headline(buggy(1294, "GLOVA", 875), 1294, "GLOVA", 875)
        self.assertIn("printed count 1,295 is not 1294", problems)

    def test_rejects_a_theme_that_reads_as_prose(self):
        theme = "GLOVA. Prices will double. More GLOVA"
        text = f"6 tokens named for {theme} launched in 7 minutes."
        self.assertIn("theme does not print as a single name", check_headline(text, 6, theme, 7))

    def test_rejects_quotation_marks_even_inside_the_theme(self):
        for theme in ('"GLOVA"', "＂GLOVA＂", "「GLOVA」", "“GLOVA”", "'GLOVA'", "❝GLOVA❞"):
            text = GOOD.replace("GLOVA", theme)
            self.assertIn("contains a quotation mark", check_headline(text, 294, theme, 875), theme)
        self.assertEqual(check_headline(GOOD.replace("GLOVA", "It's GLOVA"), 294, "It's GLOVA", 875), [])


class ValidateEditionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = support.memory_db()
        cls.bl = Blocklist.load()
        cls.edition, _ = build(cls.conn, support.DAY, cls.bl)

    @classmethod
    def tearDownClass(cls):
        cls.conn.close()

    def problems(self, mutate):
        e = copy.deepcopy(self.edition)
        mutate(e)
        return validate(self.conn, e, self.bl)

    def test_built_edition_passes(self):
        self.assertEqual(validate(self.conn, self.edition, self.bl), [])

    def test_blocks_a_deliberately_wrong_headline(self):
        def wrong(e):
            s = e["stories"][0]
            s["headline"] = s["headline"].replace(str(s["count"]), str(s["count"] + 1), 1)
        self.assertTrue(any("headline differs from the template" in p for p in self.problems(wrong)))

    def test_blocks_any_altered_or_added_value(self):
        def theme(e):
            s = e["stories"][0]
            s["headline"] = s["headline"].replace(s["theme"], "Solana")
            s["theme"] = "Solana"
        mutations = {
            "story count": lambda e: e["stories"][0].update(count=e["stories"][0]["count"] + 1),
            "token removed": lambda e: e["stories"][0]["tokens"].pop(),
            "theme renamed": theme,
            "variant count": lambda e: e["stories"][0]["variants"][0].update(count=999999),
            "span80": lambda e: e["stories"][0].update(span80_seconds=999999),
            "tokens_seen": lambda e: e["numbers"].update(tokens_seen=e["numbers"]["tokens_seen"] + 1),
            "busiest hour": lambda e: e["numbers"]["busiest_hour_utc"].update(tokens=1),
            "edition_number": lambda e: e.update(edition_number=999999),
            "edition_date": lambda e: e.update(edition_date="1999-01-01"),
            "collection_started": lambda e: e["method"].update(collection_started="1999-01-01T00:00:00Z"),
            "min_story_tokens": lambda e: e["method"].update(min_story_tokens=2),
            "attribution": lambda e: e.pop("attribution"),
            "added field": lambda e: e["numbers"].update(rugs=12),
            "story dropped": lambda e: e["stories"].pop(),
            "story limit lowered": lambda e: (e["method"].update(stories_kept=1), e.update(stories=e["stories"][:1])),
            "generated_at": lambda e: e.update(generated_at="1999-01-01T00:00:00Z"),
        }
        for name, mutate in mutations.items():
            self.assertTrue(self.problems(mutate), name)


if __name__ == "__main__":
    unittest.main()
