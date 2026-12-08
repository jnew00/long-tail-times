-- Each follow-up member's launch time as the edition before published it. The collector can
-- move a token's first_pool_created_at earlier when it finds an older pool; the follow-up keeps
-- the published time, so its launch order and the validator's check of it never change.
ALTER TABLE followup_members ADD COLUMN launched_at TEXT NOT NULL DEFAULT '';
