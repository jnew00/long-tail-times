import unittest

import support  # noqa: F401  (puts the repo root on sys.path)
from builder.normalise import display, key, normalise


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


if __name__ == "__main__":
    unittest.main()
