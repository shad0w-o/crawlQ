import { PanelLeft, Plus, Send, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, apiStream, timeAgo } from '../api.js'
import SourcePicker from '../components/SourcePicker.jsx'

const MARKDOWN_COMPONENTS = {
    table: ({ node, ...props }) => (
        <div className="md-table">
            <table {...props} />
        </div>
    ),
}

export default function Chat({ sources }) {
    const [chats, setChats] = useState([])
    const [chatId, setChatId] = useState(null) 
    const [messages, setMessages] = useState([]) 
    const [sourceIds, setSourceIds] = useState([])
    const [input, setInput] = useState('')
    const [busy, setBusy] = useState(false)
    const [removingId, setRemovingId] = useState(null) 
    const [listOpen, setListOpen] = useState(() => window.innerWidth > 860)
    const scrollRef = useRef(null)
    const inputRef = useRef(null)

    const loadChats = useCallback(() => {
        return api('/api/chats')
            .then((data) => setChats(data.chats))
            .catch(() => {})
    }, [])

    useEffect(() => {
        loadChats()
    }, [loadChats])

    useEffect(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
    }, [messages, busy])

    useEffect(() => {
        const el = inputRef.current
        if (!el) return
        el.style.height = 'auto'
        el.style.height = `${el.scrollHeight}px`
    }, [input])

    function newChat() {
        setChatId(null)
        setMessages([])
        setSourceIds([])
    }

    async function openChat(id) {
        try {
            const { chat } = await api(`/api/chats/${id}`)
            setChatId(chat.id)
            setMessages(chat.messages)
            setSourceIds(chat.sourceIds)
            if (window.innerWidth <= 860) setListOpen(false)
        } catch {
            loadChats() 
        }
    }

    async function removeChat(id) {
        setRemovingId(id)
        try {
            await Promise.all([api(`/api/chats/${id}`, { method: 'DELETE' }), new Promise((r) => setTimeout(r, 380))])
            if (id === chatId) newChat()
            await loadChats()
        } catch {
        
        }
        setRemovingId(null)
    }

    async function send() {
        const message = input.trim()
        if (!message || busy) return
        setMessages((m) => [...m, { role: 'user', content: message }, { role: 'assistant', content: '', streaming: true }])
        const updateAnswer = (change) => setMessages((m) => [...m.slice(0, -1), change(m[m.length - 1])])
        setInput('')
        setBusy(true)
        try {
            const body = { chatId, message, sourceIds: sourceIds.filter((id) => sources.some((s) => s.id === id)) }
            await apiStream('/api/chat', body, (event, data) => {
                if (event === 'token') updateAnswer((a) => ({ ...a, content: a.content + data.text }))
                if (event === 'done') {
                    setChatId(data.chatId)
                    // the final text, with citation markers normalized
                    updateAnswer((a) => ({ ...a, content: data.answer, citations: data.citations, model: data.model, streaming: false }))
                    loadChats()
                }
                // the stream broke partway: keep what arrived, say it's incomplete (it isn't saved)
                if (event === 'error') updateAnswer((a) => ({ ...a, streaming: false, cutOff: data.error }))
            })
        } catch (err) {
            updateAnswer((a) => ({ ...a, content: err.message, error: true, streaming: false }))
        } finally {
            setBusy(false)
            inputRef.current?.focus()
        }
    }

    return (
        <div className="chat-layout">
            <aside className={`chat-list ${listOpen ? '' : 'closed'}`} inert={!listOpen}>
                <div className="chat-list-inner">
                    <div className="chat-list-head">
                        <span className="chat-list-title">Chats</span>
                        <button className="btn btn-sm" onClick={newChat} disabled={busy}>
                            <Plus size={16} /> New chat
                        </button>
                    </div>
                    <div className="chat-list-items">
                        {chats.length === 0 && <div className="hint chat-list-empty">No chats yet</div>}
                        {chats.map((c) => (
                            <div
                                key={c.id}
                                className={`chat-item ${c.id === chatId ? 'active' : ''} ${c.id === removingId ? 'removing' : ''}`}
                                onClick={() => !busy && openChat(c.id)}
                            >
                                <div className="chat-item-text">
                                    <div className="chat-item-title" title={c.title}>
                                        {c.title}
                                    </div>
                                    <div className="chat-item-sub">{timeAgo(c.updated_at)}</div>
                                </div>
                                <button
                                    className="icon-btn"
                                    title="Delete chat"
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        removeChat(c.id)
                                    }}
                                >
                                    <Trash2 size={18} />
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            </aside>

            <div className="chat">
                <div className="chat-toolbar">
                    <button className="icon-btn" onClick={() => setListOpen(!listOpen)} title="Chat history">
                        <PanelLeft size={20} />
                    </button>
                    <span className="hint">Sources</span>
                    <SourcePicker sources={sources} value={sourceIds} onChange={setSourceIds} />
                </div>

                <div className="chat-scroll" ref={scrollRef}>
                    {messages.length === 0 ? (
                        <div className="chat-empty">
                            <h2>Ask your sources</h2>
                            <p>
                                Attach sources with <strong>+</strong> above to answer from your crawled pages, with citations.
                                Without sources it's a plain chat with the model.
                            </p>
                        </div>
                    ) : (
                        <div className="chat-thread">
                            {messages.map((m, i) =>
                                m.role === 'user' ? (
                                    <div key={i} className="msg-user">
                                        {m.content}
                                    </div>
                                ) : (
                                    <div key={i} className="msg-assistant">
                                        <div className="msg-body">
                                            {m.error ? (
                                                <div className="msg-error">{m.content}</div>
                                            ) : m.streaming && !m.content ? (
                                                <div className="typing">
                                                    <span />
                                                    <span />
                                                    <span />
                                                </div>
                                            ) : (
                                                <div className="markdown">
                                                    <Markdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
                                                        {m.content}
                                                    </Markdown>
                                                </div>
                                            )}
                                            {m.cutOff && <div className="msg-error">{m.cutOff}</div>}
                                            {m.model && <div className="msg-model">{m.model}</div>}
                                            {m.citations?.length > 0 && (
                                                <div className="citations">
                                                    {m.citations.map((c) => (
                                                        <div key={c.n} className="citation">
                                                            <span className="citation-n">{c.n}</span>
                                                            <a href={c.url} target="_blank" rel="noreferrer" title={c.url}>
                                                                {c.title || c.url}
                                                            </a>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ),
                            )}
                        </div>
                    )}
                </div>

                <div className="composer-wrap">
                    <div className="composer">
                        <textarea
                            ref={inputRef}
                            rows={1}
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault()
                                    send()
                                }
                            }}
                            placeholder={sourceIds.length ? 'Ask about the attached sources…' : 'Message the model…'}
                        />
                        <div className="composer-bar">
                            <span className="hint">Enter to send, Shift+Enter for a new line</span>
                            <span className="spacer" />
                            <button className="btn btn-primary btn-sm" onClick={send} disabled={busy || !input.trim()}>
                                <Send size={18} /> Send
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    )
}
