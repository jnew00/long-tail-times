-- Whether a reservation's copy landed. NULL until its transaction has expired and the chain was
-- asked; then 1 when the copy exists, 0 when it does not (never sent, or a later reservation for
-- the same copy carries it). A 0 row no longer counts against the daily cap. It still counts
-- against its requester.
ALTER TABLE collect_issues ADD COLUMN landed INTEGER;
