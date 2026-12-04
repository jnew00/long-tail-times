-- Which saved headlines go beside which front-page story, chosen before the edition is
-- built. The builder reads them from here, so a rebuild gives the same edition.
CREATE TABLE IF NOT EXISTS news_links (
    covers    TEXT    NOT NULL,          -- the covered UTC day
    story_key TEXT    NOT NULL,          -- the story's root_key
    position  INTEGER NOT NULL,
    url       TEXT    NOT NULL REFERENCES news (url),
    PRIMARY KEY (covers, story_key, position)
);

-- One row per covered day once the choice has been made, even when nothing matched.
CREATE TABLE IF NOT EXISTS news_picks (
    covers     TEXT PRIMARY KEY,
    chosen_by  TEXT NOT NULL,            -- the model that chose
    chosen_at  TEXT NOT NULL,
    stories    INTEGER NOT NULL,         -- stories that had candidates
    candidates INTEGER NOT NULL
);

-- Once an edition is published, its news choices are as fixed as the edition.
CREATE TRIGGER IF NOT EXISTS news_links_kept_insert BEFORE INSERT ON news_links
WHEN NEW.covers IN (SELECT covers FROM editions)
BEGIN SELECT RAISE(ABORT, 'news for a published edition is fixed'); END;
CREATE TRIGGER IF NOT EXISTS news_links_kept_delete BEFORE DELETE ON news_links
WHEN OLD.covers IN (SELECT covers FROM editions)
BEGIN SELECT RAISE(ABORT, 'news for a published edition is fixed'); END;
CREATE TRIGGER IF NOT EXISTS news_links_kept_update BEFORE UPDATE ON news_links
WHEN OLD.covers IN (SELECT covers FROM editions)
BEGIN SELECT RAISE(ABORT, 'news for a published edition is fixed'); END;
CREATE TRIGGER IF NOT EXISTS news_picks_kept_insert BEFORE INSERT ON news_picks
WHEN NEW.covers IN (SELECT covers FROM editions)
BEGIN SELECT RAISE(ABORT, 'news for a published edition is fixed'); END;
CREATE TRIGGER IF NOT EXISTS news_picks_kept_delete BEFORE DELETE ON news_picks
WHEN OLD.covers IN (SELECT covers FROM editions)
BEGIN SELECT RAISE(ABORT, 'news for a published edition is fixed'); END;
CREATE TRIGGER IF NOT EXISTS news_picks_kept_update BEFORE UPDATE ON news_picks
WHEN OLD.covers IN (SELECT covers FROM editions)
BEGIN SELECT RAISE(ABORT, 'news for a published edition is fixed'); END;
