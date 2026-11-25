import config from './config/index.js'
import app from './app.js'
import { startBackgroundJobs } from './services/ingest.js'
import { chain } from './services/llm.js'

const requiredEnv = ['DATABASE_URL', 'JWT_SECRET', 'GEMINI_API_KEY', 'CRAWLER_API_TOKEN', 'CRAWLER_URL', 'CORS_ORIGIN']
for (const key of requiredEnv) {
    if (!process.env[key]?.trim()) {
        console.error(`missing required env var ${key}`)
        process.exit(1)
    }
}

if (process.env.NODE_ENV === 'production' && process.env.JWT_SECRET === 'change-me') {
    console.error('JWT_SECRET must not use the development placeholder')
    process.exit(1)
}

if (chain.length === 0) console.warn('no usable LLM in LLM_CHAIN (check GROQ_API_KEYS / COHERE_API_KEYS): chat will fail')

const server = app.listen(config.port, () => console.log(`server listening on :${config.port}`))
await startBackgroundJobs()

// Heroku sends SIGTERM on every deploy and daily restart, then SIGKILL 30s later: stop taking new requests
// and let answers that are still streaming finish. Documents caught mid-index are requeued on the next start.
process.on('SIGTERM', () => {
    console.log('SIGTERM: shutting down')
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 25_000).unref()
})
