-- R24 clues: a web search for what a front-page story's names refer to, one row per story
-- searched. url, title and source are the page the search returned (NULL when it found none);
-- published is the date the search engine gives for the page (YYYY-MM-DD, NULL when it gives
-- none). sensitive 1 keeps the story off the front page: the page or the names concern violence,
-- abuse, a minor, sexual content, a slur, a private individual or a private person's death; it
-- stays off for the next 7 days too, so it never returns as a regular.
CREATE TABLE IF NOT EXISTS story_checks (
    covers     TEXT    NOT NULL,         -- the covered UTC day
    story_key  TEXT    NOT NULL,         -- the story's root_key
    story_id   TEXT    NOT NULL,         -- what the story is called from day to day (storyId)
    theme      TEXT    NOT NULL,
    url        TEXT,
    title      TEXT,
    source     TEXT,
    published  TEXT,
    sensitive  INTEGER NOT NULL,
    checked_by TEXT    NOT NULL,
    checked_at TEXT    NOT NULL,
    PRIMARY KEY (covers, story_key)
);

-- The post's author's display name on X, from oEmbed; NULL when X gave none.
ALTER TABLE x_posts ADD COLUMN name TEXT;

-- The display names an account was judged with, as a JSON array: a clue prints only one of them.
ALTER TABLE x_accounts ADD COLUMN names TEXT;

-- Accounts judged from the handle alone are judged again with their display names.
DELETE FROM x_accounts;
