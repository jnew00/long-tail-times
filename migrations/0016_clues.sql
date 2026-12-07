-- R24 clues: what a front-page story's tokens link to, from CoinGecko's token info, one row per
-- token looked up. twitter is the info's twitter_handle as given (NULL for none); websites the
-- JSON array it gave ('[]' for none, or when the token had no info).
CREATE TABLE IF NOT EXISTS token_links (
    mint       TEXT PRIMARY KEY,
    twitter    TEXT,
    websites   TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);

-- Whether an X account that tokens link to may be named: public 1 for a widely known public
-- figure or organisation, 0 for anyone else or when the model was unsure. handle is lowercase.
CREATE TABLE IF NOT EXISTS x_accounts (
    handle    TEXT PRIMARY KEY,
    public    INTEGER NOT NULL,
    judged_by TEXT NOT NULL,
    judged_at TEXT NOT NULL
);

-- Who wrote each post a clue may name, from X's public oEmbed endpoint: author is the lowercase
-- handle of the post's account, NULL when X did not return the post. A post is named only under
-- its author's handle.
CREATE TABLE IF NOT EXISTS x_posts (
    id         TEXT PRIMARY KEY,
    author     TEXT,
    checked_at TEXT NOT NULL
);
