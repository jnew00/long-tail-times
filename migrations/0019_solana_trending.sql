-- Trending on Solana (R14, from No. 7, in place of the trending table's CoinGecko searches):
-- GeckoTerminal's trending Solana pools over the 24 hours before the list is taken
-- (/onchain/networks/solana/trending_pools?duration=24h), one row per base token in the list's
-- order. The endpoint keeps no history, so the publish job saves one list per covered day, taken
-- in the first hour after the day ends, as soon as it arrives. Each token's is_nsfw flag is then
-- checked like any shown name, in nsfw_checks. Prices, volumes and reserves are not saved.
CREATE TABLE IF NOT EXISTS solana_trending (
    covers   TEXT    NOT NULL,      -- the day whose edition prints the list
    rank     INTEGER NOT NULL,      -- 1 = the token of the top trending pool
    mint     TEXT    NOT NULL,      -- the pool's base token
    pool     TEXT    NOT NULL,      -- its first pool in the list
    name     TEXT    NOT NULL,
    symbol   TEXT,
    taken_at TEXT    NOT NULL,      -- the same for every row of a day
    PRIMARY KEY (covers, rank)
);

CREATE TRIGGER IF NOT EXISTS solana_trending_kept_update BEFORE UPDATE ON solana_trending
BEGIN SELECT RAISE(ABORT, 'a saved trending list is fixed'); END;
CREATE TRIGGER IF NOT EXISTS solana_trending_kept_delete BEFORE DELETE ON solana_trending
BEGIN SELECT RAISE(ABORT, 'a saved trending list is fixed'); END;
