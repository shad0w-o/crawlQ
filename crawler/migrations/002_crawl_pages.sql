-- Which pages each crawl job produced. pages is unique per URL across all jobs,
-- so a job's output needs its own table for the server to pull it page by page.
CREATE TABLE IF NOT EXISTS crawl_pages (
    id BIGSERIAL PRIMARY KEY,
    job_id TEXT NOT NULL,
    page_id INT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    depth INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (job_id, page_id)
);

CREATE INDEX IF NOT EXISTS idx_crawl_pages_job ON crawl_pages(job_id, id);
