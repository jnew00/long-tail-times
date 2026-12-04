import unittest

import support  # noqa: F401
from builder.blocklist import Blocklist


class BlocklistTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bl = Blocklist.load()

    def test_stem_matches_inside_words(self):
        self.assertEqual(self.bl.hit("2 Fucking Apes", "2FA"), ("profanity", "fuck"))

    def test_word_matches_whole_words(self):
        self.assertEqual(self.bl.hit("Callout or he dies", "Jimmy"), ("death", "dies"))

    def test_quotation_marks_cannot_hide_a_blocked_word(self):
        self.assertEqual(self.bl.hit('as"sassination'), ("violence", "assassination"))   # deleted by display
        self.assertEqual(self.bl.hit("Moon“Death”"), ("death", "death"))                # separates words
        self.assertEqual(self.bl.hit('x\'ki"ll\'y'), ("violence", "kill"))              # as display shows it
        self.assertEqual(self.bl.hit("ra'pe"), ("violence", "rape"))                     # in-word apostrophe

    def test_symbol_is_checked(self):
        self.assertEqual(self.bl.hit("Positive Approval Trend", "FUCK"), ("profanity", "fuck"))

    def test_no_false_positives_on_real_names(self):
        for name in ("Cockroach", "Post Quantum Cockroach", "Bamboo Brawler",
                     "FUTURO NAZIONALE", "Baby Doge", "Skill Issue", "Grape"):
            self.assertIsNone(self.bl.hit(name), name)

    def test_has_a_file_hash(self):
        self.assertEqual(len(self.bl.sha256), 64)


if __name__ == "__main__":
    unittest.main()
