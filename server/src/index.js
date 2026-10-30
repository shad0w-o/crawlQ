import config from './config/index.js'
import app from './app.js'
import { startBackgroundJobs } from './services/ingest.js'
import { chain } from './services/llm.js'

for (const key of ['DATABASE_URL', 'JWT_SECRET', 'GEMINI_API_KEY']) {
    if (!process.env[key]) {
        console.error(`missing required env var ${key}`)
        process.exit(1)
    }
}

if (chain.length === 0) console.warn('no usable LLM in LLM_CHAIN (check GROQ_API_KEYS / COHERE_API_KEYS): chat will fail')

app.listen(config.port, () => console.log(`server listening on :${config.port}`))
await startBackgroundJobs()
