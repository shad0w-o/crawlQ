-- Full-text index for the keyword half of hybrid search.
ALTER TABLE chunks ADD COLUMN tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED;
CREATE INDEX idx_chunks_tsv ON chunks USING gin (tsv);
