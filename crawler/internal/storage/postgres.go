package storage

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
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

func (s *Store) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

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

type KnownPage struct {
	ID           int
	ETag         string
	LastModified string
	Links        []string
}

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

func (s *Store) TouchPage(ctx context.Context, id int) error {
	_, err := s.pool.Exec(ctx, `UPDATE pages SET fetched_at = NOW() WHERE id = $1`, id)
	return err
}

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

// DeleteJobs removes what the jobs stored. Pages are shared (a later crawl of the same URL reuses one for its
// ETag), so a page is only deleted once no job refers to it.
func (s *Store) DeleteJobs(ctx context.Context, jobIDs []string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `DELETE FROM crawl_pages WHERE job_id = ANY($1)`, jobIDs); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM crawl_failures WHERE job_id = ANY($1)`, jobIDs); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM pages p WHERE NOT EXISTS (SELECT 1 FROM crawl_pages cp WHERE cp.page_id = p.id)`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// Migrate applies SQL migration files once in filename order.
func (s *Store) Migrate(ctx context.Context, dir string) error {
	if _, err := s.pool.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`); err != nil {
		return err
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })

	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".sql" {
			continue
		}
		var applied bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE name = $1)`, entry.Name()).Scan(&applied); err != nil {
			return err
		}
		if applied {
			continue
		}

		sql, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			return err
		}
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, string(sql)); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("apply migration %s: %w", entry.Name(), err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations (name) VALUES ($1)`, entry.Name()); err != nil {
			_ = tx.Rollback(ctx)
			return err
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
	}
	return nil
}
