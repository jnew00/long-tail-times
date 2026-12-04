import sqlite3
import unittest
from unittest import mock

import support
from builder import db
from builder.blocklist import Blocklist
from builder.edition import build
from builder.validate import validate

SLOW = "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 5000000) SELECT COUNT(*) FROM c"


class QueryBudgetTest(unittest.TestCase):
    def test_a_read_past_the_budget_is_interrupted(self):
        conn = support.memory_db()
        with mock.patch.object(db, "QUERY_BUDGET", 0.0):
            with self.assertRaises(sqlite3.OperationalError):
                db._run(conn, SLOW, one=True)
        self.assertEqual(db._run(conn, "SELECT COUNT(*) FROM tokens", one=True)[0], 67)
        conn.close()


class GuardedConnection:
    """Counts statements run without _run's progress handler in place."""

    def __init__(self, conn):
        self.conn, self.guarded, self.unguarded = conn, False, 0

    def set_progress_handler(self, handler, n):
        self.guarded = handler is not None
        self.conn.set_progress_handler(handler, n)

    def execute(self, *args):
        self.unguarded += not self.guarded
        return self.conn.execute(*args)


class EveryReadIsBoundedTest(unittest.TestCase):
    def test_build_and_validate_only_read_through_run(self):
        conn = support.memory_db()
        guarded = GuardedConnection(conn)
        bl = Blocklist.load()
        edition, _ = build(guarded, support.DAY, bl)
        self.assertEqual(validate(guarded, edition, bl), [])
        self.assertEqual(guarded.unguarded, 0)
        conn.close()


if __name__ == "__main__":
    unittest.main()
