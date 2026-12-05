-- The last block height at which a reservation's transaction can land, from the blockhash it
-- was signed with. A reservation is settled only after the finalized height has passed it.
-- NULL on rows from before this column: those are never released.
ALTER TABLE collect_issues ADD COLUMN last_valid_height INTEGER;
