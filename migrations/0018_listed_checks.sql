-- R24 clues: whether CoinGecko already lists a coin with a front-page story's most common name and
-- symbol, from its /search endpoint, one row per story checked: a coin on another Solana address
-- than the story's tokens, the token they copy. coin_id is NULL when CoinGecko lists none.
CREATE TABLE IF NOT EXISTS listed_checks (
    covers      TEXT    NOT NULL,        -- the covered UTC day
    story_key   TEXT    NOT NULL,        -- the story's root_key
    story_id    TEXT    NOT NULL,        -- what the story is called from day to day (storyId)
    name        TEXT,                    -- the story's most common name and symbol, as searched
    symbol      TEXT,
    coin_id     TEXT,
    coin_name   TEXT,
    coin_symbol TEXT,
    coin_rank   INTEGER,                 -- CoinGecko's market cap rank, NULL when it gives none
    checked_at  TEXT    NOT NULL,
    PRIMARY KEY (covers, story_key)
);
