"""Shared test helpers: load the real-data fixture into SQLite with the collector's schema."""

import json
import os
import sqlite3
import sys
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from collector import SCHEMA  # noqa: E402

FIXTURE = os.path.join(ROOT, "tests", "fixtures", "tokens_2026-12-03.json")
DAY = date(2026, 12, 3)


def fixture():
    with open(FIXTURE, encoding="utf-8") as f:
        return json.load(f)


def load_into(conn):
    data = fixture()
    conn.executescript(SCHEMA)
    for t in data["tokens"]:
        conn.execute(f"INSERT INTO tokens ({','.join(t)}) VALUES ({','.join('?' * len(t))})", list(t.values()))
    for p in data["polls"]:
        conn.execute(f"INSERT INTO polls ({','.join(p)}) VALUES ({','.join('?' * len(p))})", list(p.values()))
    conn.commit()
    return conn


def memory_db():
    return load_into(sqlite3.connect(":memory:"))


def file_db(path):
    conn = load_into(sqlite3.connect(path))
    conn.close()
    return path
