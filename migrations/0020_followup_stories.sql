-- The follow-up box for every story of the edition before, not only its lead (from No. 8).
-- followup_stories names each story with a page in that edition (the front-page list, then the
-- regulars), as published; followup_members lists its tokens in launch order, position 1 the
-- first launched. followups keeps one row a day, for the lead, and its completed_at marks when
-- every pool of every story has a row in followup_pools. Rows, once written, stand.
CREATE TABLE IF NOT EXISTS followup_stories (
    covers   TEXT NOT NULL,    -- the day whose edition prints the follow-up
    rank     INTEGER NOT NULL, -- the story's rank in the edition before
    story_id TEXT NOT NULL,    -- its id there, the story in story_counts
    theme    TEXT NOT NULL,
    headline TEXT NOT NULL,    -- as published; the regulars strip does not print it
    tokens   INTEGER NOT NULL,
    PRIMARY KEY (covers, rank)
);

CREATE TABLE IF NOT EXISTS followup_members (
    covers   TEXT NOT NULL,
    rank     INTEGER NOT NULL,
    position INTEGER NOT NULL, -- 1 for the story's first token launched
    mint     TEXT NOT NULL,
    PRIMARY KEY (covers, rank, position)
);
CREATE INDEX IF NOT EXISTS followup_members_mint ON followup_members(covers, mint);

CREATE TRIGGER IF NOT EXISTS followup_stories_kept_update BEFORE UPDATE ON followup_stories
BEGIN SELECT RAISE(ABORT, 'a follow-up is fixed'); END;
CREATE TRIGGER IF NOT EXISTS followup_stories_kept_delete BEFORE DELETE ON followup_stories
BEGIN SELECT RAISE(ABORT, 'a follow-up is fixed'); END;
CREATE TRIGGER IF NOT EXISTS followup_members_kept_update BEFORE UPDATE ON followup_members
BEGIN SELECT RAISE(ABORT, 'a follow-up is fixed'); END;
CREATE TRIGGER IF NOT EXISTS followup_members_kept_delete BEFORE DELETE ON followup_members
BEGIN SELECT RAISE(ABORT, 'a follow-up is fixed'); END;
