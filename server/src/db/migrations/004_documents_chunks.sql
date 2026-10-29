-- pgvector isn't a "trusted" extension, so a superuser has to create it once in this database first:
--   sudo -iu postgres psql -d crawlq -c 'CREATE EXTENSION vector;'
-- (Neon and Supabase allow it for the database owner, so there this line just works.)
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE documents (
    id SERIAL PRIMARY KEY,
    source_id INT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    crawl_id INT REFERENCES crawls(id) ON DELETE SET NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    depth INT,
    index_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (index_status IN ('pending', 'indexing', 'indexed', 'failed')),
    index_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source_id, url)
);
CREATE INDEX idx_documents_source ON documents(source_id);
CREATE INDEX idx_documents_crawl ON documents(crawl_id);
CREATE INDEX idx_documents_queue ON documents(id) WHERE index_status = 'pending';

-- vector(768) must match the embedding size requested in services/embedder.js (Gemini, gemini-embedding-2).
CREATE TABLE chunks (
    id BIGSERIAL PRIMARY KEY,
    document_id INT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    source_id INT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    chunk_index INT NOT NULL,
    text TEXT NOT NULL,
    embedding vector(768) NOT NULL,
    UNIQUE (document_id, chunk_index)
);
CREATE INDEX idx_chunks_source ON chunks(source_id);
CREATE INDEX idx_chunks_embedding ON chunks USING hnsw (embedding vector_cosine_ops);
