-- CoinGecko's is_nsfw flag, checked once per name and symbol before a token is shown. The
-- flag says whether "the token's name or symbol matches the GeckoTerminal NSFW keyword list",
-- so one token stands for every token with the same pair. is_nsfw is NULL when CoinGecko had
-- no info for the token checked; such names are not shown either. A check, once made, stands:
-- published editions were built from these rows.
CREATE TABLE IF NOT EXISTS nsfw_checks (
    name       TEXT NOT NULL,
    symbol     TEXT NOT NULL, -- '' when the token has none
    mint       TEXT NOT NULL, -- the token that was checked
    is_nsfw    INTEGER,
    checked_at TEXT NOT NULL,
    PRIMARY KEY (name, symbol)
);

CREATE TRIGGER IF NOT EXISTS nsfw_checks_kept_update BEFORE UPDATE ON nsfw_checks
BEGIN SELECT RAISE(ABORT, 'an nsfw check is fixed'); END;
CREATE TRIGGER IF NOT EXISTS nsfw_checks_kept_delete BEFORE DELETE ON nsfw_checks
BEGIN SELECT RAISE(ABORT, 'an nsfw check is fixed'); END;
