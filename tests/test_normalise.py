import unittest

import support  # noqa: F401  (puts the repo root on sys.path)
from builder.normalise import display, has_quotation, key, normalise, printable_theme


class NormaliseTest(unittest.TestCase):
    def test_folds_case_punctuation_emoji_accents_and_filler(self):
        self.assertEqual(normalise("🐸 Moon Frog"), "moon frog")
        self.assertEqual(normalise("OP_CAT"), "op cat")
        self.assertEqual(normalise("Post-Quantum Cat"), "post quantum cat")
        self.assertEqual(normalise("Quantum Coin"), "quantum")
        self.assertEqual(normalise("OFFICIAL TRUMP TOKEN"), "trump")
        self.assertEqual(normalise("𝐆𝐋𝐎𝐕𝐀"), "glova")
        self.assertEqual(normalise("Schrödinger cat"), "schrodinger cat")
        self.assertEqual(normalise("🚀"), "")

    def test_key_drops_spaces(self):
        self.assertEqual(key(normalise("$OP_CAT")), key(normalise("op cat")))

    def test_display_removes_quotation_marks_but_keeps_apostrophes(self):
        self.assertEqual(display('"GLOVA"'), "GLOVA")
        self.assertEqual(display("It's Not Over"), "It's Not Over")
        self.assertEqual(display("'quoted'  name"), "quoted name")
        self.assertEqual(display("＂GLOVA＂"), "GLOVA")
        self.assertEqual(display("「GLOVA」"), "GLOVA")

    def test_quotation_marks_split_words_for_grouping(self):
        self.assertEqual(key(normalise("Moon“Coin”")), key(normalise("Moon")))
        self.assertEqual(normalise('as"sassination', drop_quotes=True), "assassination")

    def test_has_quotation(self):
        self.assertTrue(has_quotation('"GLOVA"'))
        self.assertTrue(has_quotation("「GLOVA」"))
        self.assertTrue(has_quotation("'GLOVA'"))
        self.assertTrue(has_quotation("❝GLOVA❞"))
        self.assertTrue(has_quotation("″GLOVA″"))
        self.assertEqual(display("‶GLOVA‷"), "GLOVA")
        self.assertFalse(has_quotation("It's GLOVA"))
        self.assertEqual(display("❝GLOVA❞"), "GLOVA")

    def test_printable_theme_is_one_name(self):
        self.assertEqual(printable_theme("It's Not Over."), "It's Not Over")
        self.assertEqual(printable_theme("U.S. Army Inu"), "U.S. Army Inu")
        self.assertEqual(printable_theme("Mr. Beast"), "Mr. Beast")
        for prose in ("GLOVA. Prices will double. More GLOVA", "Pump it! Moon", "Re: GLOVA",
                      "one two three four five six seven eight nine"):
            self.assertIsNone(printable_theme(prose), prose)


if __name__ == "__main__":
    unittest.main()
