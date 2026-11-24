import { useEffect, useState } from 'react'
import { api, rangeHint } from '../api.js'
import Modal from '../components/Modal.jsx'

export default function Settings({ user, settings, setSettings, onAccountDeleted }) {
    return (
        <div className="page">
            <div className="page-header">
                <div>
                    <h1>Settings</h1>
                </div>
            </div>
            <div className="stack">
                {settings && <CrawlDefaults settings={settings} setSettings={setSettings} />}
                <Account user={user} onAccountDeleted={onAccountDeleted} />
            </div>
        </div>
    )
}

function CrawlDefaults({ settings, setSettings }) {
    const [form, setForm] = useState(settings.settings)
    const [status, setStatus] = useState(null) // { ok, text }
    const { limits } = settings

    useEffect(() => setForm(settings.settings), [settings])

    const set = (key, value) => {
        setForm({ ...form, [key]: value })
        setStatus(null)
    }

    async function save() {
        try {
            setSettings(await api('/api/settings', { method: 'PUT', body: form }))
            setStatus({ ok: true, text: 'Saved' })
        } catch (err) {
            setStatus({ ok: false, text: err.message })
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
            <div className="setting">
                <div>
                    <h3>Crawler</h3>
                    <p>Defaults for new crawls. You can still change them per crawl. Maximums are set by the server.</p>
                </div>
                <div className="stack">
                    <label className="switch">
                        <input type="checkbox" checked={form.recursive} onChange={(e) => set('recursive', e.target.checked)} />
                        Follow links from seed pages (recursive)
                    </label>
                    <div className="grid-2">
                        {number('maxDepth', 'Max depth', 'Link hops from the seeds. 0 = seeds only')}
                        {number('maxPages', 'Max pages', 'Stops after this many pages are fetched; failed ones don’t count')}
                        {number('concurrency', 'Concurrency', 'Workers fetching pages in parallel')}
                        {number('delayMs', 'Delay per host (ms)', 'Minimum pause between requests to the same host, to avoid overloading it')}
                    </div>
                </div>
            </div>
            <div className="setting">
                <div>
                    <h3>Retrieval</h3>
                    <p>Pages are split into short snippets. These set how many snippets Search shows, and how many Chat reads before answering.</p>
                </div>
                <div className="grid-2">
                    {number('searchK', 'Search results', 'Snippets shown per search')}
                    {number('chatTopK', 'Chat context', 'Snippets the AI reads per question')}
                </div>
            </div>
            <div className="card-footer">
                {status && <span className={`hint ${status.ok ? '' : 'msg-error'}`}>{status.text}</span>}
                <button className="btn btn-primary" onClick={save}>
                    Save
                </button>
            </div>
        </div>
    )
}

function Account({ user, onAccountDeleted }) {
    const [current, setCurrent] = useState('')
    const [next, setNext] = useState('')
    const [confirm, setConfirm] = useState('')
    const [pwStatus, setPwStatus] = useState(null)
    const [deleting, setDeleting] = useState(false)
    const [deletePassword, setDeletePassword] = useState('')
    const [deleteError, setDeleteError] = useState('')

    async function changePassword(e) {
        e.preventDefault()
        if (next !== confirm) return setPwStatus({ ok: false, text: "New passwords don't match" })
        try {
            // other sessions are signed out; this one continues with the new token
            const { token } = await api('/api/auth/password', { method: 'PUT', body: { currentPassword: current, newPassword: next } })
            localStorage.setItem('token', token)
            setPwStatus({ ok: true, text: 'Password changed' })
            setCurrent('')
            setNext('')
            setConfirm('')
        } catch (err) {
            setPwStatus({ ok: false, text: err.message })
        }
    }

    async function deleteAccount() {
        try {
            await api('/api/auth/account', { method: 'DELETE', body: { password: deletePassword } })
            onAccountDeleted()
        } catch (err) {
            setDeleteError(err.message)
        }
    }

    return (
        <>
            <form className="card" onSubmit={changePassword}>
                <div className="setting">
                    <div>
                        <h3>Account</h3>
                        <p>
                            Signed in as <strong>{user.username}</strong>
                        </p>
                    </div>
                    <div className="stack">
                        <label className="field">
                            <span>Current password</span>
                            <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
                        </label>
                        <div className="grid-2">
                            <label className="field">
                                <span>New password</span>
                                <input
                                    className="input"
                                    type="password"
                                    minLength={8}
                                    value={next}
                                    onChange={(e) => setNext(e.target.value)}
                                    required
                                />
                            </label>
                            <label className="field">
                                <span>Confirm new password</span>
                                <input
                                    className="input"
                                    type="password"
                                    value={confirm}
                                    onChange={(e) => setConfirm(e.target.value)}
                                    required
                                />
                            </label>
                        </div>
                    </div>
                </div>
                <div className="card-footer">
                    {pwStatus && <span className={`hint ${pwStatus.ok ? '' : 'msg-error'}`}>{pwStatus.text}</span>}
                    <button className="btn btn-primary">Change password</button>
                </div>
            </form>

            <div className="card danger">
                <div className="card-header">
                    <div>
                        <h2>Delete account</h2>
                        <p>Permanently deletes your account, sources, crawls, chats and indexed pages. This can't be undone.</p>
                    </div>
                    <button
                        className="btn btn-danger"
                        onClick={() => {
                            setDeletePassword('')
                            setDeleteError('')
                            setDeleting(true)
                        }}
                    >
                        Delete account
                    </button>
                </div>
            </div>

            <Modal
                open={deleting}
                onClose={() => setDeleting(false)}
                onSubmit={deleteAccount}
                title="Delete your account?"
                description="Everything you've crawled and every chat will be permanently deleted. Enter your password to confirm."
                footer={
                    <>
                        <button type="button" className="btn" onClick={() => setDeleting(false)}>
                            Cancel
                        </button>
                        <button className="btn btn-danger">Delete my account</button>
                    </>
                }
            >
                {deleteError && <div className="alert">{deleteError}</div>}
                <label className="field">
                    <span>Password</span>
                    <input
                        className="input"
                        type="password"
                        value={deletePassword}
                        onChange={(e) => setDeletePassword(e.target.value)}
                        autoFocus
                        required
                    />
                </label>
            </Modal>
        </>
    )
}
