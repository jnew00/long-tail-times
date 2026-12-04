import contextlib
import io
import json
import os
import tempfile
import unittest
from datetime import date
from unittest import mock

import support
from builder import __main__ as cli
from builder.blocklist import Blocklist
from builder.edition import NotReady, build


class EditionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = support.memory_db()
        cls.edition, cls.analysis = build(cls.conn, support.DAY, Blocklist.load())

    @classmethod
    def tearDownClass(cls):
        cls.conn.close()

    def sql(self, q, *args):
        return self.conn.execute(q, args).fetchone()[0]

    def test_numbers_match_sql(self):
        n = self.edition["numbers"]
        day_count = self.sql("SELECT COUNT(*) FROM tokens WHERE first_pool_created_at >= '2026-12-03' "
                             "AND first_pool_created_at < '2026-12-04'")
        self.assertEqual(n["tokens_seen"], day_count)
        self.assertEqual(n["tokens_seen"], 65)   # 67 in the fixture, 2 outside the day
        self.assertEqual(self.edition["filtered"], {"blocklisted": 9, "unnamed": 2})

    def test_stories_from_the_fixture(self):
        got = {s["theme"]: s["count"] for s in self.edition["stories"]}
        self.assertEqual(got, {"GLOVA": 6, "dogbaton": 6, "Quantum Inu": 6,
                               "WRAPPED GTA": 5, "MONEYY": 5, "OP_CAT": 5})
        self.assertEqual(self.edition["numbers"]["stories"], 6)
        self.assertEqual(self.edition["numbers"]["tokens_in_stories"], 33)
        counts = [s["count"] for s in self.edition["stories"]]
        self.assertEqual(counts, sorted(counts, reverse=True))

    def test_blocked_tokens_never_appear(self):
        # Unfiltered, the five 2 Fucking Apes and the five Warren Buffets (one blocked by
        # its symbol, WARREN RIP) would each make a story.
        blocked = {t["mint"] for t in self.analysis["blocked"]}
        shown = {t["mint"] for s in self.edition["stories"] for t in s["tokens"]}
        self.assertEqual(len(blocked), 9)
        self.assertFalse(blocked & shown)
        self.assertFalse({"2 Fucking Apes", "Warren Buffet"} & {s["theme"] for s in self.edition["stories"]})

    def test_a_story_without_a_printable_theme_stays_off_the_front_page(self):
        conn = support.memory_db()
        for i in range(7):
            conn.execute("INSERT INTO tokens (mint, name, symbol, first_pool_created_at, first_dex) "
                         "VALUES (?, 'Buy now. Moon soon', 'BNMS', ?, 'pump-fun')",
                         (f"prose{i}", f"2026-12-03T12:0{i}:00Z"))
        edition, analysis = build(conn, support.DAY, Blocklist.load())
        conn.close()
        self.assertEqual(analysis["stories"][0]["count"], 7)
        self.assertIsNone(analysis["stories"][0]["theme"])
        self.assertEqual(edition["numbers"]["stories"], 7)
        self.assertEqual([s["rank"] for s in edition["stories"]], list(range(1, 7)))
        self.assertNotIn("prose0", {t["mint"] for s in edition["stories"] for t in s["tokens"]})

    def test_end_edits_do_not_merge(self):
        self.assertNotIn("POP_CAT", {t["name"] for s in self.edition["stories"] for t in s["tokens"]})

    def test_edition_metadata(self):
        e = self.edition
        self.assertEqual((e["covers"], e["edition_date"], e["edition_number"]), ("2026-12-03", "2026-12-04", 2))
        self.assertTrue(e["backfilled"])
        self.assertEqual(e["attribution"], "Data by Coingecko API")

    def test_refuses_incomplete_or_early_days(self):
        for day in (date(2026, 12, 4), date(2026, 12, 1)):
            with self.assertRaises(NotReady):
                build(self.conn, day, Blocklist.load())


class CliTest(unittest.TestCase):
    def test_writes_a_validated_edition_and_refuses_an_incomplete_day(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = support.file_db(os.path.join(tmp, "launches.db"))
            out = os.path.join(tmp, "out")
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                ok = cli.main(["--date", "2026-12-03", "--db", db, "--out", out, "--review", "5"])
                not_ready = cli.main(["--date", "2026-12-04", "--db", db, "--out", out])
            self.assertEqual((ok, not_ready), (0, 2))
            with open(os.path.join(out, "editions", "2026-12-03.json"), encoding="utf-8") as f:
                edition = json.load(f)
            self.assertTrue(edition["validation"]["passed"])
            self.assertTrue(os.path.exists(os.path.join(out, "review", "2026-12-03.md")))
            self.assertFalse(os.path.exists(os.path.join(out, "editions", "2026-12-04.json")))

    def test_a_failed_validation_writes_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = support.file_db(os.path.join(tmp, "launches.db"))
            out = os.path.join(tmp, "out")
            real_build = cli.build

            def corrupted(*args, **kwargs):   # the real validator must catch the candidate itself
                edition, analysis = real_build(*args, **kwargs)
                edition["stories"][0]["count"] += 1
                return edition, analysis

            with mock.patch.object(cli, "build", corrupted), \
                    contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                code = cli.main(["--date", "2026-12-03", "--db", db, "--out", out, "--review", "5"])
            self.assertEqual(code, 1)
            self.assertFalse(os.path.exists(out))


if __name__ == "__main__":
    unittest.main()
