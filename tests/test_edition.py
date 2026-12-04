import contextlib
import io
import json
import os
import tempfile
import unittest
from datetime import date

import support
from builder import __main__ as cli
from builder.blocklist import Blocklist
from builder.edition import NotReady, build


class EditionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = support.memory_db()
        cls.edition, cls.analysis = build(cls.conn, support.DAY, Blocklist.load())

    def sql(self, q, *args):
        return self.conn.execute(q, args).fetchone()[0]

    def test_numbers_match_sql(self):
        n = self.edition["numbers"]
        day_count = self.sql("SELECT COUNT(*) FROM tokens WHERE first_pool_created_at >= '2026-12-03' "
                             "AND first_pool_created_at < '2026-12-04'")
        self.assertEqual(n["tokens_seen"], day_count)
        self.assertEqual(n["tokens_seen"], 57)   # 59 in the fixture, 2 outside the day
        self.assertEqual(self.edition["filtered"], {"blocklisted": 5, "unnamed": 2})

    def test_stories_from_the_fixture(self):
        got = {s["theme"]: s["count"] for s in self.edition["stories"]}
        self.assertEqual(got, {"GLOVA": 6, "dogbaton": 6, "Quantum Inu": 6,
                               "WRAPPED GTA": 5, "MONEYY": 5, "OP_CAT": 5})
        self.assertEqual(self.edition["numbers"]["stories"], 6)
        self.assertEqual(self.edition["numbers"]["tokens_in_stories"], 33)
        counts = [s["count"] for s in self.edition["stories"]]
        self.assertEqual(counts, sorted(counts, reverse=True))

    def test_blocked_names_never_appear(self):
        names = {t["name"].lower() for s in self.edition["stories"] for t in s["tokens"]}
        self.assertFalse({"2 fucking apes", "callout or he dies", "positive approval trend"} & names)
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


if __name__ == "__main__":
    unittest.main()
