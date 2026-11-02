import { useEffect, useRef } from 'react'

// The login page's animation, which is CrawlQ's loop in miniature. Pages are discovered through links
// (dashed outline, placeholder lines), fetched one after another (a scan line reveals their text), then a
// question is typed into the bar at the bottom and the sentences that answer it light up across the pages,
// numbered like citations, with dotted lines into the question. After a few questions it starts over.
const PAGES = [
    {
        url: '/docs/getting-started',
        text: [
            'CrawlQ turns a website into something you can search and question.',
            'Add a source with a few seed URLs, then start a crawl.',
            'The crawler follows links up to the depth you choose.',
            'Every page it fetches is split into passages.',
            'Each passage gets an embedding that captures its meaning.',
            'Chat answers from the closest passages and cites each source.',
        ],
    },
    {
        url: '/wiki/Web_crawler',
        text: [
            'A web crawler is a program that visits pages and follows their links.',
            'It starts from a list of seed URLs.',
            'Polite crawlers read robots.txt before fetching a site.',
            'They also wait between requests to the same host.',
            'A search engine uses its crawler to decide which pages to index.',
            'Indexed pages are ranked by how relevant they are to a query.',
        ],
    },
    {
        url: '/docs/robots-txt',
        text: [
            'robots.txt is a plain text file at the root of a site.',
            'It tells crawlers which paths they may fetch.',
            'A Disallow rule blocks a path for a given user agent.',
            'Websites use it to keep crawlers out of private or duplicate pages.',
            'It is a convention, not access control.',
        ],
    },
    {
        url: '/docs/api/authentication',
        text: [
            'Every API request needs an auth token.',
            'Create a token in your account settings.',
            'Send it in the Authorization header as a bearer token.',
            'The public API has a rate limit of 60 requests per minute.',
            'Requests over the rate limit get status 429.',
        ],
    },
    {
        url: '/react/useEffect',
        text: [
            'useEffect runs side effects after a component renders.',
            'Return a cleanup function from the effect.',
            'React runs the cleanup before the effect runs again.',
            'It also runs the cleanup when the component unmounts.',
            'Use cleanup to cancel requests and remove listeners.',
        ],
    },
    {
        url: '/changelog',
        text: [
            'Version 3 adds semantic search and cited answers.',
            'Version 2 only had keyword search.',
            'In version 3, crawls resume after a restart.',
            'Pricing is unchanged: the free plan includes three sources.',
            'Paid plans raise the page limit per crawl.',
        ],
    },
]

// the kind of thing people ask a crawled site; a sentence answers a question when it contains one of its keys
const QUERIES = [
    { q: 'What is a web crawler?', keys: ['web crawler is', 'follows links', 'seed urls'] },
    { q: 'What is a robots.txt file and why do websites use it?', keys: ['robots.txt', 'disallow'] },
    { q: 'What is semantic search?', keys: ['semantic', 'embedding', 'meaning'] },
    { q: 'How are answers cited?', keys: ['cites', 'cited'] },
    { q: 'How do I clean up side effects in useEffect?', keys: ['cleanup', 'side effects'] },
    { q: 'Which pages explain how to set up authentication?', keys: ['auth', 'bearer'] },
    { q: 'What changed between version 2 and version 3?', keys: ['version 3', 'version 2'] },
    { q: 'How does a search engine decide which pages to index?', keys: ['index', 'ranked'] },
    { q: 'What are the rate limits for the public API?', keys: ['rate limit'] },
    { q: 'Summarize what this site says about pricing.', keys: ['pricing', 'free plan', 'paid plans'] },
]

const GREY = '161, 161, 170'
const WHITE = '237, 237, 237'
const BG = '#070707'
const FONT = "11px 'Geist Mono', ui-monospace, monospace"
const LINE = 15
const FETCH_MS = 1100
const FETCHERS = 2 // pages fetched at once
const QUERY_MS = 5600
const QUERIES_PER_CYCLE = 3
const FADE_MS = 900
const MAX_HITS = 4

const clamp = (t) => Math.min(1, Math.max(0, t))
const ease = (t) => 1 - (1 - t) ** 3
const shuffle = (list) =>
    list
        .map((v) => [Math.random(), v])
        .sort((a, b) => a[0] - b[0])
        .map(([, v]) => v)

export default function CrawlArt() {
    const ref = useRef(null)

    useEffect(() => {
        const canvas = ref.current
        const ctx = canvas.getContext('2d')
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches
        let w = 0
        let h = 0
        let cards = []
        let bar = null
        let phase = 'crawl'
        let phaseAt = 0
        let nextFetch = 0
        let queries = []
        let query = null
        let queryCount = 0
        let raf = 0

        function build(now) {
            const dpr = window.devicePixelRatio || 1
            w = canvas.clientWidth
            h = canvas.clientHeight
            canvas.width = Math.round(w * dpr)
            canvas.height = Math.round(h * dpr)
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
            ctx.font = FONT

            const gap = w < 500 ? 12 : 20
            const barH = 44
            const cols = w >= 640 ? 3 : 2
            const rows = h - barH - gap >= 400 ? 2 : 1
            const cardW = (w - gap * (cols - 1)) / cols
            const cardH = (h - barH - gap - gap * (rows - 1)) / rows
            bar = { x: 0, y: h - barH, w, h: barH }

            // wrap each sentence to the card width, leaving a gutter on the right for citation numbers;
            // lines past the bottom of the card are dropped
            const charW = ctx.measureText('m').width
            const maxChars = Math.max(10, Math.floor((cardW - 56) / charW))
            const maxLines = Math.floor((cardH - 46) / LINE)
            const pages = shuffle(PAGES).slice(0, cols * rows)
            cards = pages.map((page, i) => {
                const lines = []
                page.text.forEach((sentence, s) => {
                    let line = ''
                    for (const word of sentence.split(' ')) {
                        if (line && line.length + 1 + word.length > maxChars) {
                            lines.push({ text: line, s })
                            line = word
                        } else line = line ? `${line} ${word}` : word
                    }
                    lines.push({ text: line, s })
                })
                const shown = lines.slice(0, maxLines)
                return {
                    page,
                    col: i % cols,
                    row: Math.floor(i / cols),
                    x: (i % cols) * (cardW + gap),
                    y: Math.floor(i / cols) * (cardH + gap),
                    w: cardW,
                    h: cardH,
                    lines: shown,
                    bars: shown.map(() => 0.35 + Math.random() * 0.6),
                    parent: -1,
                    discoveredAt: null,
                    fetchAt: null,
                    fetchedAt: null,
                }
            })

            // the link structure: a random spanning tree over neighbouring cards, rooted at a random seed page
            const seed = Math.floor(Math.random() * cards.length)
            const reached = new Set([seed])
            while (reached.size < cards.length) {
                const options = []
                for (const i of reached) {
                    cards.forEach((c, j) => {
                        const next = Math.abs(c.col - cards[i].col) + Math.abs(c.row - cards[i].row) === 1
                        if (next && !reached.has(j)) options.push([i, j])
                    })
                }
                const [from, to] = options[Math.floor(Math.random() * options.length)]
                cards[to].parent = from
                reached.add(to)
            }
            cards[seed].discoveredAt = now

            queries = shuffle(QUERIES).filter((q) => hitsFor(q).length > 0)
            phase = 'crawl'
            nextFetch = now + 400
            query = null
            queryCount = 0
        }

        function hitsFor(q) {
            const hits = []
            cards.forEach((card, c) => {
                for (const s of new Set(card.lines.map((l) => l.s))) {
                    const text = card.page.text[s].toLowerCase()
                    if (q.keys.some((k) => text.includes(k))) hits.push({ c, s })
                }
            })
            return hits.slice(0, MAX_HITS)
        }

        function startQuery(at) {
            const q = queries[queryCount % queries.length]
            query = { ...q, at, hits: hitsFor(q), typed: q.q.length * 26 }
        }

        function step(now) {
            if (phase === 'crawl') {
                const fetching = cards.filter((c) => c.fetchAt !== null && c.fetchedAt === null).length
                const waiting = cards.find((c) => c.discoveredAt !== null && c.fetchAt === null && now - c.discoveredAt > 350)
                if (waiting && fetching < FETCHERS && now >= nextFetch) {
                    waiting.fetchAt = now
                    nextFetch = now + 250
                }
                cards.forEach((card, i) => {
                    if (card.fetchAt === null || card.fetchedAt !== null || now < card.fetchAt + FETCH_MS) return
                    card.fetchedAt = now
                    // fetching a page reveals its links: its children get discovered
                    cards.forEach((child) => {
                        if (child.parent === i) child.discoveredAt = now
                    })
                })
                if (cards.every((c) => c.fetchedAt !== null)) {
                    phase = 'query'
                    startQuery(now + 700)
                }
            } else if (phase === 'query' && now - query.at > QUERY_MS) {
                queryCount++
                if (queryCount < Math.min(QUERIES_PER_CYCLE, queries.length)) startQuery(now + 300)
                else {
                    phase = 'fade'
                    phaseAt = now
                }
            } else if (phase === 'fade' && now - phaseAt > FADE_MS) {
                build(now)
            }
        }

        function draw(now) {
            ctx.clearRect(0, 0, w, h)
            ctx.globalAlpha = phase === 'fade' ? 1 - clamp((now - phaseAt) / FADE_MS) : 1
            ctx.font = FONT
            ctx.textBaseline = 'middle'
            ctx.lineWidth = 1

            // links between pages, with a small packet travelling along each as the child is discovered
            ctx.setLineDash([2, 4])
            for (const card of cards) {
                if (card.parent < 0 || card.discoveredAt === null) continue
                const [a, b] = linkEnds(cards[card.parent], card)
                ctx.strokeStyle = `rgba(${GREY}, 0.35)`
                ctx.beginPath()
                ctx.moveTo(a.x, a.y)
                ctx.lineTo(b.x, b.y)
                ctx.stroke()
                const t = (now - card.discoveredAt) / 450
                if (t < 1) {
                    ctx.fillStyle = `rgb(${WHITE})`
                    ctx.fillRect(a.x + (b.x - a.x) * ease(t) - 2, a.y + (b.y - a.y) * ease(t) - 2, 4, 4)
                }
            }
            ctx.setLineDash([])

            let hitAlpha = 0
            if (query && now >= query.at + query.typed) hitAlpha = 1 - clamp((now - query.at - (QUERY_MS - 600)) / 600)
            cards.forEach((card, c) => drawCard(card, c, now, hitAlpha))
            drawBar(now)
            if (hitAlpha > 0) drawHits(now, hitAlpha)
            ctx.globalAlpha = 1
        }

        // where a link line meets two neighbouring cards: facing edges, at their middle
        function linkEnds(from, to) {
            const sameRow = from.row === to.row
            const [first, second] = (sameRow ? from.x < to.x : from.y < to.y) ? [from, to] : [to, from]
            const ends = sameRow
                ? [
                      { x: first.x + first.w, y: first.y + first.h / 2 },
                      { x: second.x, y: first.y + first.h / 2 },
                  ]
                : [
                      { x: first.x + first.w / 2, y: first.y + first.h },
                      { x: first.x + first.w / 2, y: second.y },
                  ]
            return from === first ? ends : ends.reverse()
        }

        function drawCard(card, c, now, hitAlpha) {
            if (card.discoveredAt === null) return
            const base = ctx.globalAlpha
            ctx.globalAlpha = base * ease(clamp((now - card.discoveredAt) / 400))
            const fetched = card.fetchedAt !== null
            const scan = card.fetchAt === null ? -1 : fetched ? Infinity : card.y + 38 + ((now - card.fetchAt) / FETCH_MS) * (card.h - 38)

            ctx.save()
            ctx.beginPath()
            ctx.rect(card.x, card.y, card.w, card.h)
            ctx.clip()
            ctx.fillStyle = BG
            ctx.fillRect(card.x, card.y, card.w, card.h)
            ctx.strokeStyle = `rgba(${GREY}, 0.3)`
            if (card.fetchAt === null) ctx.setLineDash([4, 4])
            ctx.strokeRect(card.x + 0.5, card.y + 0.5, card.w - 1, card.h - 1)
            ctx.setLineDash([])

            // title row: the page's url, known as soon as a link to it is found
            ctx.fillStyle = `rgba(${GREY}, 0.5)`
            ctx.fillRect(card.x + 12, card.y + 15, 5, 5)
            ctx.fillStyle = `rgba(${GREY}, ${fetched ? 0.85 : 0.55})`
            ctx.fillText(card.page.url, card.x + 24, card.y + 18)
            ctx.fillStyle = `rgba(${GREY}, 0.14)`
            ctx.fillRect(card.x, card.y + 34, card.w, 1)

            const hits = hitAlpha > 0 ? query.hits.filter((hit) => hit.c === c) : []
            card.lines.forEach((line, i) => {
                const y = card.y + 50 + i * LINE
                if (y < scan) {
                    const hit = hits.some((hit) => hit.s === line.s)
                    if (hit) {
                        ctx.fillStyle = `rgba(${WHITE}, ${0.07 * hitAlpha})`
                        ctx.fillRect(card.x + 8, y - LINE / 2, card.w - 16, LINE)
                    }
                    ctx.fillStyle = hit ? `rgba(${WHITE}, ${0.5 + 0.5 * hitAlpha})` : `rgba(${GREY}, 0.5)`
                    ctx.fillText(line.text, card.x + 14, y)
                } else {
                    // not fetched yet: placeholder bars where the text will be
                    ctx.fillStyle = `rgba(${GREY}, 0.09)`
                    ctx.fillRect(card.x + 14, y - 3, (card.w - 28) * card.bars[i], 6)
                }
            })

            if (!fetched && card.fetchAt !== null && scan < card.y + card.h) {
                ctx.fillStyle = `rgba(${WHITE}, 0.55)`
                ctx.fillRect(card.x + 1, scan, card.w - 2, 1)
            }
            ctx.restore()
            ctx.globalAlpha = base
        }

        function drawBar(now) {
            ctx.fillStyle = BG
            ctx.fillRect(bar.x, bar.y, bar.w, bar.h)
            ctx.strokeStyle = `rgba(${GREY}, 0.3)`
            ctx.strokeRect(bar.x + 0.5, bar.y + 0.5, bar.w - 1, bar.h - 1)
            const y = bar.y + bar.h / 2
            ctx.fillStyle = `rgba(${GREY}, 0.7)`
            ctx.fillText('ask ›', bar.x + 14, y)
            const x = bar.x + 14 + ctx.measureText('ask › ').width

            // while crawling, the bar reports progress instead
            if (!query || now < query.at) {
                const done = cards.filter((c) => c.fetchedAt !== null).length
                ctx.fillStyle = `rgba(${GREY}, 0.45)`
                ctx.fillText(phase === 'crawl' ? `crawling… ${done} of ${cards.length} pages indexed` : `${cards.length} pages indexed`, x, y)
                return
            }
            const age = now - query.at
            const out = 1 - clamp((age - (QUERY_MS - 600)) / 600)
            const text = query.q.slice(0, Math.floor(age / 26))
            // like an input: once the question is wider than the bar, it scrolls so the caret stays in view
            const room = bar.x + bar.w - 14 - 10 - x
            const shift = Math.max(0, ctx.measureText(text).width - room)
            ctx.save()
            ctx.beginPath()
            ctx.rect(x, bar.y, room + 10, bar.h)
            ctx.clip()
            ctx.fillStyle = `rgba(${WHITE}, ${0.95 * out})`
            ctx.fillText(text, x - shift, y)
            if (Math.floor(now / 500) % 2 === 0 || age < query.typed) {
                ctx.fillRect(x - shift + ctx.measureText(text).width + 2, y - 7, 6, 14)
            }
            ctx.restore()
            if (age > query.typed + 300 && w > 640) {
                const pages = new Set(query.hits.map((hit) => hit.c)).size
                const note = `${query.hits.length} passage${query.hits.length === 1 ? '' : 's'} · ${pages} page${pages === 1 ? '' : 's'}`
                ctx.fillStyle = `rgba(${GREY}, ${0.6 * out})`
                ctx.fillText(note, bar.x + bar.w - 14 - ctx.measureText(note).width, y)
            }
        }

        // dotted lines from each answering sentence down into the question, numbered like citations
        function drawHits(now, alpha) {
            const age = now - query.at - query.typed
            query.hits.forEach((hit, n) => {
                const t = ease(clamp((age - n * 160) / 500))
                if (t <= 0) return
                const card = cards[hit.c]
                const i = card.lines.findIndex((l) => l.s === hit.s)
                const sx = card.x + card.w - 20
                const sy = card.y + 50 + i * LINE
                // straight down the cards' right-hand gutter (kept free of text) into the question bar
                const ex = sx
                const ey = bar.y

                ctx.globalAlpha = alpha
                ctx.strokeStyle = `rgba(${WHITE}, 0.6)`
                ctx.setLineDash([2, 4])
                ctx.beginPath()
                ctx.moveTo(sx, sy + 8)
                ctx.lineTo(sx, sy + 8 + (ey - sy - 8) * t)
                ctx.stroke()
                ctx.setLineDash([])

                ctx.fillStyle = `rgb(${WHITE})`
                ctx.fillRect(sx - 8, sy - 8, 16, 16)
                ctx.fillStyle = BG
                ctx.textAlign = 'center'
                ctx.fillText(String(n + 1), sx, sy + 0.5)
                ctx.textAlign = 'left'
                if (t === 1) {
                    ctx.fillStyle = `rgb(${WHITE})`
                    ctx.fillRect(ex - 2, ey - 2, 4, 4)
                }
                ctx.globalAlpha = 1
            })
        }

        function frame(now) {
            if (cards.length) {
                step(now)
                draw(now)
            }
            raf = requestAnimationFrame(frame)
        }

        // reduced motion: every page fetched, one question answered, drawn once
        function drawStill() {
            cards.forEach((c) => {
                c.discoveredAt = c.fetchAt = c.fetchedAt = -1e6
            })
            phase = 'query'
            startQuery(0)
            draw(query.typed + 2000)
        }

        const observer = new ResizeObserver(() => {
            build(performance.now())
            if (still && cards.length) drawStill()
        })
        observer.observe(canvas)
        if (!still) raf = requestAnimationFrame(frame)
        return () => {
            observer.disconnect()
            cancelAnimationFrame(raf)
        }
    }, [])

    return <canvas ref={ref} aria-hidden="true" />
}
