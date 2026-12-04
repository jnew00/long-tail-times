import copy
import unittest

import support
from builder.blocklist import Blocklist
from builder.edition import build
from builder.validate import check_headline, validate

GOOD = "294 tokens named for GLOVA launched in 14 hours 35 minutes."


class CheckHeadlineTest(unittest.TestCase):
    def test_template_passes(self):
        self.assertEqual(check_headline(GOOD, 294, "GLOVA", 875), [])
        self.assertEqual(check_headline("6 tokens named for GTA 6 launched in 1 hour.", 6, "GTA 6", 60), [])

    def test_blocks_a_wrong_count(self):
        bad = GOOD.replace("294", "295")
        self.assertIn("token count is not 294", check_headline(bad, 294, "GLOVA", 875))

    def test_blocks_an_extra_number(self):
        bad = GOOD.replace(".", ", up 12 on the day.")
        self.assertTrue(check_headline(bad, 294, "GLOVA", 875))

    def test_blocks_a_number_in_words(self):
        bad = "Two hundred and ninety-four tokens named for GLOVA launched in 14 hours 35 minutes."
        self.assertIn("contains a number written as a word", check_headline(bad, 294, "GLOVA", 875))

    def test_blocks_a_quotation(self):
        bad = GOOD.replace("GLOVA", '"GLOVA"')
        self.assertIn("contains a quotation mark", check_headline(bad, 294, "GLOVA", 875))

    def test_blocks_swapped_hours_and_minutes(self):
        bad = "294 tokens named for GLOVA launched in 35 hours 14 minutes."
        self.assertTrue(check_headline(bad, 294, "GLOVA", 875))


class ValidateEditionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = support.memory_db()
        cls.bl = Blocklist.load()
        cls.edition, _ = build(cls.conn, support.DAY, cls.bl)

    def check(self, mutate):
        e = copy.deepcopy(self.edition)
        mutate(e)
        return validate(self.conn, e, self.bl)

    def test_built_edition_passes(self):
        self.assertEqual(validate(self.conn, self.edition, self.bl), [])

    def test_blocks_a_deliberately_wrong_headline(self):
        def wrong(e):
            s = e["stories"][0]
            s["headline"] = s["headline"].replace(str(s["count"]), str(s["count"] + 1), 1)
        self.assertTrue(any("headline token count" in p for p in self.check(wrong)))

    def test_blocks_a_wrong_story_count(self):
        def wrong(e):
            e["stories"][0]["count"] += 1
        self.assertTrue(any("SQL count" in p for p in self.check(wrong)))

    def test_blocks_a_tampered_token_list(self):
        def wrong(e):
            e["stories"][0]["tokens"].pop()
        self.assertTrue(self.check(wrong))

    def test_blocks_a_wrong_numbers_box(self):
        def wrong(e):
            e["numbers"]["tokens_seen"] += 1
            e["numbers"]["busiest_hour_utc"]["tokens"] += 1
        problems = self.check(wrong)
        self.assertTrue(any("tokens_seen" in p for p in problems))
        self.assertTrue(any("busiest_hour_utc" in p for p in problems))

    def test_blocks_a_missing_attribution(self):
        self.assertIn("attribution missing or altered", self.check(lambda e: e.pop("attribution")))


if __name__ == "__main__":
    unittest.main()
