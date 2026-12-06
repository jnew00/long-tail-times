-- Numbered copies: each reservation holds a number within its edition until its transaction
-- lands or expires. Reservations the reader pays for are recorded too (free = 0), since they
-- also hold a number. Copies made before this have no number.
ALTER TABLE collect_issues ADD COLUMN serial INTEGER;
ALTER TABLE collect_issues ADD COLUMN free INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX IF NOT EXISTS collect_issues_serial ON collect_issues (edition_date, serial) WHERE serial IS NOT NULL AND landed IS NOT 0;
