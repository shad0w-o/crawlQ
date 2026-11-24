const BASE = import.meta.env.VITE_API_URL || ''

async function request(path, method, body) {
    const token = localStorage.getItem('token')
    const res = await fetch(BASE + path, {
        method,
        headers: {
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
            ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    // an expired or invalid session: App listens for this and shows the login screen
    // (a wrong password on the demo unlock is a 401 from login too, but not a dead session)
    if (res.status === 401 && token && path !== '/api/auth/login') {
        localStorage.removeItem('token')
        window.dispatchEvent(new Event('logout'))
    }
    if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        // a change attempted in the read-only demo: App asks for the demo password
        if (data.code === 'read_only') window.dispatchEvent(new Event('readonly'))
        throw new Error(data.error || `Request failed (${res.status})`)
    }
    return res
}

export async function api(path, { method = 'GET', body } = {}) {
    const res = await request(path, method, body)
    if (res.status === 204) return null
    return res.json().catch(() => ({}))
}

export async function apiStream(path, body, onEvent) {
    const res = await request(path, 'POST', body)
    let buffer = ''
    for await (const piece of res.body.pipeThrough(new TextDecoderStream())) {
        buffer += piece
        const events = buffer.split('\n\n')
        buffer = events.pop()
        for (const event of events) {
            const name = event.match(/^event: (.*)$/m)?.[1]
            const data = event.match(/^data: (.*)$/m)?.[1]
            if (name && data) onEvent(name, JSON.parse(data))
        }
    }
}

export function rangeHint(limit) {
    if (!limit) return ''
    return limit.max != null ? ` (${limit.min}–${limit.max})` : ` (min ${limit.min})`
}

export function timeAgo(date) {
    if (!date) return '—'
    const seconds = Math.round((Date.now() - new Date(date)) / 1000)
    if (seconds < 60) return 'just now'
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
    return new Date(date).toLocaleDateString()
}
