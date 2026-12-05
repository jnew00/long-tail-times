-- The follow-up box: the previous edition's lead story a day later. followups names the
-- story; followup_pools holds what CoinGecko reported for each of its tokens' pools when the
-- next edition was being published. completed_at is set once, when every pool has a row.
CREATE TABLE IF NOT EXISTS followups (
    covers       TEXT PRIMARY KEY, -- the day whose edition prints the follow-up
    about        TEXT NOT NULL,    -- the covered day of the edition it follows up
    theme        TEXT NOT NULL,
    headline     TEXT NOT NULL,    -- that edition's lead headline, as published
    tokens       INTEGER NOT NULL, -- tokens in that lead story
    completed_at TEXT
);

CREATE TABLE IF NOT EXISTS followup_pools (
    covers         TEXT NOT NULL,
    mint           TEXT NOT NULL,
    pool_address   TEXT NOT NULL,
    reserve_in_usd REAL,           -- NULL when CoinGecko returned no such pool or no reserve
    checked_at     TEXT NOT NULL,
    PRIMARY KEY (covers, pool_address)
);
CREATE INDEX IF NOT EXISTS followup_pools_mint ON followup_pools(covers, mint);

CREATE TRIGGER IF NOT EXISTS followups_fixed BEFORE UPDATE ON followups
WHEN NEW.covers IS NOT OLD.covers OR NEW.about IS NOT OLD.about OR NEW.theme IS NOT OLD.theme
  OR NEW.headline IS NOT OLD.headline OR NEW.tokens IS NOT OLD.tokens
  OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS NOT OLD.completed_at)
BEGIN SELECT RAISE(ABORT, 'a follow-up is fixed'); END;
CREATE TRIGGER IF NOT EXISTS followups_kept BEFORE DELETE ON followups
BEGIN SELECT RAISE(ABORT, 'a follow-up is fixed'); END;
CREATE TRIGGER IF NOT EXISTS followup_pools_kept_update BEFORE UPDATE ON followup_pools
BEGIN SELECT RAISE(ABORT, 'a follow-up check is fixed'); END;
CREATE TRIGGER IF NOT EXISTS followup_pools_kept_delete BEFORE DELETE ON followup_pools
BEGIN SELECT RAISE(ABORT, 'a follow-up check is fixed'); END;
