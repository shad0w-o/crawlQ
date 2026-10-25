-- links are kept so a 304 page can still be followed during a recursive crawl.
CREATE TABLE IF NOT EXISTS pages (
    id SERIAL PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    links TEXT[] NOT NULL DEFAULT '{}',
    etag TEXT,
    last_modified TEXT,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS crawl_pages (
    id BIGSERIAL PRIMARY KEY,
    job_id TEXT NOT NULL,
    page_id INT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    depth INT NOT NULL,
    UNIQUE (job_id, page_id)
);

CREATE INDEX IF NOT EXISTS idx_crawl_pages_job ON crawl_pages(job_id, id);

CREATE TABLE IF NOT EXISTS crawl_failures (
    id BIGSERIAL PRIMARY KEY,
    job_id TEXT NOT NULL,
    url TEXT NOT NULL,
    status_code INT, -- null when the request itself failed (timeout, DNS, robots.txt)
    error TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crawl_failures_job ON crawl_failures(job_id, id);
