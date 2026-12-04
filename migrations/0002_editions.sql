-- Published editions and the corrections page. An edition's JSON lives in R2 at
-- editions/<edition_date>.json; this row holds its SHA-256, which goes to Solana.
-- A row cannot change or be deleted, except that the memo signature may be set once.
CREATE TABLE IF NOT EXISTS editions (
    covers         TEXT PRIMARY KEY,
    edition_date   TEXT NOT NULL UNIQUE,
    edition_number INTEGER NOT NULL UNIQUE,
    lead           TEXT,
    sha256         TEXT NOT NULL,
    signature      TEXT,
    published_at   TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS editions_immutable BEFORE UPDATE ON editions
WHEN NEW.covers IS NOT OLD.covers OR NEW.edition_date IS NOT OLD.edition_date
  OR NEW.edition_number IS NOT OLD.edition_number OR NEW.lead IS NOT OLD.lead
  OR NEW.sha256 IS NOT OLD.sha256 OR NEW.published_at IS NOT OLD.published_at
  OR (OLD.signature IS NOT NULL AND NEW.signature IS NOT OLD.signature)
BEGIN
    SELECT RAISE(ABORT, 'published editions are immutable');
END;

CREATE TRIGGER IF NOT EXISTS editions_kept BEFORE DELETE ON editions
BEGIN
    SELECT RAISE(ABORT, 'published editions are immutable');
END;

CREATE TABLE IF NOT EXISTS corrections (
    id           INTEGER PRIMARY KEY,
    edition_date TEXT NOT NULL REFERENCES editions(edition_date),
    what         TEXT NOT NULL,
    noted_at     TEXT NOT NULL
);
