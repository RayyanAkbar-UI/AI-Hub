-- What a created file holds, as text to look at (contract 2.6.0). It is a part of the file: made
-- with it, counted with it, and deleted with it. See ADR-018.
--
-- As text and not as jsonb, because the space it takes has to be the same number everywhere.
ALTER TABLE artifacts ADD COLUMN preview text NOT NULL
  DEFAULT '{"sections":[],"isPartial":true}'
  CHECK (octet_length(preview) BETWEEN 2 AND 10485760);
-- The default was only for files from before this column.
ALTER TABLE artifacts ALTER COLUMN preview DROP DEFAULT;
