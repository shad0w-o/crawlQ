import { ExternalLink, LoaderCircle, Search as SearchIcon } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api.js'
import SourcePicker from '../components/SourcePicker.jsx'

export default function Search({ sources, settings }) {
    const [query, setQuery] = useState('')
    const [sourceIds, setSourceIds] = useState([])
    const [k, setK] = useState(null) 
    const [results, setResults] = useState(null)
    const [open, setOpen] = useState(new Set()) 
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)

    const kValue = k ?? settings?.settings.searchK ?? 10
    const ids = sourceIds.filter((id) => sources.some((s) => s.id === id))

    async function run(e) {
        e.preventDefault()
        setError('')
        setBusy(true)
        try {
            const data = await api('/api/search', { method: 'POST', body: { query, sourceIds: ids, k: kValue } })
            setResults(data.results)
            setOpen(new Set())
        } catch (err) {
            setError(err.message)
        } finally {
            setBusy(false)
        }
    }

    const toggle = (i) => {
        const next = new Set(open)
        next.has(i) ? next.delete(i) : next.add(i)
        setOpen(next)
    }

    return (
        <div className="page">
            <div className="page-header">
                <div>
                    <h1>Search</h1>
                    <p>Find the passages closest in meaning to your query, these are the retrieval results.</p>
                </div>
            </div>

            <div className="stack">
                <form className="card" onSubmit={run}>
                    <div className="card-body stack">
                        <input
                            className="input input-lg"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="How does useEffect cleanup work?"
                            required
                        />
                        <div className="row" style={{ flexWrap: 'wrap', gap: 16 }}>
                            <div className="row">
                                <span className="hint">Sources</span>
                                <SourcePicker sources={sources} value={sourceIds} onChange={setSourceIds} />
                            </div>
                            <span className="spacer" />
                            <label className="row">
                                <span className="hint">Top k</span>
                                <input
                                    className="input"
                                    style={{ width: 72 }}
                                    type="number"
                                    min={settings?.limits.searchK.min ?? 1}
                                    max={settings?.limits.searchK.max ?? 50}
                                    value={kValue}
                                    onChange={(e) => setK(e.target.value === '' ? '' : Number(e.target.value))}
                                />
                            </label>
                            <button className="btn btn-primary" disabled={busy || !query.trim() || ids.length === 0}>
                                {busy ? <LoaderCircle size={17} className="spin" /> : <SearchIcon size={17} />} Search
                            </button>
                        </div>
                    </div>
                </form>

                {error && <div className="alert">{error}</div>}

                {results && (
                    <div className="card">
                        <div className="card-header">
                            <h2>
                                {results.length} result{results.length === 1 ? '' : 's'}
                            </h2>
                            <span className="hint">Score combines meaning and keyword match (1 = top for both)</span>
                        </div>
                        {results.length === 0 ? (
                            <div className="empty">Nothing indexed in these sources yet.</div>
                        ) : (
                            results.map((r, i) => (
                                <div key={i} className="result">
                                    <div className="result-head">
                                        <span className="rank">#{i + 1}</span>
                                        <a href={r.url} target="_blank" rel="noreferrer" className="cell-title">
                                            {r.title || r.url}
                                        </a>
                                        <ExternalLink size={14} color="var(--muted)" />
                                        <span className="badge">{r.sourceName}</span>
                                        <span className="score">
                                            <span className="score-bar">
                                                <div style={{ width: `${Math.max(0, r.score) * 100}%` }} />
                                            </span>
                                            {r.score.toFixed(3)}
                                        </span>
                                    </div>
                                    <div className="result-url">{r.url}</div>
                                    <div
                                        className={`result-text ${open.has(i) ? 'open' : ''}`}
                                        onClick={() => toggle(i)}
                                        title={open.has(i) ? 'Click to collapse' : 'Click to expand'}
                                    >
                                        {r.text}
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                )}
            </div>
        </div>
    )
}
