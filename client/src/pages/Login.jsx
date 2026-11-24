import { useEffect, useState } from 'react'
import { api } from '../api.js'
import CrawlArt from '../components/CrawlArt.jsx'

export default function Login({ onLogin, initialMode = 'login' }) {
    const [mode, setMode] = useState(initialMode)
    const [username, setUsername] = useState('')
    const [password, setPassword] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [demoAvailable, setDemoAvailable] = useState(false)

    useEffect(() => {
        api('/api/auth/demo')
            .then((data) => setDemoAvailable(data.available))
            .catch(() => {})
    }, [])

    async function tryDemo() {
        setError('')
        setBusy(true)
        try {
            onLogin(await api('/api/auth/demo', { method: 'POST' }))
        } catch (err) {
            setError(err.message)
            setBusy(false)
        }
    }

    async function submit(e) {
        e.preventDefault()
        setError('')
        setBusy(true)
        try {
            onLogin(await api(`/api/auth/${mode}`, { method: 'POST', body: { username, password } }))
        } catch (err) {
            setError(err.message)
        } finally {
            setBusy(false)
        }
    }

    const register = mode === 'register'

    return (
        <div className="auth">
            <section className="auth-art">
                <div className="auth-intro">
                    <h1 className="auth-title">
                        Crawl pages
                        <br />
                        Ask questions
                    </h1>
                    <p>CrawlQ follows links, indexes what it finds, and answers your questions from those pages, with citations.</p>
                </div>
                <div className="auth-figure">
                    <CrawlArt />
                </div>
            </section>

            <section className="auth-panel">
                <form className="auth-form" onSubmit={submit} key={mode}>
                    <h2>{register ? 'Create your account' : 'Welcome back'}</h2>
                    <p>{register ? 'Pick a username and a password.' : 'Sign in to your sources and chats.'}</p>

                    <div className="stack">
                        {error && <div className="alert">{error}</div>}
                        <label className="field">
                            <span>username</span>
                            <input
                                className="input"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                autoComplete="username"
                                autoCapitalize="none"
                                spellCheck={false}
                                minLength={3}
                                maxLength={32}
                                autoFocus
                                required
                            />
                            {register && <small>3–32 letters, numbers, _ . -</small>}
                        </label>
                        <label className="field">
                            <span>password</span>
                            <input
                                className="input"
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                autoComplete={register ? 'new-password' : 'current-password'}
                                minLength={8}
                                required
                            />
                            {register && <small>At least 8 characters.</small>}
                        </label>
                    </div>

                    <div className="auth-actions">
                        <button className="btn btn-primary" disabled={busy}>
                            {register ? 'Create account' : 'Sign in'}
                        </button>
                        {demoAvailable && (
                            <button type="button" className="btn btn-demo" onClick={tryDemo} disabled={busy}>
                                Try the demo
                            </button>
                        )}
                    </div>

                    <p className="auth-switch">
                        {register ? 'Already have an account?' : 'New to CrawlQ?'}
                        <button
                            type="button"
                            className="auth-link"
                            onClick={() => {
                                setMode(register ? 'login' : 'register')
                                setError('')
                            }}
                        >
                            {register ? 'Sign in' : 'Create an account'}
                        </button>
                    </p>
                </form>
            </section>
        </div>
    )
}
