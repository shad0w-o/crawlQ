import { ArrowUpRight, Globe, Lock, LogOut, MessageSquare, Search as SearchIcon, Settings as SettingsIcon, Workflow } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'
import DemoUnlock from './components/DemoUnlock.jsx'
import Chat from './pages/Chat.jsx'
import HowItWorks from './pages/HowItWorks.jsx'
import Login from './pages/Login.jsx'
import Search from './pages/Search.jsx'
import Settings from './pages/Settings.jsx'
import Sources from './pages/Sources.jsx'

const TABS = [
    { id: 'sources', label: 'Sources', icon: Globe },
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'search', label: 'Search', icon: SearchIcon },
    { id: 'settings', label: 'Settings', icon: SettingsIcon },
    { id: 'how', label: 'How it works', icon: Workflow },
]

function readTab() {
    const tab = location.hash.slice(1)
    return TABS.some((t) => t.id === tab) ? tab : 'sources'
}

export default function App() {
    const [user, setUser] = useState(null)
    const [checking, setChecking] = useState(Boolean(localStorage.getItem('token')))
    const [tab, setTab] = useState(readTab)
    const [sources, setSources] = useState([])
    const [settings, setSettings] = useState(null)
    const [unlockOpen, setUnlockOpen] = useState(false)
    const [loginMode, setLoginMode] = useState('login')

    useEffect(() => {
        if (!localStorage.getItem('token')) return
        api('/api/auth/me')
            .then((data) => setUser(data.user))
            .catch(() => localStorage.removeItem('token'))
            .finally(() => setChecking(false))
    }, [])

    useEffect(() => {
        const onLogout = () => setUser(null)
        const onHash = () => setTab(readTab())
        const onReadOnly = () => setUnlockOpen(true)
        window.addEventListener('logout', onLogout)
        window.addEventListener('hashchange', onHash)
        window.addEventListener('readonly', onReadOnly)
        return () => {
            window.removeEventListener('logout', onLogout)
            window.removeEventListener('hashchange', onHash)
            window.removeEventListener('readonly', onReadOnly)
        }
    }, [])

    const reloadSources = useCallback(() => {
        return api('/api/sources').then((data) => setSources(data.sources))
    }, [])

    // while a crawl runs anywhere, keep the counts in the top bar fresh
    const anyCrawling = sources.some((s) => s.crawling)
    useEffect(() => {
        if (!anyCrawling || tab === 'sources') return
        const timer = setInterval(() => reloadSources().catch(() => { }), 5000)
        return () => clearInterval(timer)
    }, [anyCrawling, reloadSources, tab])

    useEffect(() => {
        if (!user) return
        reloadSources().catch(() => { })
        api('/api/settings')
            .then(setSettings)
            .catch(() => { })
    }, [user, reloadSources])

    function logout() {
        localStorage.removeItem('token')
        setUser(null)
        setSources([])
        setSettings(null)
        setUnlockOpen(false)
    }

    if (checking) return null
    if (!user) {
        return (
            <Login
                key={loginMode}
                initialMode={loginMode}
                onLogin={(data) => {
                    localStorage.setItem('token', data.token)
                    setUser(data.user)
                    setLoginMode('login')
                }}
            />
        )
    }

    const indexed = sources.reduce((n, s) => n + s.indexed_count, 0)
    const crawling = sources.filter((s) => s.crawling)

    return (
        <div className="layout">
            <aside className="sidebar">
                <div className="account">
                    <div className="avatar">{user.username[0]}</div>
                    <div className="account-email" title={user.username}>
                        {user.username}
                    </div>
                    <button className="icon-btn" onClick={logout} title="Log out">
                        <LogOut size={17} />
                    </button>
                </div>
                <nav className="nav">
                    {TABS.map(({ id, label, icon: Icon }) => (
                        <button
                            key={id}
                            className={`nav-item ${tab === id ? 'active' : ''}`}
                            onClick={() => (location.hash = id)}
                            title={label}
                        >
                            <Icon size={20} strokeWidth={1.75} />
                            <span>{label}</span>
                        </button>
                    ))}
                </nav>
            </aside>

            <main className="main">
                <header className="topbar">
                    <span className="topbar-stat">
                        <strong>{sources.length}</strong> source{sources.length === 1 ? '' : 's'}
                    </span>
                    <span className="topbar-stat">
                        <strong>{indexed}</strong> page{indexed === 1 ? '' : 's'} indexed
                    </span>
                    {crawling.length > 0 && (
                        <span className="badge info">
                            {crawling.length === 1 ? `crawling ${crawling[0].name}` : `${crawling.length} crawls running`}
                        </span>
                    )}
                    {user.readOnly && (
                        <button className="badge readonly-badge" onClick={() => setUnlockOpen(true)} title="Unlock the demo">
                            <Lock size={13} /> Read-only demo
                        </button>
                    )}
                    <a className="topbar-link" href="https://ankababu.me" target="_blank" rel="noopener">
                        shad0w_o <ArrowUpRight size={14} />
                    </a>
                </header>
                {/* All tabs stay mounted, stacked, and cross-fade on switch: nothing remounts or replays its
                    entrance animation, and a chat or a running crawl survives switching tabs. */}
                <div className="panes">
                    <div className={`content ${tab === 'sources' ? 'active' : ''}`} inert={tab !== 'sources'}>
                        <Sources sources={sources} reloadSources={reloadSources} settings={settings} active={tab === 'sources'} />
                    </div>
                    <div className={`content ${tab === 'chat' ? 'active' : ''}`} inert={tab !== 'chat'}>
                        <Chat sources={sources} />
                    </div>
                    <div className={`content ${tab === 'search' ? 'active' : ''}`} inert={tab !== 'search'}>
                        <Search sources={sources} settings={settings} />
                    </div>
                    <div className={`content ${tab === 'settings' ? 'active' : ''}`} inert={tab !== 'settings'}>
                        <Settings user={user} settings={settings} setSettings={setSettings} onAccountDeleted={logout} />
                    </div>
                    <div className={`content ${tab === 'how' ? 'active' : ''}`} inert={tab !== 'how'}>
                        <HowItWorks />
                    </div>
                </div>
            </main>

            <DemoUnlock
                open={unlockOpen}
                username={user.username}
                onClose={() => setUnlockOpen(false)}
                onUnlocked={(data) => {
                    localStorage.setItem('token', data.token)
                    setUser(data.user)
                    setUnlockOpen(false)
                }}
                onCreateAccount={() => {
                    setLoginMode('register')
                    logout()
                }}
            />
        </div>
    )
}
