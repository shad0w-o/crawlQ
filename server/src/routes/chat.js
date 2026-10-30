import { Router } from 'express'
import { pool } from '../db/pool.js'
import { HttpError } from '../middleware/errors.js'
import { embedQuery } from '../services/embedder.js'
import { streamAnswer } from '../services/llm.js'
import { search } from '../services/retriever.js'
import { getUserSettings } from './settings.js'
import { getOwnedSourceIds } from './sources.js'

const router = Router()
const MAX_HISTORY = 12 // messages of earlier conversation sent to the model

const RAG_PROMPT = `You answer questions using the numbered excerpts provided with the user's latest message.
Cite the excerpts you rely on inline with their number in plain square brackets, like [1] or [2][3].
If the excerpts don't contain the answer, say that the attached sources don't cover it rather than answering from general knowledge.
Keep answers short and focused: a direct answer first, then only the detail the question needs. Use short code blocks when the excerpts include code.`

const PLAIN_PROMPT = `You are a helpful assistant. No sources are attached to this conversation, so answer from general knowledge.
Keep answers short: a direct answer in a few sentences, then a little detail only if it helps. Don't write long overviews,
tables or code unless the user asks for them.`

async function getOwnedChat(id, user) {
    const chatId = Number(id)
    if (!Number.isInteger(chatId)) throw new HttpError(404, 'chat not found')
    const { rows } = await pool.query(
        'SELECT * FROM chats WHERE id = $1 AND user_id = $2',
        [chatId, user.id],
    )
    if (rows.length === 0) throw new HttpError(404, 'chat not found')
    return rows[0]
}

router.get('/chats', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT id, title, updated_at FROM chats
         WHERE user_id = $1
         ORDER BY updated_at DESC`,
        [req.user.id],
    )
    res.json({ chats: rows })
})

router.get('/chats/:id', async (req, res) => {
    const chat = await getOwnedChat(req.params.id, req.user)
    const [messages, sources] = await Promise.all([
        pool.query('SELECT role, content, citations, model FROM messages WHERE chat_id = $1 ORDER BY id', [chat.id]),
        pool.query('SELECT source_id FROM chat_sources WHERE chat_id = $1', [chat.id]),
    ])
    res.json({ chat: { ...chat, sourceIds: sources.rows.map((r) => r.source_id), messages: messages.rows } })
})

router.delete('/chats/:id', async (req, res) => {
    const chat = await getOwnedChat(req.params.id, req.user)
    await pool.query('DELETE FROM chats WHERE id = $1', [chat.id]) // cascades to messages and chat_sources
    res.status(204).end()
})

// Body: { chatId?, message, sourceIds }. Without chatId a new chat is started.
// The conversation is stored in the database, so the client only sends the new message.
router.post('/chat', async (req, res) => {
    const message = String(req.body?.message || '').trim()
    if (!message) throw new HttpError(400, 'message is required')
    if (message.length > 4000) throw new HttpError(400, 'message is too long')
    const sourceIds = await getOwnedSourceIds(req.body?.sourceIds, req.user.id)

    let chat = null
    let history = []
    if (req.body?.chatId) {
        chat = await getOwnedChat(req.body.chatId, req.user)
        const { rows } = await pool.query(
            'SELECT role, content FROM messages WHERE chat_id = $1 ORDER BY id DESC LIMIT $2',
            [chat.id, MAX_HISTORY],
        )
        history = rows.reverse()
        while (history[0]?.role === 'assistant') history.shift()
    }

    let system = PLAIN_PROMPT
    let prompt = message
    let docs = []
    if (sourceIds.length > 0) {
        // Retrieve with the last two user turns, so follow-ups like "and what about cleanup?" keep their context.
        const query = [...history.filter((m) => m.role === 'user').slice(-1).map((m) => m.content), message].join('\n')
        const { chatTopK } = await getUserSettings(req.user.id)
        const vector = await embedQuery(query)
        const chunks = await search(sourceIds, vector, chatTopK)

        // Group chunks by document so each page gets one number, in order of best match.
        for (const chunk of chunks) {
            let doc = docs.find((d) => d.documentId === chunk.document_id)
            if (!doc) {
                doc = { n: docs.length + 1, documentId: chunk.document_id, title: chunk.title, url: chunk.url, texts: [] }
                docs.push(doc)
            }
            doc.texts.push(chunk.text)
        }
        const excerpts = docs.length
            ? docs.map((d) => `[${d.n}] ${d.title || 'Untitled'} (${d.url})\n${d.texts.join('\n...\n')}`).join('\n\n')
            : '(no indexed content found in the attached sources)'
        system = RAG_PROMPT
        prompt = `<excerpts>\n${excerpts}\n</excerpts>\n\n${message}`
    }

    // Stop asking the model if the user leaves; nothing is saved then.
    const abort = new AbortController()
    res.on('close', () => {
        if (!res.writableEnded) abort.abort()
    })
    // Errors up to here (bad input, every model busy) are normal JSON errors. From here on the answer streams as
    // server-sent events: "token" events with the text as it arrives, then "done" with the chat id and citations,
    // or "error" if the stream breaks.
    const stream = await streamAnswer({
        system,
        messages: [...history, { role: 'user', content: prompt }],
        signal: abort.signal,
    })
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no', // tell proxies like nginx not to buffer the stream
    })
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)

    let answer = ''
    try {
        for await (const text of stream.tokens()) {
            answer += text
            send('token', { text })
        }
        // Some models (gpt-oss) cite as 【1】 or [1†L3-L5]; store them as plain [1] so citations match up.
        answer = answer
            .replace(/【/g, '[')
            .replace(/】/g, ']')
            .replace(/\[(\d+)[^\]\d][^\]]*\]/g, '[$1]')
            .trim()
        if (!answer) throw new Error('the model returned an empty answer')

        // Citations come from our rows, not from the model. Only keep the ones the answer actually cites.
        const cited = new Set([...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))
        const citations = docs.filter((d) => cited.has(d.n)).map((d) => ({ n: d.n, title: d.title, url: d.url }))
        const model = `${stream.model} · ${stream.provider}`

        // Store the exchange only once the answer is complete, so a failed or abandoned one leaves no half-saved chat.
        const client = await pool.connect()
        try {
            await client.query('BEGIN')
            if (chat) {
                await client.query('UPDATE chats SET updated_at = now() WHERE id = $1', [chat.id])
            } else {
                const title = message.replace(/\s+/g, ' ').slice(0, 60)
                const { rows } = await client.query(
                    'INSERT INTO chats (user_id, title) VALUES ($1, $2) RETURNING *',
                    [req.user.id, title],
                )
                chat = rows[0]
            }
            await client.query('DELETE FROM chat_sources WHERE chat_id = $1', [chat.id])
            await client.query('INSERT INTO chat_sources (chat_id, source_id) SELECT $1, unnest($2::int[])', [
                chat.id,
                sourceIds,
            ])
            await client.query(
                `INSERT INTO messages (chat_id, role, content, citations, model)
                 VALUES ($1, 'user', $2, '[]', NULL), ($1, 'assistant', $3, $4, $5)`,
                [chat.id, message, answer, JSON.stringify(citations), model],
            )
            await client.query('COMMIT')
        } catch (err) {
            await client.query('ROLLBACK')
            throw err
        } finally {
            client.release()
        }
        send('done', { chatId: chat.id, answer, citations, model })
    } catch (err) {
        if (abort.signal.aborted) return
        console.error('chat stream:', err.message)
        send('error', { error: 'The answer was cut off. Try again.' })
    }
    res.end()
})

export default router
