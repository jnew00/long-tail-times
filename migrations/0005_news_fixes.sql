-- The front-page size the news was chosen for; a build with another size must choose again.
ALTER TABLE news_picks ADD COLUMN stories_kept INTEGER;

-- An update must not move a choice into a published day either.
DROP TRIGGER IF EXISTS news_links_kept_update;
CREATE TRIGGER news_links_kept_update BEFORE UPDATE ON news_links
WHEN OLD.covers IN (SELECT covers FROM editions) OR NEW.covers IN (SELECT covers FROM editions)
BEGIN SELECT RAISE(ABORT, 'news for a published edition is fixed'); END;
DROP TRIGGER IF EXISTS news_picks_kept_update;
CREATE TRIGGER news_picks_kept_update BEFORE UPDATE ON news_picks
WHEN OLD.covers IN (SELECT covers FROM editions) OR NEW.covers IN (SELECT covers FROM editions)
BEGIN SELECT RAISE(ABORT, 'news for a published edition is fixed'); END;

-- A saved headline that a published edition shows keeps its words, credit and time.
CREATE TRIGGER IF NOT EXISTS news_kept_update BEFORE UPDATE ON news
WHEN OLD.url IN (SELECT l.url FROM news_links l JOIN editions e ON e.covers = l.covers)
BEGIN SELECT RAISE(ABORT, 'a headline in a published edition is fixed'); END;
CREATE TRIGGER IF NOT EXISTS news_kept_delete BEFORE DELETE ON news
WHEN OLD.url IN (SELECT l.url FROM news_links l JOIN editions e ON e.covers = l.covers)
BEGIN SELECT RAISE(ABORT, 'a headline in a published edition is fixed'); END;
