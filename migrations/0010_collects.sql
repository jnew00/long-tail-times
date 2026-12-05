-- Collect this edition (R13): every mint transaction the site has signed and handed out. The
-- paper pays the fees and rent of each one that lands, so each issue counts against a daily
-- cap and a per-requester limit. The chain allows one copy per wallet and edition: a copy's
-- address is derived from both.
CREATE TABLE IF NOT EXISTS collect_issues (
    edition_date TEXT NOT NULL,
    wallet       TEXT NOT NULL,
    asset        TEXT NOT NULL, -- the copy's address
    requester    TEXT NOT NULL, -- SHA-256 of the requester's IP address and the UTC day, cut to 32 hex digits
    issued_at    TEXT NOT NULL,
    tx           TEXT NOT NULL  -- base64, handed out again while its blockhash is still live
);
CREATE INDEX IF NOT EXISTS collect_issues_day ON collect_issues (issued_at);
CREATE INDEX IF NOT EXISTS collect_issues_copy ON collect_issues (edition_date, wallet, issued_at);
CREATE INDEX IF NOT EXISTS collect_issues_requester ON collect_issues (requester);
