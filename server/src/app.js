import cors from 'cors'
import express from 'express'
import config from './config/index.js'
import { blockReadOnly, requireAuth } from './middleware/auth.js'
import { errorHandler, notFound } from './middleware/errors.js'
import { rateLimit } from './middleware/rateLimit.js'
import { pool } from './db/pool.js'
import authRoutes from './routes/auth.js'
import chatRoutes from './routes/chat.js'
import crawlRoutes from './routes/crawls.js'
import searchRoutes from './routes/search.js'
import settingsRoutes from './routes/settings.js'
import sourceRoutes from './routes/sources.js'

const app = express()

app.set('trust proxy', 1)
app.disable('x-powered-by')

// The API only returns JSON and event streams: nothing may render, frame or sniff it, and browsers stick to HTTPS.
app.use((req, res, next) => {
    res.set({
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    })
    next()
})
app.use(cors({ origin: config.corsOrigin }))
app.use(express.json({ limit: '1mb' }))

app.get('/health', (_req, res) => res.json({ status: 'ok' }))

app.get('/ready', async (_req, res) => {
    try {
        await pool.query('SELECT 1')
        res.json({ status: 'ready' })
    } catch {
        res.status(503).json({ status: 'unavailable' })
    }
})

app.use('/api/auth/login', rateLimit({ name: 'login', windowMs: 15 * 60_000, limit: 10 }))
app.use('/api/auth/register', rateLimit({ name: 'register', windowMs: 60 * 60_000, limit: 5 }))
app.post('/api/auth/demo', rateLimit({ name: 'demo', windowMs: 15 * 60_000, limit: 20 }))
app.use('/api/auth', authRoutes)

// everything below needs a logged-in user
app.use('/api', requireAuth, blockReadOnly)
app.use('/api/sources', sourceRoutes)
app.use('/api/settings', settingsRoutes)
app.use('/api', crawlRoutes)
app.use('/api', searchRoutes)
app.use('/api', chatRoutes)

app.use(notFound)
app.use(errorHandler)

export default app
