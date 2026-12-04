-- CoinGecko's crypto news feed (/news), saved every 30 minutes. The feed keeps only its
-- latest 400 headlines, so anything not saved here is gone.
CREATE TABLE IF NOT EXISTS news (
    url              TEXT PRIMARY KEY,
    title            TEXT NOT NULL,
    source_name      TEXT,
    author           TEXT,
    posted_at        TEXT NOT NULL,
    related_coin_ids TEXT,            -- JSON array of CoinGecko coin ids
    first_seen_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS news_posted_at ON news (posted_at);

-- One row per news poll, so a gap in collection is visible (kept apart from polls, which
-- the builder reads to decide that a day is complete).
CREATE TABLE IF NOT EXISTS news_polls (
    started_at TEXT,
    pages      INTEGER,
    new_items  INTEGER,
    note       TEXT
);
