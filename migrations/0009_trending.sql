-- Searched versus minted (R14): CoinGecko's trending searches (/search/trending), the coins and
-- categories most searched on CoinGecko over the past 24 hours. The endpoint keeps no history,
-- so the publish job saves one list per covered day, taken in the first hour after the day
-- ends, when its 24 hours are about the edition's. Prices in the response are not saved.
CREATE TABLE IF NOT EXISTS trending (
    covers   TEXT NOT NULL,     -- the day whose edition prints the list
    kind     TEXT NOT NULL CHECK (kind IN ('coin', 'category')),
    rank     INTEGER NOT NULL,  -- CoinGecko's order, 1 = most searched
    id       TEXT NOT NULL,     -- CoinGecko coin id, or category id
    name     TEXT NOT NULL,
    symbol   TEXT,              -- coins only
    taken_at TEXT NOT NULL,     -- the same for every row of a day
    PRIMARY KEY (covers, kind, rank)
);

CREATE TRIGGER IF NOT EXISTS trending_kept_update BEFORE UPDATE ON trending
BEGIN SELECT RAISE(ABORT, 'a saved trending list is fixed'); END;
CREATE TRIGGER IF NOT EXISTS trending_kept_delete BEFORE DELETE ON trending
BEGIN SELECT RAISE(ABORT, 'a saved trending list is fixed'); END;
