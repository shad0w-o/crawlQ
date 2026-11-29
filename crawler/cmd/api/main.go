package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"crawler/internal/config"
	"crawler/internal/crawl"
	"crawler/internal/storage"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// Job ids are chosen by the server (32 hex chars) so it can find a job whose start request timed out.
var jobIDPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

type crawlRequest struct {
	ID          string   `json:"id"`
	Seeds       []string `json:"seeds"`
	Recursive   *bool    `json:"recursive"`
	MaxDepth    *int     `json:"maxDepth"`
	MaxPages    *int     `json:"maxPages"`
	Concurrency *int     `json:"concurrency"`
	DelayMs     *int     `json:"delayMs"`
}

func main() {
	cfg := config.Load()
	ctx := context.Background()
	// The token is the only thing keeping the public internet out of this API (Heroku apps are public).
	if len(strings.TrimSpace(cfg.APIToken)) < 32 {
		log.Fatal("CRAWLER_API_TOKEN must be at least 32 characters (openssl rand -hex 32)")
	}

	store, err := storage.New(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("postgres connect: %v", err)
	}
	defer store.Close()

	if err := store.Migrate(ctx, "migrations"); err != nil {
		log.Fatalf("crawl migrations: %v", err)
	}

	service := crawl.NewService(store)

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(middleware.Compress(5, "application/json"))

	r.Route("/api", func(api chi.Router) {
		api.Use(requireToken(cfg.APIToken))

		// The limits crawl requests are clamped into, so the server can show them to users.
		api.Get("/limits", func(w http.ResponseWriter, r *http.Request) {
			writeJSON(w, http.StatusOK, map[string]int{
				"maxPages":    cfg.MaxPages,
				"maxDepth":    cfg.MaxDepth,
				"concurrency": cfg.Concurrency,
				"minDelayMs":  cfg.DelayMs,
				"maxDelayMs":  cfg.MaxDelayMs,
			})
		})

		api.Post("/crawls", func(w http.ResponseWriter, r *http.Request) {
			var req crawlRequest
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				http.Error(w, "invalid JSON body", http.StatusBadRequest)
				return
			}

			opts, err := crawlOptionsFromRequest(req, cfg)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}

			if req.ID != "" && !jobIDPattern.MatchString(req.ID) {
				http.Error(w, "id must be 32 lowercase hex characters", http.StatusBadRequest)
				return
			}
			opts.JobID = req.ID

			job, err := service.Start(opts)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			writeJSON(w, http.StatusAccepted, job)
		})

		api.Get("/crawls/{id}", func(w http.ResponseWriter, r *http.Request) {
			job, ok := service.Get(chi.URLParam(r, "id"))
			if !ok {
				w.Header().Set("Content-Type", "text/plain")
				w.WriteHeader(http.StatusNotFound)
				w.Write([]byte("404 crawl job not found"))
				return
			}
			writeJSON(w, http.StatusOK, job)
		})

		// Pages a job produced, for the server to pull in batches: ?after=<last id>&limit=50
		api.Get("/crawls/{id}/documents", func(w http.ResponseWriter, r *http.Request) {
			after, _ := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
			limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
			if limit <= 0 || limit > 200 {
				limit = 50
			}
			docs, err := store.JobDocuments(r.Context(), chi.URLParam(r, "id"), after, limit)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			nextAfter := after
			if len(docs) > 0 {
				nextAfter = docs[len(docs)-1].ID
			}
			writeJSON(w, http.StatusOK, map[string]any{"documents": docs, "nextAfter": nextAfter})
		})

		// URLs the job couldn't fetch or parse, for the crawl report.
		api.Get("/crawls/{id}/failures", func(w http.ResponseWriter, r *http.Request) {
			failures, err := store.JobFailures(r.Context(), chi.URLParam(r, "id"), 500)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"failures": failures})
		})

		api.Post("/crawls/{id}/cancel", func(w http.ResponseWriter, r *http.Request) {
			if !service.Cancel(chi.URLParam(r, "id")) {
				w.Header().Set("Content-Type", "text/plain")
				w.WriteHeader(http.StatusNotFound)
				w.Write([]byte("404 crawl job not found"))
				return
			}
			writeJSON(w, http.StatusOK, map[string]string{"status": "cancelled"})
		})

		// Forget jobs whose source or account was deleted: stop them if they still run, and delete their pages
		// and failures.
		api.Post("/jobs/delete", func(w http.ResponseWriter, r *http.Request) {
			var req struct {
				IDs []string `json:"ids"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				http.Error(w, "invalid JSON body", http.StatusBadRequest)
				return
			}
			for _, id := range req.IDs {
				service.Cancel(id)
			}
			if err := store.DeleteJobs(r.Context(), req.IDs); err != nil {
				log.Printf("delete jobs: %v", err)
				http.Error(w, "could not delete jobs", http.StatusInternalServerError)
				return
			}
			writeJSON(w, http.StatusOK, map[string]int{"deleted": len(req.IDs)})
		})
	})

	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Get("/ready", func(w http.ResponseWriter, r *http.Request) {
		if err := store.Ping(r.Context()); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unavailable"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
	})

	addr := ":" + cfg.APIPort
	log.Printf("api listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, r))
}

func crawlOptionsFromRequest(req crawlRequest, cfg config.Config) (crawl.Options, error) {
	if len(req.Seeds) == 0 {
		return crawl.Options{}, errors.New("at least one seed URL is required")
	}

	recursive := true
	if req.Recursive != nil {
		recursive = *req.Recursive
	}

	// Omitted values default to the configured limits; requested ones are clamped into them.
	// This is the only place crawl size and politeness are enforced.
	maxDepth, maxPages, concurrency, delayMs := cfg.MaxDepth, cfg.MaxPages, cfg.Concurrency, cfg.DelayMs
	if req.MaxDepth != nil {
		maxDepth = min(max(*req.MaxDepth, 0), cfg.MaxDepth)
	}
	if req.MaxPages != nil {
		maxPages = min(max(*req.MaxPages, 1), cfg.MaxPages)
	}
	if req.Concurrency != nil {
		concurrency = min(max(*req.Concurrency, 1), cfg.Concurrency)
	}
	if req.DelayMs != nil {
		delayMs = min(max(*req.DelayMs, cfg.DelayMs), cfg.MaxDelayMs)
	}

	return crawl.Options{
		Seeds:       req.Seeds,
		Recursive:   recursive,
		MaxDepth:    maxDepth,
		MaxPages:    maxPages,
		Concurrency: concurrency,
		Delay:       time.Duration(delayMs) * time.Millisecond,
		UserAgent:   cfg.UserAgent,
	}, nil
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func requireToken(token string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			given := []byte(r.Header.Get("Authorization"))
			if subtle.ConstantTimeCompare(given, []byte("Bearer "+token)) != 1 {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
