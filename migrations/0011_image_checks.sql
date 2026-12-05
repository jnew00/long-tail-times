-- R16: the token images the publisher looked at for the front page's image strips, one row per
-- token. ok: 1 shown (its 80-pixel PNG is in R2 at images/SHA256.png), 0 refused by the check,
-- NULL not shown (an image that could not be fetched or read).
CREATE TABLE IF NOT EXISTS image_checks (
    mint       TEXT PRIMARY KEY,
    image_url  TEXT,
    ok         INTEGER,
    sha256     TEXT,
    checked_by TEXT,
    checked_at TEXT
);
