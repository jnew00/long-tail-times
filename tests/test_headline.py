import unittest
from datetime import datetime, timezone

import support  # noqa: F401
from builder.headline import format_window, window_minutes, write


class HeadlineTest(unittest.TestCase):
    def test_window_rounds_up_to_the_minute(self):
        a = datetime(2026, 12, 3, 0, 0, 0, tzinfo=timezone.utc)
        self.assertEqual(window_minutes(a, a), 1)
        self.assertEqual(window_minutes(a, a.replace(minute=2, second=1)), 3)

    def test_window_format(self):
        self.assertEqual(format_window(1), "1 minute")
        self.assertEqual(format_window(60), "1 hour")
        self.assertEqual(format_window(61), "1 hour 1 minute")
        self.assertEqual(format_window(1416), "23 hours 36 minutes")

    def test_template(self):
        self.assertEqual(write(1294, "GLOVA", 875),
                         "1,294 tokens named for GLOVA launched in 14 hours 35 minutes.")


if __name__ == "__main__":
    unittest.main()
