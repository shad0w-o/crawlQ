const env = process.env

export default {
    port: Number(env.PORT || 4000),
    databaseUrl: env.DATABASE_URL,
    jwtSecret: env.JWT_SECRET,
    corsOrigin: env.CORS_ORIGIN || 'http://localhost:5173',

    demoUsername: (env.DEMO_USERNAME || '').trim().toLowerCase(),

    crawlerUrl: env.CRAWLER_URL || 'http://localhost:8080',
    crawlerToken: env.CRAWLER_API_TOKEN || '',

    geminiApiKey: env.GEMINI_API_KEY,
    embeddingModel: env.EMBEDDING_MODEL || 'gemini-embedding-2',

    llmProviders: {
        groq: {
            name: 'Groq',
            baseUrl: 'https://api.groq.com/openai/v1',
            keys: (env.GROQ_API_KEYS || '')
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        },
        
        cohere: {
            name: 'Cohere',
            baseUrl: 'https://api.cohere.ai/compatibility/v1',
            keys: (env.COHERE_API_KEYS || '')
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        },
    },
    
    llmChain: (env.LLM_CHAIN || 'groq:openai/gpt-oss-120b')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
            const [provider, ...model] = entry.split(':')
            return { provider: provider.trim(), model: model.join(':').trim() }
        }),

    // Documents indexed at once. The main knob for embedding rate limits and DB load.
    indexConcurrency: Number(env.INDEX_CONCURRENCY || 3),
    crawlPollMs: Number(env.CRAWL_POLL_MS || 3000),
    indexPollMs: Number(env.INDEX_POLL_MS || 2000),
}
