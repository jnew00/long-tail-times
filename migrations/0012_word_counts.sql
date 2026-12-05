-- R15: for each published day, how many of its kept tokens use each word in their name (the
-- builder's theme words: normalised words, and each with a glued "coin" or "token" taken off).
-- Saved with the day's edition, or by the publish job for a day published before this table.
-- A row, once written, stands.
CREATE TABLE IF NOT EXISTS word_counts (
    covers TEXT NOT NULL,
    word   TEXT NOT NULL,
    count  INTEGER NOT NULL,
    PRIMARY KEY (covers, word)
);

CREATE TRIGGER IF NOT EXISTS word_counts_kept_update BEFORE UPDATE ON word_counts
BEGIN SELECT RAISE(ABORT, 'a word count is fixed'); END;
CREATE TRIGGER IF NOT EXISTS word_counts_kept_delete BEFORE DELETE ON word_counts
BEGIN SELECT RAISE(ABORT, 'a word count is fixed'); END;
