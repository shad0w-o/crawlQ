package config

import (
	"os"
	"strconv"
)

type Config struct {
	DatabaseURL string
	APIPort     string
	APIToken    string // shared secret the server sends; empty disables the check (local dev)
	UserAgent   string
	MaxPages    int
	MaxDepth    int
	Concurrency int
	DelayMs     int // the minimum gap between requests to one host
	MaxDelayMs  int
}

func Load() Config {
	return Config{
		DatabaseURL: envOr("DATABASE_URL", "postgres://crawler:crawler@localhost:5432/crawler?sslmode=disable"),
		APIPort:     envOr("API_PORT", "8080"),
		APIToken:    os.Getenv("CRAWLER_API_TOKEN"),
		UserAgent:   envOr("CRAWLER_USER_AGENT", "CrawlerBot/1.0 (+https://example.com/bot)"),
		MaxPages:    envInt("CRAWLER_MAX_PAGES", 1000),
		MaxDepth:    envInt("CRAWLER_MAX_DEPTH", 3),
		Concurrency: envInt("CRAWLER_CONCURRENCY", 10),
		DelayMs:     envInt("CRAWLER_DELAY_MS", 500),
		MaxDelayMs:  envInt("CRAWLER_MAX_DELAY_MS", 10000),
	}
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	if v := os.Getenv(key); v != "" {
		if i, err := strconv.Atoi(v); err == nil {
			return i
		}
	}
	return fallback
}
