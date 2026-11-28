import { ChevronDown, ChevronLeft, ChevronUp, Globe, ExternalLink, LoaderCircle, Pencil, Play, Plus, RefreshCw, Square, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, rangeHint, timeAgo } from '../api.js'
import Modal from '../components/Modal.jsx'
import usePresence from '../usePresence.js'

const ACTIVE = ['queued', 'crawling', 'pulling', 'indexing']
const POLL_MS = 3000

const STATUS_TONE = {
    queued: 'info',
    crawling: 'info',
    pulling: 'info',
    indexing: 'info',
    completed: 'success',
    failed: 'danger',
    pending: '',
    indexed: 'success',
}

const STATUS_LABEL = { queued: 'crawling', pulling: 'indexing' }

function StatusBadge({ status }) {
    return <span className={`badge ${STATUS_TONE[status] ?? ''}`}>{STATUS_LABEL[status] ?? status}</span>
}

const parseUrls = (text) =>
    text
        .split(/\s+/)
        .map((u) => u.trim())
        .filter(Boolean)

export default function Sources({ sources, reloadSources, settings, active }) {
    const [selectedId, setSelectedId] = useState(null)
    const [creating, setCreating] = useState(false)
    const showCreate = usePresence(creating, 440)
    const nameRef = useRef(null)
    const [name, setName] = useState('')
    const [urls, setUrls] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)

    useEffect(() => {
        if (creating) nameRef.current?.focus({ preventScroll: true })
    }, [creating])

    if (selectedId) {
        return (
            <SourceDetail
                id={selectedId}
                active={active}
                settings={settings}
                reloadSources={reloadSources}
                onBack={() => setSelectedId(null)}
            />
        )
    }

    async function create(e) {
        e.preventDefault()
        setError('')
        setBusy(true)
        try {
            const { source } = await api('/api/sources', { method: 'POST', body: { name, urls: parseUrls(urls) } })
            await reloadSources()
            setCreating(false)
            setName('')
            setUrls('')
            setSelectedId(source.id) // straight to the crawl settings
        } catch (err) {
            setError(err.message)
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="page">
            <div className="page-header">
                <div>
                    <h1>Sources</h1>
                    <p>Websites CrawlQ crawls and indexes. Attach them in Chat or Search.</p>
                </div>
                <button className="btn btn-primary" onClick={() => setCreating(true)} disabled={creating}>
                    <Plus size={18} /> Create source
                </button>
            </div>

            <div className="stack">
                {showCreate && (
                    <div className="collapse" data-state={creating ? 'open' : 'closed'}>
                        <div className="collapse-inner">
                            <form className="card" onSubmit={create}>
                                <div className="card-header">
                                    <div>
                                        <h2>New source</h2>
                                        <p>Give it a name and the URLs the crawler should start from.</p>
                                    </div>
                                </div>
                                <div className="card-body stack">
                                    {error && <div className="alert">{error}</div>}
                                    <label className="field">
                                        <span>Name</span>
                                        <input
                                            className="input"
                                            value={name}
                                            onChange={(e) => setName(e.target.value)}
                                            placeholder="React docs"
                                            ref={nameRef}
                                            required
                                        />
                                    </label>
                                    <label className="field">
                                        <span>Seed URLs</span>
                                        <textarea
                                            className="textarea mono"
                                            rows={4}
                                            value={urls}
                                            onChange={(e) => setUrls(e.target.value)}
                                            placeholder={'https://react.dev/reference\nhttps://react.dev/learn'}
                                            required
                                        />
                                        <small>One per line. The crawl starts here.</small>
                                    </label>
                                </div>
                                <div className="card-footer">
                                    <button type="button" className="btn" onClick={() => setCreating(false)}>
                                        Cancel
                                    </button>
                                    <button className="btn btn-primary" disabled={busy}>
                                        Create source
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                )}

                <div className="card">
                    {sources.length === 0 ? (
                        <div className="empty">
                            <Globe size={40} />
                            <h3>No sources yet</h3>
                            <p>Create a source with a few seed URLs, then start a crawl.</p>
                        </div>
                    ) : (
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Name</th>
                                        <th>Indexed pages</th>
                                        <th>Total pages</th>
                                        <th>Created</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sources.map((s) => (
                                        <tr key={s.id} className="clickable" onClick={() => setSelectedId(s.id)}>
                                            <td className="cell-title">{s.name}</td>
                                            <td className="num">{s.indexed_count}</td>
                                            <td className="num">{s.document_count}</td>
                                            <td>{timeAgo(s.created_at)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}

function SourceDetail({ id, active, settings, reloadSources, onBack }) {
    const [data, setData] = useState(null) // { source, crawls, documents }: the whole page, from one request
    const [error, setError] = useState('')

    const load = useCallback(() => {
        return api(`/api/sources/${id}`)
            .then(setData)
            .catch((err) => setError(err.message))
    }, [id])

    useEffect(() => {
        load()
    }, [load])

    const latestCrawl = data?.crawls[0] ?? null
    const activeId = latestCrawl && ACTIVE.includes(latestCrawl.status) ? latestCrawl.id : null
    // While the crawl runs, poll only its progress and its documents' statuses, and update the list's badges from
    // them. The whole page (titles, urls) is reloaded only when the crawl moves to a new stage or new pages appear.
    const latestStatus = latestCrawl?.status
    const documentsRef = useRef([])
    documentsRef.current = data?.documents ?? []
    useEffect(() => {
        if (!active || !activeId) return
        const timer = setInterval(async () => {
            try {
                const { crawl, statuses } = await api(`/api/crawls/${activeId}`)
                const known = new Set(documentsRef.current.map((d) => d.id))
                if (crawl.status === latestStatus && statuses.every((s) => known.has(s.id))) {
                    const byId = new Map(statuses.map((s) => [s.id, s]))
                    setData((d) => ({
                        ...d,
                        crawls: d.crawls.map((c) => (c.id === crawl.id ? crawl : c)),
                        documents: d.documents.map((doc) => (byId.has(doc.id) ? { ...doc, ...byId.get(doc.id) } : doc)),
                    }))
                } else {
                    await load()
                    if (!ACTIVE.includes(crawl.status)) reloadSources().catch(() => {})
                }
            } catch {}
        }, POLL_MS)
        return () => clearInterval(timer)
    }, [active, activeId, latestStatus, load, reloadSources])

    const source = data?.source
    const crawls = data?.crawls ?? []
    const documents = data?.documents ?? []

    if (!source) {
        return (
            <div className="page">
                <button className="back" onClick={onBack}>
                    <ChevronLeft size={18} /> Sources
                </button>
                {error ? <div className="alert">{error}</div> : <LoaderCircle className="spin" size={22} />}
            </div>
        )
    }

    const indexedCount = documents.filter((d) => d.index_status === 'indexed').length
    const failedDocs = documents.filter((d) => d.index_status === 'failed').length

    return (
        <div className="page">
            <button className="back" onClick={onBack}>
                <ChevronLeft size={18} /> Sources
            </button>
            <div className="page-header">
                <div>
                    <h1>{source.name}</h1>
                    <p>
                        {indexedCount} indexed pages · created {timeAgo(source.created_at)}
                    </p>
                </div>
                <DeleteSource
                    id={id}
                    name={source.name}
                    onDeleted={() => {
                        reloadSources()
                        onBack()
                    }}
                />
            </div>

            <div className="stack">
                {error && <div className="alert">{error}</div>}

                <SeedUrls source={source} onSaved={load} />

                {!activeId && (
                    <StartCrawl
                        sourceId={id}
                        settings={settings}
                        disabled={source.urls.length === 0}
                        onStarted={() => {
                            load()
                            reloadSources()
                        }}
                    />
                )}

                {latestCrawl && <CrawlProgress crawl={latestCrawl} />}

                {latestCrawl && !activeId && latestCrawl.failed > 0 && <FailedPages key={latestCrawl.id} crawl={latestCrawl} />}

                {crawls.length > 0 && (
                    <div className="card">
                        <div className="card-header">
                            <h2>Crawl history</h2>
                        </div>
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Crawl</th>
                                        <th>Status</th>
                                        <th>Pages</th>
                                        <th>Limits</th>
                                        <th>Started</th>
                                        <th>Note</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {crawls.map((c) => (
                                        <tr key={c.id}>
                                            <td className="mono">#{c.id}</td>
                                            <td>
                                                <StatusBadge status={c.status} />
                                            </td>
                                            <td className="num">{c.processed}</td>
                                            <td className="cell-sub">
                                                depth {c.max_depth} · {c.max_pages} pages{c.recursive ? '' : ' · seeds only'}
                                            </td>
                                            <td>{timeAgo(c.created_at)}</td>
                                            <td className="cell-sub" title={c.error || ''}>
                                                {c.error || '—'}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                <div className="card">
                    <div className="card-header">
                        <div>
                            <h2>Documents</h2>
                            <p>Pages pulled from the crawler and their indexing status.</p>
                        </div>
                        {failedDocs > 0 && (
                            <button
                                className="btn btn-sm"
                                onClick={async () => {
                                    await api(`/api/sources/${id}/reindex`, { method: 'POST' })
                                    load()
                                }}
                            >
                                <RefreshCw size={16} /> Retry {failedDocs} failed
                            </button>
                        )}
                    </div>
                    {documents.length === 0 ? (
                        <div className="empty">
                            {activeId
                                ? 'Pages show up here once the crawler hands them over.'
                                : 'No documents yet. Run a crawl to fill this source.'}
                        </div>
                    ) : (
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Page</th>
                                        <th>Depth</th>
                                        <th>Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {documents.map((d) => (
                                        <tr key={d.id}>
                                            <td>
                                                <div className="cell-title">{d.title || 'Untitled'}</div>
                                                <div className="cell-sub">
                                                    <a href={d.url} target="_blank" rel="noreferrer">
                                                        {d.url}
                                                    </a>
                                                </div>
                                            </td>
                                            <td className="num">{d.depth ?? '—'}</td>
                                            <td title={d.index_error || ''}>
                                                <StatusBadge status={d.index_status} />
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}

function FailedPages({ crawl }) {
    const [failures, setFailures] = useState(null)
    const [error, setError] = useState('')
    const [open, setOpen] = useState(true)

    useEffect(() => {
        api(`/api/crawls/${crawl.id}/failures`)
            .then((data) => setFailures(data.failures))
            .catch((err) => setError(err.message))
    }, [crawl.id])

    return (
        <div className="card">
            <div className="card-header">
                <div>
                    <h2>Failed pages</h2>
                    <p>
                        {crawl.failed} page{crawl.failed === 1 ? '' : 's'} in crawl #{crawl.id} couldn't be fetched.
                    </p>
                </div>
                <button className="icon-btn" onClick={() => setOpen(!open)} title={open ? 'Collapse' : 'Expand'}>
                    {open ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                </button>
            </div>
            <div className={`fold ${open ? '' : 'closed'}`} inert={!open}>
                <div className="fold-inner">
                    {error && (
                        <div className="card-body">
                            <div className="alert">{error}</div>
                        </div>
                    )}
                    {!failures && !error && (
                        <div className="card-body">
                            <LoaderCircle className="spin" size={20} />
                        </div>
                    )}
                    {failures && (
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>URL</th>
                                        <th>Status</th>
                                        <th>Reason</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {failures.map((f, i) => (
                                        <tr key={i}>
                                            <td className="cell-sub">
                                                <a href={f.url} target="_blank" rel="noreferrer" title={f.url}>
                                                    {f.url}
                                                </a>
                                            </td>
                                            <td className="num">{f.statusCode ?? '—'}</td>
                                            <td className="cell-sub" title={f.error}>
                                                {f.error}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}

function SeedUrls({ source, onSaved }) {
    const [editing, setEditing] = useState(false)
    const [text, setText] = useState('')
    const [error, setError] = useState('')

    async function save() {
        setError('')
        try {
            await api(`/api/sources/${source.id}`, { method: 'PATCH', body: { urls: parseUrls(text) } })
            setEditing(false)
            onSaved()
        } catch (err) {
            setError(err.message)
        }
    }

    return (
        <div className="card">
            <div className="card-header">
                <h2>Seed URLs</h2>
                {!editing && (
                    <button
                        className="btn btn-sm"
                        onClick={() => {
                            setText(source.urls.join('\n'))
                            setEditing(true)
                        }}
                    >
                        <Pencil size={16} /> Edit
                    </button>
                )}
            </div>
            {editing ? (
                <>
                    <div className="card-body stack">
                        {error && <div className="alert">{error}</div>}
                        <textarea className="textarea mono" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
                    </div>
                    <div className="card-footer">
                        <button className="btn" onClick={() => setEditing(false)}>
                            Cancel
                        </button>
                        <button className="btn btn-primary" onClick={save}>
                            Save
                        </button>
                    </div>
                </>
            ) : (
                <div className="card-body" style={{ paddingTop: 10, paddingBottom: 10 }}>
                    {source.urls.length === 0 ? (
                        <span className="hint">No seed URLs. Add some before crawling.</span>
                    ) : (
                        <ul className="url-list">
                            {source.urls.map((u) => (
                                <li key={u}>
                                    <a href={u} target="_blank" rel="noreferrer">
                                        {u}
                                    </a>
                                    <ExternalLink size={14} />
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </div>
    )
}

function StartCrawl({ sourceId, settings, disabled, onStarted }) {
    const [opts, setOpts] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)

    const form = opts ?? settings?.settings
    if (!form) return null
    const limits = settings.limits
    const set = (key, value) => setOpts({ ...form, [key]: value })

    async function start() {
        setError('')
        setBusy(true)
        try {
            const { crawl } = await api(`/api/sources/${sourceId}/crawls`, { method: 'POST', body: form })
            onStarted(crawl)
        } catch (err) {
            setError(err.message)
        } finally {
            setBusy(false)
        }
    }

    const number = (key, label, hint) => (
        <label className="field">
            <span>{label}</span>
            <input
                className="input"
                type="number"
                min={limits[key]?.min}
                max={limits[key]?.max}
                value={form[key]}
                onChange={(e) => set(key, e.target.value === '' ? '' : Number(e.target.value))}
            />
            <small>
                {hint}
                {rangeHint(limits[key])}
            </small>
        </label>
    )

    return (
        <div className="card">
            <div className="card-header">
                <div>
                    <h2>Start a crawl</h2>
                    <p>Defaults come from Settings. Changes here only apply to this crawl.</p>
                </div>
            </div>
            <div className="card-body stack">
                {error && <div className="alert">{error}</div>}
                <label className="switch">
                    <input type="checkbox" checked={form.recursive} onChange={(e) => set('recursive', e.target.checked)} />
                    Follow links (recursive)
                </label>
                <div className="grid-3">
                    {number('maxDepth', 'Max depth', 'Link hops from the seeds. 0 = seeds only')}
                    {number('maxPages', 'Max pages', 'Stops after this many pages are fetched. Failed ones don’t count, but the crawl also stops after this many failures')}
                    {number('concurrency', 'Concurrency', 'Workers fetching pages in parallel')}
                    {number('delayMs', 'Delay per host (ms)', 'Minimum pause between requests to the same host, to avoid overloading it')}
                </div>
            </div>
            <div className="card-footer">
                {opts && (
                    <button className="btn" onClick={() => setOpts(null)}>
                        Reset to defaults
                    </button>
                )}
                <button className="btn btn-primary" onClick={start} disabled={busy || disabled}>
                    <Play size={16} /> Start crawl
                </button>
            </div>
        </div>
    )
}

function CrawlProgress({ crawl }) {
    const [cancelling, setCancelling] = useState(false)
    const idx = crawl.indexing || { pending: 0, indexing: 0, indexed: 0, failed: 0 }
    const idxTotal = idx.pending + idx.indexing + idx.indexed + idx.failed

    let caption = ''
    if (crawl.status === 'crawling' || crawl.status === 'queued') {
        caption = `${crawl.processed} of up to ${crawl.max_pages} pages fetched`
    } else if (crawl.status === 'pulling') {
        caption = 'Copying pages from the crawler…'
    } else if (crawl.status === 'failed') {
        caption = crawl.error || 'Crawl failed'
    } else if (idxTotal) {
        caption = `${idx.indexed} of ${idxTotal} pages indexed${idx.failed ? `, ${idx.failed} failed` : ''}`
    }

    async function cancel() {
        setCancelling(true)
        try {
            await api(`/api/crawls/${crawl.id}/cancel`, { method: 'POST' })
        } catch {
            setCancelling(false)
        }
    }

    return (
        <div className="card">
            <div className="card-header">
                <div className="row">
                    <h2>Crawl #{crawl.id}</h2>
                    <StatusBadge status={crawl.status} />
                </div>
                {crawl.status === 'crawling' && (
                    <button className="btn btn-sm" onClick={cancel} disabled={cancelling}>
                        <Square size={14} /> {cancelling ? 'Stopping…' : 'Stop crawl'}
                    </button>
                )}
            </div>
            <div className="card-body stack">
                {caption && <span className="hint">{caption}</span>}

                <div className="stats">
                    <Stat label="Discovered" value={crawl.discovered} />
                    <Stat label="Fetched" value={crawl.processed} />
                    <Stat label="Failed" value={crawl.failed} />
                    <Stat label="Queued" value={crawl.queued} />
                    <Stat label="Depth" value={crawl.current_depth ?? '—'} />
                </div>

                {crawl.status === 'crawling' && crawl.current_url && (
                    <div className="current-url" title={crawl.current_url}>
                        <LoaderCircle size={15} className="spin" style={{ flexShrink: 0 }} />
                        {crawl.current_url}
                    </div>
                )}
            </div>
        </div>
    )
}

function Stat({ label, value }) {
    return (
        <div className="stat">
            <div className="stat-label">{label}</div>
            <div className="stat-value">{value}</div>
        </div>
    )
}

function DeleteSource({ id, name, onDeleted }) {
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    async function confirm() {
        setBusy(true)
        setError('')
        try {
            await api(`/api/sources/${id}`, { method: 'DELETE' })
            onDeleted()
        } catch (err) {
            setError(err.message)
            setBusy(false)
        }
    }

    return (
        <>
            <button className="btn" onClick={() => setOpen(true)}>
                <Trash2 size={18} /> Delete
            </button>
            <Modal
                open={open}
                onClose={() => !busy && setOpen(false)}
                onSubmit={confirm}
                title="Delete this source?"
                description={`"${name}", its crawl history and all its indexed pages will be permanently deleted. Chats keep their messages.`}
                footer={
                    <>
                        <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>
                            Cancel
                        </button>
                        <button className="btn btn-danger" disabled={busy}>
                            Delete source
                        </button>
                    </>
                }
            >
                {error && <div className="alert">{error}</div>}
            </Modal>
        </>
    )
}
