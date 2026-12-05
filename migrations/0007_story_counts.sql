-- Each day's stories and their token counts, saved when the day's edition is published, so a
-- later edition can say how many tokens a theme had on earlier days without grouping those
-- days again. story is the theme word, or the normalised name of a single-name story. A row,
-- once written, stands: later editions were built from it.
CREATE TABLE IF NOT EXISTS story_counts (
    covers TEXT NOT NULL,
    story  TEXT NOT NULL,
    count  INTEGER NOT NULL,
    PRIMARY KEY (covers, story)
);

CREATE TRIGGER IF NOT EXISTS story_counts_kept_update BEFORE UPDATE ON story_counts
BEGIN SELECT RAISE(ABORT, 'a story count is fixed'); END;
CREATE TRIGGER IF NOT EXISTS story_counts_kept_delete BEFORE DELETE ON story_counts
BEGIN SELECT RAISE(ABORT, 'a story count is fixed'); END;
