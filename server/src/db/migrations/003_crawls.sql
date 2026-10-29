-- queued -> crawling (crawler is working) -> pulling (copying pages into documents)
--        -> indexing (waiting for this crawl's documents to be embedded) -> completed | failed
CREATE TABLE crawls (
    id SERIAL PRIMARY KEY,
    source_id INT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    crawler_job_id TEXT,
    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'crawling', 'pulling', 'indexing', 'completed', 'failed')),
    recursive BOOLEAN NOT NULL,
    max_depth INT NOT NULL,
    max_pages INT NOT NULL,
    concurrency INT NOT NULL,
    delay_ms INT NOT NULL,
    -- progress copied from the crawler so it survives a crawler restart
    discovered INT NOT NULL DEFAULT 0,
    processed INT NOT NULL DEFAULT 0,
    failed INT NOT NULL DEFAULT 0,
    queued INT NOT NULL DEFAULT 0,
    current_url TEXT,
    current_depth INT,
    -- last crawl_pages id pulled from the crawler, so pulling resumes after a restart
    pull_cursor BIGINT NOT NULL DEFAULT 0,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ
);
CREATE INDEX idx_crawls_source ON crawls(source_id);
CREATE INDEX idx_crawls_active ON crawls(status) WHERE status IN ('crawling', 'pulling', 'indexing');
