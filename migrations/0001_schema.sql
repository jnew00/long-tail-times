-- The collector's tables, as in collector.py's SCHEMA, plus a lease that keeps
-- two scheduled polls from overlapping.
CREATE TABLE IF NOT EXISTS pools (
    pool_address    TEXT PRIMARY KEY,
    base_mint       TEXT,
    quote_mint      TEXT,
    dex             TEXT,
    pool_name       TEXT,
    pool_created_at TEXT,
    reserve_in_usd  REAL,
    fdv_usd         REAL,
    collected_at    TEXT
);
CREATE INDEX IF NOT EXISTS pools_created ON pools(pool_created_at);
CREATE INDEX IF NOT EXISTS pools_base ON pools(base_mint);

CREATE TABLE IF NOT EXISTS tokens (
    mint                  TEXT PRIMARY KEY,
    name                  TEXT,
    symbol                TEXT,
    image_url             TEXT,
    decimals              INTEGER,
    coingecko_coin_id     TEXT,
    first_pool_address    TEXT,
    first_pool_created_at TEXT,
    first_dex             TEXT,
    first_seen_at         TEXT
);
CREATE INDEX IF NOT EXISTS tokens_first ON tokens(first_pool_created_at);

CREATE TABLE IF NOT EXISTS polls (
    started_at  TEXT,
    kind        TEXT,
    pages       INTEGER,
    new_pools   INTEGER,
    new_tokens  INTEGER,
    calls       INTEGER,
    note        TEXT
);

CREATE TABLE IF NOT EXISTS lease (
    name   TEXT PRIMARY KEY,
    holder TEXT,
    until  TEXT
);
