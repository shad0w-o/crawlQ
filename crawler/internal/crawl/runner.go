package crawl

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"crawler/internal/fetcher"
	"crawler/internal/parser"
	"crawler/internal/storage"
)

const (
	StatusQueued    = "queued"
	StatusCrawling  = "crawling"
	StatusCompleted = "completed"
	StatusFailed    = "failed"
	StatusCanceled  = "cancelled"
)

type Options struct {
	Seeds       []string
	Recursive   bool
	MaxDepth    int
	MaxPages    int
	Concurrency int
	Delay       time.Duration
	UserAgent   string
	JobID       string
}

type Progress struct {
	Status       string    `json:"status"`
	Discovered   int       `json:"discovered"`
	Processed    int       `json:"processed"`
	Failed       int       `json:"failed"`
	Queued       int       `json:"queued"`
	CurrentURL   string    `json:"currentUrl,omitempty"`
	CurrentDepth int       `json:"currentDepth,omitempty"`
	LastError    string    `json:"lastError,omitempty"`
	StartedAt    time.Time `json:"startedAt,omitempty"`
	CompletedAt  time.Time `json:"completedAt,omitempty"`
	UpdatedAt    time.Time `json:"updatedAt,omitempty"`
}

func Run(ctx context.Context, store *storage.Store, opts Options, onUpdate func(Progress)) (Progress, error) {
	if len(opts.Seeds) == 0 {
		return Progress{}, errors.New("at least one seed URL is required")
	}
	if opts.MaxPages <= 0 {
		return Progress{}, errors.New("max pages must be greater than zero")
	}
	if opts.MaxDepth < 0 {
		return Progress{}, errors.New("max depth cannot be negative")
	}
	if opts.Concurrency <= 0 {
		opts.Concurrency = 1
	}
	if strings.TrimSpace(opts.UserAgent) == "" {
		opts.UserAgent = "CrawlQ/1.0"
	}

	parentCtx := ctx
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	fetcherClient := fetcher.New(opts.UserAgent, opts.Delay)
	queue := newQueue()
	go func() {
		<-ctx.Done()
		queue.close()
	}()

	progress := Progress{Status: StatusQueued, StartedAt: time.Now(), UpdatedAt: time.Now()}
	var progressMu sync.Mutex
	emit := func() {
		if onUpdate == nil {
			return
		}
		progressMu.Lock()
		snapshot := progress
		progressMu.Unlock()
		onUpdate(snapshot)
	}
	mutate := func(fn func(*Progress)) {
		progressMu.Lock()
		fn(&progress)
		progress.UpdatedAt = time.Now()
		progressMu.Unlock()
		emit()
	}

	acceptedSeeds := 0
	for _, seed := range opts.Seeds {
		if queue.enqueue(seed, 0) {
			acceptedSeeds++
		}
	}
	if acceptedSeeds == 0 {
		return Progress{}, errors.New("no valid seed URLs were provided")
	}

	mutate(func(p *Progress) {
		p.Discovered = acceptedSeeds
		p.Queued = queue.pendingCount()
		p.Status = StatusCrawling
	})

	var limitReached atomic.Bool
	var workers sync.WaitGroup

	var budgetMu sync.Mutex
	budgetCond := sync.NewCond(&budgetMu)
	// Failed fetches don't use up the page budget, but have a budget of their own (also MaxPages), so a site
	// full of broken links can't keep the crawl requesting forever.
	succeeded, failures, inFlight := 0, 0, 0
	claim := func() bool {
		budgetMu.Lock()
		defer budgetMu.Unlock()
		for {
			if failures >= opts.MaxPages || ctx.Err() != nil {
				return false
			}
			if succeeded+inFlight < opts.MaxPages {
				break
			}
			if inFlight == 0 {
				return false
			}
			budgetCond.Wait()
		}
		inFlight++
		return true
	}
	release := func(ok bool) {
		budgetMu.Lock()
		inFlight--
		if ok {
			succeeded++
		} else {
			failures++
		}
		budgetMu.Unlock()
		budgetCond.Broadcast()
	}

	go func() {
		<-ctx.Done()
		budgetCond.Broadcast()
	}()

	for i := 0; i < opts.Concurrency; i++ {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for {
				item, ok := queue.pop()
				if !ok {
					return
				}

				mutate(func(p *Progress) {
					p.CurrentURL = item.URL
					p.CurrentDepth = item.Depth
					p.Queued = queue.pendingCount()
				})

				if !claim() {
					if ctx.Err() == nil {
						limitReached.Store(true)
					}
					queue.done()
					return
				}

				func() {
					defer queue.done()
					ok := false
					defer func() { release(ok) }()

					select {
					case <-ctx.Done():
						mutate(func(p *Progress) {
							p.Status = StatusCanceled
							p.LastError = ctx.Err().Error()
						})
						return
					default:
					}

					fail := func(statusCode int, message string) {
						if ctx.Err() != nil {
							return
						}
						mutate(func(p *Progress) {
							p.Failed++
							p.LastError = message
						})
						if store != nil && opts.JobID != "" {
							_ = store.AddFailure(ctx, opts.JobID, item.URL, statusCode, message)
						}
					}
					// database errors are logged; what users see (failures, last error) only says what went wrong
					storeFailed := func(err error) {
						log.Printf("job %s: store %s: %v", opts.JobID, item.URL, err)
						fail(0, "could not save the page")
					}
					addToJob := func(pageID int) {
						if opts.JobID == "" {
							return
						}
						if err := store.AddJobPage(ctx, opts.JobID, pageID, item.Depth); err != nil {
							log.Printf("job %s: add page %s: %v", opts.JobID, item.URL, err)
							mutate(func(p *Progress) { p.LastError = "could not save the page" })
						}
					}

					var known *storage.KnownPage
					if store != nil {
						known, _ = store.GetKnownPage(ctx, item.URL)
					}
					etag, lastModified := "", ""
					if known != nil {
						etag, lastModified = known.ETag, known.LastModified
					}

					result := fetcherClient.Fetch(ctx, item.URL, etag, lastModified)
					if result.Error != nil {
						fail(result.StatusCode, result.Error.Error())
						return
					}

					var links []string
					switch {
					case result.StatusCode == http.StatusNotModified && known != nil:
						// unchanged since last crawl: keep the stored text and reuse its links
						links = known.Links
						if err := store.TouchPage(ctx, known.ID); err != nil {
							storeFailed(err)
							return
						}
						addToJob(known.ID)

					case result.StatusCode == http.StatusOK:
						parsed, err := parser.Parse(item.URL, result.Body)
						if err != nil {
							fail(result.StatusCode, "could not parse the page")
							return
						}
						links = parsed.Links
						// pages without any text are followed but not stored
						if store != nil && parsed.Content != "" {
							pageID, err := store.SavePage(ctx, item.URL, parsed.Title, parsed.Content, parsed.Links,
								result.Headers.Get("ETag"), result.Headers.Get("Last-Modified"))
							if err != nil {
								storeFailed(err)
								return
							}
							addToJob(pageID)
						}

					default:
						fail(result.StatusCode, fmt.Sprintf("http status %d", result.StatusCode))
						return
					}

					ok = true
					mutate(func(p *Progress) {
						p.Processed++
						p.LastError = ""
					})

					if opts.Recursive && item.Depth < opts.MaxDepth {
						for _, link := range links {
							if !queue.enqueue(link, item.Depth+1) {
								continue
							}
							mutate(func(p *Progress) {
								p.Discovered++
								p.Queued = queue.pendingCount()
							})
						}
					}
				}()
			}
		}()
	}

	workers.Wait()

	final := snapshotProgress(&progressMu, &progress)
	final.CompletedAt = time.Now()
	final.UpdatedAt = time.Now()
	// Hitting maxPages cancels the internal context, but it's a normal finish.
	if limitReached.Load() && parentCtx.Err() == nil {
		final.Status = StatusCompleted
		final.LastError = ""
		return final, nil
	}
	if ctx.Err() != nil {
		final.Status = StatusCanceled
		if final.LastError == "" {
			final.LastError = ctx.Err().Error()
		}
		return final, ctx.Err()
	}
	if final.Status == StatusQueued || final.Status == StatusCrawling {
		final.Status = StatusCompleted
	}
	return final, nil
}

type crawlQueue struct {
	mu      sync.Mutex
	cond    *sync.Cond
	items   []queueItem
	visited map[string]struct{}
	pending int
	closed  bool
}

type queueItem struct {
	URL   string
	Depth int
}

func newQueue() *crawlQueue {
	q := &crawlQueue{visited: make(map[string]struct{})}
	q.cond = sync.NewCond(&q.mu)
	return q
}

func (q *crawlQueue) enqueue(rawURL string, depth int) bool {
	normalized := parser.NormalizeURL(rawURL)
	if normalized == "" {
		return false
	}

	q.mu.Lock()
	defer q.mu.Unlock()
	if q.closed {
		return false
	}
	if _, ok := q.visited[normalized]; ok {
		return false
	}
	q.visited[normalized] = struct{}{}
	q.items = append(q.items, queueItem{URL: normalized, Depth: depth})
	q.pending++
	q.cond.Signal()
	return true
}

func (q *crawlQueue) pop() (queueItem, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	for len(q.items) == 0 && !q.closed && q.pending > 0 {
		q.cond.Wait()
	}
	if q.closed || (len(q.items) == 0 && q.pending == 0) {
		return queueItem{}, false
	}
	item := q.items[0]
	q.items = q.items[1:]
	return item, true
}

func (q *crawlQueue) done() {
	q.mu.Lock()
	if q.pending > 0 {
		q.pending--
	}
	if q.pending == 0 && len(q.items) == 0 {
		q.closed = true
	}
	q.cond.Broadcast()
	q.mu.Unlock()
}

func (q *crawlQueue) close() {
	q.mu.Lock()
	q.closed = true
	q.cond.Broadcast()
	q.mu.Unlock()
}

func (q *crawlQueue) pendingCount() int {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.pending
}

func snapshotProgress(mu *sync.Mutex, progress *Progress) Progress {
	mu.Lock()
	snapshot := *progress
	mu.Unlock()
	return snapshot
}
