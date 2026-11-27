const BOXES = [
    { x: 360, y: 24, title: 'Frontend', sub: 'React · Cloudflare Pages', color: 'blue' },
    { x: 740, y: 24, title: 'The web', sub: 'sites being crawled', color: 'cyan' },
    { x: 20, y: 150, title: 'Gemini', sub: 'embeddings', color: 'pink' },
    { x: 20, y: 262, title: 'Groq / Cohere', sub: 'chat models', color: 'pink' },
    { x: 360, y: 190, h: 80, title: 'API server', sub: 'Node + Express · Heroku', color: 'violet' },
    { x: 740, y: 190, h: 80, title: 'Crawler', sub: 'Go · Heroku', color: 'amber' },
    { x: 335, y: 356, w: 250, title: 'App database', sub: 'Postgres + pgvector · Supabase', color: 'green' },
    { x: 740, y: 356, title: 'Crawler database', sub: 'Postgres · Supabase', color: 'green' },
]

// [x1, y1, x2, y2, label, label x, label y, label anchor, both directions]
const LINKS = [
    [460, 88, 460, 190, 'JSON + streamed answers', 472, 143, 'start', true],
    [360, 214, 220, 186, 'embed text', 300, 182, 'middle'],
    [360, 246, 220, 290, 'stream answer', 305, 302, 'middle'],
    [560, 230, 740, 230, 'start · poll · pull', 650, 220, 'middle'],
    [840, 190, 840, 88, 'fetch pages', 828, 143, 'end'],
    [460, 270, 460, 356, 'sources, chunks, chats', 472, 317, 'start', true],
    [840, 270, 840, 356, 'pages, failures', 828, 317, 'end', true],
]

function Architecture() {
    return (
        <div className="diagram-scroll">
            <svg className="diagram" viewBox="0 0 960 440" role="img" aria-label="How the parts of CrawlQ connect">
                <defs>
                    {/* a classic arrowhead with sides curving inward, like a hand-drawn one; the tip sits on the box edge */}
                    <marker
                        id="how-arrow"
                        viewBox="0 0 12 10"
                        refX="12"
                        refY="5"
                        markerWidth="13"
                        markerHeight="11"
                        markerUnits="userSpaceOnUse"
                        orient="auto-start-reverse"
                    >
                        <path d="M12 5C8 4.2 4 2.2 1 0C2.6 3 2.6 7 1 10C4 7.8 8 5.8 12 5Z" className="diagram-head" />
                    </marker>
                </defs>
                {LINKS.map(([x1, y1, x2, y2, label, lx, ly, anchor, both]) => (
                    <g key={label}>
                        <line
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            className="diagram-link"
                            markerEnd="url(#how-arrow)"
                            markerStart={both ? 'url(#how-arrow)' : undefined}
                        />
                        <text x={lx} y={ly} className="diagram-label" textAnchor={anchor}>
                            {label}
                        </text>
                    </g>
                ))}
                <text x={650} y={250} className="diagram-label" textAnchor="middle">
                    secret token
                </text>
                {BOXES.map((b) => {
                    const h = b.h ?? 64
                    const w = b.w ?? 200 // a wider box stays centered on the same x + 100
                    return (
                        <g key={b.title} style={{ '--c': `var(--how-${b.color})` }}>
                            <rect x={b.x} y={b.y} width={w} height={h} rx={6} className="diagram-box" />
                            <text x={b.x + w / 2} y={b.y + h / 2 - 4} textAnchor="middle" className="diagram-title">
                                {b.title}
                            </text>
                            <text x={b.x + w / 2} y={b.y + h / 2 + 15} textAnchor="middle" className="diagram-sub">
                                {b.sub}
                            </text>
                        </g>
                    )
                })}
            </svg>
        </div>
    )
}

function Section({ n, title, color, children }) {
    return (
        <section className="card how-section" style={{ '--c': `var(--how-${color})` }}>
            <div className="card-header">
                <h2>
                    {n && <span className="how-n">{n}</span>}
                    {title}
                </h2>
            </div>
            <div className="card-body how-body">{children}</div>
        </section>
    )
}

const CRAWL_STEPS = [
    { tag: 'queued', title: 'Start', text: 'The server saves the crawl with your options and hands it to the crawler.' },
    { tag: 'crawling', title: 'Fetch', text: 'Workers fetch pages in parallel, keep the readable text and follow links up to the depth limit.' },
    { tag: 'pulling', title: 'Copy', text: 'Finished pages are pulled into the app database, 50 at a time.' },
    { tag: 'indexing', title: 'Index', text: 'New and changed pages are made searchable (next section).' },
    { tag: 'completed', title: 'Done', text: 'Everything is searchable. Pages that failed are listed with the reason.' },
]

export default function HowItWorks() {
    return (
        <div className="page how">
            <div className="page-header">
                <h1>How it works</h1>
            </div>

            <div className="stack">
                <Section title="The parts" color="violet">
                    <Architecture />
                    <dl className="how-parts">
                        <div style={{ '--c': 'var(--how-violet)' }}>
                            <dt>API server</dt>
                            <dd>
                                Handles accounts, sources, search and chat. In the background it follows running crawls and
                                indexes new pages.
                            </dd>
                        </div>
                        <div style={{ '--c': 'var(--how-amber)' }}>
                            <dt>Crawler</dt>
                            <dd>
                                Fetches and parses pages when the server asks. It knows nothing about users and only answers
                                the server.
                            </dd>
                        </div>
                        <div style={{ '--c': 'var(--how-green)' }}>
                            <dt>Databases</dt>
                            <dd>
                                One Postgres per service, both on Supabase: the app’s holds searchable passages and their vectors, the crawler’s
                                holds raw pages.
                            </dd>
                        </div>
                        <div style={{ '--c': 'var(--how-pink)' }}>
                            <dt>AI services</dt>
                            <dd>
                                Gemini turns text into vectors for search. Groq writes chat answers, with Cohere taking over
                                when it’s busy.
                            </dd>
                        </div>
                    </dl>
                </Section>

                <Section n="1" title="Crawling a source" color="amber">
                    <ol className="flow">
                        {CRAWL_STEPS.map((s) => (
                            <li key={s.tag} className="flow-step">
                                <span className="flow-tag">{s.tag}</span>
                                <h3>{s.title}</h3>
                                <p>{s.text}</p>
                            </li>
                        ))}
                    </ol>
                    <p>
                        The source page refreshes the progress every <strong>3 seconds</strong>, and the server checks on the crawler every
                        <strong>4 seconds</strong>. Re-crawls are quick: an unchanged page answers “304 Not Modified” and its
                        stored text is reused.
                    </p>
                    <p>
                        <strong className="how-key">Private networks are off limits.</strong> Every address a crawl connects to
                        is checked at connect time, redirects included, so a URL can’t reach localhost, cloud metadata or
                        internal hosts.
                    </p>
                    <p>
                        <strong className="how-key">Polite crawling.</strong> robots.txt is honored, each host gets at least
                        500 ms between requests, pages are capped at 5 MB, and failures have their own budget so a broken site
                        can’t keep a crawl going.
                    </p>
                </Section>

                <Section n="2" title="Indexing a page" color="green">
                    <p className="how-pipe">
                        <span>chunk</span> <i className="how-arrow" /> <span>embed</span> <i className="how-arrow" /> <span>store</span>
                    </p>
                    <p>
                        Each page is cut into passages of about 250 words that end on a sentence and overlap a little, so no
                        idea is cut in half. Gemini turns every passage into a vector, a list of 768 numbers that captures its
                        meaning, and the passages are saved with their vectors and a keyword index. Pages whose text hasn’t
                        changed since the last crawl are skipped.
                    </p>
                </Section>

                <Section n="3" title="Searching" color="blue">
                    <p className="how-pipe">
                        <span>by meaning</span> + <span>by keyword</span> <i className="how-arrow" /> <span>merged</span>
                    </p>
                    <p>
                        Every search runs two ways at once: by meaning, finding passages whose vectors sit closest to your
                        question’s, and by keyword, with Postgres full-text search. The two rankings are merged so passages
                        both agree on come first.
                    </p>
                    <p>
                        Meaning catches paraphrases; keywords catch exact names, numbers and identifiers that meaning blurs. On
                        the project’s test questions, the right passage came first <strong>91%</strong> of the time, against
                        87% with meaning alone.
                    </p>
                </Section>

                <Section n="4" title="Chatting" color="pink">
                    <p className="how-pipe">
                        <span>search</span> <i className="how-arrow" /> <span>answer</span> <i className="how-arrow" /> <span>cite</span>
                    </p>
                    <p>
                        Your question goes through the same search, over the sources attached to the chat. The best passages
                        are sent to the model with the recent conversation, and it’s told to answer only from them and cite
                        them as [1], [2].
                    </p>
                    <p>
                        The answer streams in as it’s written. If a model is busy, the next one takes over before the first
                        word. Citations link to the real pages the passages came from, so they can’t point somewhere made up.
                    </p>
                </Section>
            </div>
        </div>
    )
}
