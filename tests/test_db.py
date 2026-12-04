import sqlite3
import unittest
from unittest import mock

import support
from builder import db

SLOW = "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 5000000) SELECT COUNT(*) FROM c"


class QueryBudgetTest(unittest.TestCase):
    def test_a_read_past_the_budget_is_interrupted(self):
        conn = support.memory_db()
        with mock.patch.object(db, "QUERY_BUDGET", 0.0):
            with self.assertRaises(sqlite3.OperationalError):
                db._run(conn, SLOW, one=True)
        self.assertEqual(db._run(conn, "SELECT COUNT(*) FROM tokens", one=True)[0], 67)
        conn.close()


if __name__ == "__main__":
    unittest.main()
