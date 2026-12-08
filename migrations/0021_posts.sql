-- Each edition posted once to X by the publish job once it is anchored (src/publisher/post.ts).
-- A row is claimed before posting; attempts counts the tries, and after MAX_ATTEMPTS failures
-- the edition is not posted. post_id and posted_at are set once the post is made.
CREATE TABLE IF NOT EXISTS posts (
    edition_date TEXT NOT NULL,
    network      TEXT NOT NULL, -- 'x'
    attempts     INTEGER NOT NULL DEFAULT 0,
    started_at   TEXT NOT NULL,
    post_id      TEXT,
    posted_at    TEXT,
    PRIMARY KEY (edition_date, network)
);

CREATE TRIGGER IF NOT EXISTS posts_fixed BEFORE UPDATE ON posts
WHEN OLD.post_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a post is fixed'); END;
