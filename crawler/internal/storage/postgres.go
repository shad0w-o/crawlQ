package storage

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Store struct {
	pool *pgxpool.Pool
}

func New(ctx context.Context, databaseURL string) (*Store, error) {
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		return nil, err
	}
	return &Store{pool: pool}, nil
}

func (s *Store) Close() {
	s.pool.Close()
}

// SavePage upserts a fetched page by URL and returns its id.
func (s *Store) SavePage(ctx context.Context, url, title, content string, links []string, etag, lastModified string) (int, error) {
	var id int
	err := s.pool.QueryRow(ctx, `
		INSERT INTO pages (url, title, content, links, etag, last_modified, fetched_at)
		VALUES ($1, $2, $3, COALESCE($4::text[], '{}'), NULLIF($5, ''), NULLIF($6, ''), NOW())
		ON CONFLICT (url) DO UPDATE SET
			title = EXCLUDED.title,
			content = EXCLUDED.content,
			links = EXCLUDED.links,
			etag = EXCLUDED.etag,
			last_modified = EXCLUDED.last_modified,
			fetched_at = NOW()
		RETURNING id
	`, url, title, content, links, etag, lastModified).Scan(&id)
	return id, err
}

// KnownPage is what we stored the last time a URL was fetched.
type KnownPage struct {
	ID           int
	ETag         string
	LastModified string
	Links        []string
}

// GetKnownPage returns the stored page for a URL, or nil if it was never fetched.
func (s *Store) GetKnownPage(ctx context.Context, url string) (*KnownPage, error) {
	var p KnownPage
	err := s.pool.QueryRow(ctx, `
		SELECT id, coalesce(etag, ''), coalesce(last_modified, ''), links FROM pages WHERE url = $1
	`, url).Scan(&p.ID, &p.ETag, &p.LastModified, &p.Links)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &p, nil
}

// TouchPage marks an unchanged page (HTTP 304) as just fetched.
func (s *Store) TouchPage(ctx context.Context, id int) error {
	_, err := s.pool.Exec(ctx, `UPDATE pages SET fetched_at = NOW() WHERE id = $1`, id)
	return err
}

// AddFailure records a URL a job couldn't fetch or parse. statusCode 0 is stored as null.
func (s *Store) AddFailure(ctx context.Context, jobID, url string, statusCode int, message string) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO crawl_failures (job_id, url, status_code, error) VALUES ($1, $2, NULLIF($3, 0), $4)
	`, jobID, url, statusCode, message)
	return err
}

type JobFailure struct {
	URL        string    `json:"url"`
	StatusCode *int      `json:"statusCode"`
	Error      string    `json:"error"`
	CreatedAt  time.Time `json:"createdAt"`
}

// JobFailures returns up to limit failures for a job, oldest first.
func (s *Store) JobFailures(ctx context.Context, jobID string, limit int) ([]JobFailure, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT url, status_code, error, created_at FROM crawl_failures
		WHERE job_id = $1 ORDER BY id LIMIT $2
	`, jobID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	failures := []JobFailure{}
	for rows.Next() {
		var f JobFailure
		if err := rows.Scan(&f.URL, &f.StatusCode, &f.Error, &f.CreatedAt); err != nil {
			return nil, err
		}
		failures = append(failures, f)
	}
	return failures, rows.Err()
}

// AddJobPage records that a crawl job produced a page, so the server can pull a job's documents.
func (s *Store) AddJobPage(ctx context.Context, jobID string, pageID, depth int) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO crawl_pages (job_id, page_id, depth) VALUES ($1, $2, $3)
		ON CONFLICT (job_id, page_id) DO NOTHING
	`, jobID, pageID, depth)
	return err
}

type JobDocument struct {
	ID        int64     `json:"id"`
	URL       string    `json:"url"`
	Title     string    `json:"title"`
	Content   string    `json:"content"`
	Depth     int       `json:"depth"`
	FetchedAt time.Time `json:"fetchedAt"`
}

// JobDocuments returns a job's pages with crawl_pages.id > after, ordered by that id (keyset pagination).
func (s *Store) JobDocuments(ctx context.Context, jobID string, after int64, limit int) ([]JobDocument, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT cp.id, p.url, p.title, p.content, cp.depth, p.fetched_at
		FROM crawl_pages cp
		JOIN pages p ON p.id = cp.page_id
		WHERE cp.job_id = $1 AND cp.id > $2
		ORDER BY cp.id
		LIMIT $3
	`, jobID, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	docs := []JobDocument{}
	for rows.Next() {
		var d JobDocument
		if err := rows.Scan(&d.ID, &d.URL, &d.Title, &d.Content, &d.Depth, &d.FetchedAt); err != nil {
			return nil, err
		}
		docs = append(docs, d)
	}
	return docs, rows.Err()
}
