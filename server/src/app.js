import cors from 'cors'
import express from 'express'
import { requireAuth } from './middleware/auth.js'
import { errorHandler, notFound } from './middleware/errors.js'
import authRoutes from './routes/auth.js'
import chatRoutes from './routes/chat.js'
import crawlRoutes from './routes/crawls.js'
import searchRoutes from './routes/search.js'
import settingsRoutes from './routes/settings.js'
import sourceRoutes from './routes/sources.js'

const app = express()

app.use(cors())
app.use(express.json({ limit: '1mb' }))

app.get('/health', (req, res) => res.json({ status: 'ok' }))
app.use('/api/auth', authRoutes)

// everything below needs a logged-in user
app.use('/api', requireAuth)
app.use('/api/sources', sourceRoutes)
app.use('/api/settings', settingsRoutes)
app.use('/api', crawlRoutes)
app.use('/api', searchRoutes)
app.use('/api', chatRoutes)

app.use(notFound)
app.use(errorHandler)

export default app
