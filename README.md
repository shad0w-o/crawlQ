# CrawlQ

Crawl websites, index what you find, and ask questions answered from those pages, with citations.

**Live -** [crawlq.pages.dev](https://crawlq.pages.dev)

## How it works

![How the parts of CrawlQ connect](architecture.svg)

- **Frontend.** A static React app. It only talks to the API server.
- **API server.** Accounts, sources, search and chat. It also follows crawls and indexes pages in the background.
- **Crawler.** Fetches and parses pages when the server asks. It knows nothing about users.
- **Databases.** One per service. The app database holds passages and their vectors. The crawler database holds the raw pages.

### A source, end to end

1. **Crawl.** The crawler fetches the starting URLs and follows links up to the depth and page limits you set.
2. **Copy.** When the crawl is done, the server copies the pages into its own database.
3. **Index.** Each page is cut into passages of about 250 words. Gemini turns each passage into a vector, and the passages are saved with a keyword index too.
4. **Search.** Every query runs by meaning and by keyword, and the two result lists are merged.
5. **Chat.** The best passages go to the model along with the recent conversation. It answers from them and cites them as [1], [2].

##

**A separate crawler in Go**
- Crawling is slow, long running work that makes lots of network requests. Keeping it in its own service means a big crawl never slows down search or chat.
- Go handles many fetches at once with little memory, which suits a crawler.
- The crawler holds no user data and has its own database, so it can be restarted or replaced without touching accounts.

<br>

**Polling instead of Callbacks or WebSockets**
- Both connections use polling. While a crawl runs, the server asks the crawler for progress every 3 seconds and saves it to the database. The browser asks the server for that saved progress every 3 seconds.
- Between the server and the crawler, requests only go one way. The server calls the crawler, and the crawler never calls the server. The crawler stays a simple service that answers requests.
- Polling is simpler and makes the execution order easier to follow. Callbacks need an exposed URL or reachable endpoint.
- WebSockets require holding an open connection per viewer, handling reconnects, and routing background job updates to the right browser. Plain HTTP requests every 3 seconds feel just as live for a crawl and avoid all that complexity.
- Polling only runs while a crawl is in progress. When nothing is running, there are no requests at all.

<br>

**Pages are copied 20 at a time**
- The crawler saves pages in its own database while it crawls. When the crawl finishes, the server copies them into the app database so it can index them.
- The server asks for 20 pages per request. It saves each group of 20 together with a bookmark, which is the position of the last page it copied. If the server crashes halfway, it continues from the bookmark instead of starting over.
- Each page is capped at 100,000 bytes of text, so a batch is at most ~2 MB raw. The crawler gzips its replies (~2.5x smaller), so under 1 MB on the wire: small enough for one request, large enough to keep round trips low.
- Indexing starts after the first batch, while the rest are still being copied.

<br>

**Hybrid search**
- Search by meaning finds passages that say the same thing in different words. Search by keyword finds exact names, numbers and identifiers, which search by meaning tends to blur.
- On the project's test questions in [server/eval](server/eval), the combined search put the right passage first 91% of the time, against 87% with meaning alone.

<br>

**Re-crawls are cheap**
- The crawler remembers the version tag each site sent for every page. On a re-crawl it sends that tag back, and if the page hasn't changed, the site replies 304 Not Modified without sending the page again. The crawler then reuses the text it saved last time.
- The server keeps a fingerprint of each page's text. If a re-crawled page has the same fingerprint, its passages and vectors are kept as they are, so it is never sent to Gemini again. Only new or changed pages cost anything to index.

<br>

## Security

**No access to private networks.** Every address the crawler connects to is checked at the moment it connects, redirects included. It can't reach localhost, private ranges, cloud metadata, or tunnels that lead to them.

**Polite crawling.** robots.txt is honored, each site gets at least 500 ms between requests, only the first 5 MB of a page is downloaded, and a crawl stops after too many failed pages.

**Sessions.** Passwords are hashed with scrypt. Logins last 7 days and are tied to the current password, so changing it signs out every other session.

**Rate limits.** Per IP for login and sign up. Per user for crawls (10 an hour), chat (20 per 5 minutes) and search (60 a minute).


## Stack

| Part | Tech |
|---|---|
| Frontend | React 19, Vite |
| API server | Node 22, Express 5 |
| Crawler | Go 1.27, chi, goquery |
| Database | Postgres 17 + pgvector |
| AI | Gemini embeddings; Groq and Cohere chat models |
| Hosting | Cloudflare Pages, Heroku (Docker), Supabase |

## Run locally

Needs Node 22, Go 1.27 and Postgres with pgvector.

```bash
# databases (pgvector has to be enabled once by a superuser)
createdb crawlq && createdb crawler
sudo -iu postgres psql -d crawlq -c 'CREATE EXTENSION vector;'

# crawler
cd crawler && cp .env.example .env   
set -a && . ./.env && set +a && go run ./cmd/api

# server
cd server && cp .env.example .env 
npm install && npm run migrate && npm start

# frontend
cd client && npm install && npm run dev
```

## Project structure

### Frontend (`client/`)

```text
client/src/
├── pages/        Sources, search, chat, settings and how it works screens
├── components/   Source picker, modal, demo unlock prompt
├── api.js        API calls and the signed-in session
├── App.jsx       Sidebar, tabs and routing
└── styles.css    All styles
```

### API server (`server/`)

```text
server/
├── src/
│   ├── routes/       API endpoints for auth, sources, crawls, search, chat, settings
│   ├── services/     Crawl sync and indexing, chunking, embeddings, search, chat models, crawler client
│   ├── middleware/   Auth, read-only demo, rate limits, error handling
│   ├── db/           Connection pool, migrations and the migration runner
│   ├── config/       Settings read from environment variables
│   ├── app.js        Express app and security headers
│   └── index.js      Entry point, starts the server and background jobs
└── eval/             Search quality test, meaning only vs combined
```

### Crawler (`crawler/`)

```text
crawler/
├── cmd/
│   ├── api/          HTTP service the server talks to
│   └── cli/          Run a crawl from the command line
├── internal/
│   ├── fetcher/      HTTP fetching, private network guard, robots.txt, per-site delays
│   ├── crawl/        Runs crawls and tracks their progress
│   ├── parser/       Readable text and links from HTML
│   ├── storage/      Crawler database
│   └── config/       Settings read from environment variables
└── migrations/       Crawler database schema
```
