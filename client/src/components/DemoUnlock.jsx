import { useEffect, useState } from 'react'
import { api } from '../api.js'
import Modal from './Modal.jsx'

// Shown when a read-only demo visitor tries to change something (or clicks the read-only badge).
// The demo password turns the session into a normal one; anyone else is pointed to creating an account.
export default function DemoUnlock({ open, username, onClose, onUnlocked, onCreateAccount }) {
    const [password, setPassword] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)

    useEffect(() => {
        if (!open) return
        setPassword('')
        setError('')
    }, [open])

    async function unlock() {
        setBusy(true)
        setError('')
        try {
            onUnlocked(await api('/api/auth/login', { method: 'POST', body: { username, password } }))
        } catch (err) {
            setError(err.message)
        } finally {
            setBusy(false)
        }
    }

    return (
        <Modal
            open={open}
            onClose={onClose}
            onSubmit={unlock}
            title="This demo is read-only"
            description="You can browse the sources, read the chats and search. Enter the demo password to make changes."
            footer={
                <>
                    <button type="button" className="btn" onClick={onCreateAccount}>
                        Create an account
                    </button>
                    <button className="btn btn-primary" disabled={busy}>
                        Unlock
                    </button>
                </>
            }
        >
            {error && <div className="alert">{error}</div>}
            <label className="field">
                <span>Demo password</span>
                <input
                    className="input"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    autoFocus
                    required
                />
            </label>
            <p className="hint">Don't know the password? Create your own account instead. It only takes a username and a password.</p>
        </Modal>
    )
}
