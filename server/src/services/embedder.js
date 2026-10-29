// Gemini embeddings (gemini-embedding-2), a hosted API with a free tier: get a key at aistudio.google.com.
// Vectors are 768-dimensional, which must match vector(768) in migration 004.
import config from '../config/index.js'

const DIMENSIONS = 768
const BATCH_SIZE = 50
const URL = `https://generativelanguage.googleapis.com/v1beta/models/${config.embeddingModel}:batchEmbedContents`

// texts -> vectors, one batch request per BATCH_SIZE texts. On a rate limit (429) or a Google-side error,
// wait as long as Google asks (or back off) and retry. Indexing runs in the background so it can be patient;
// a search query gives up sooner so the user isn't left waiting.
async function embedTexts(texts, maxAttempts) {
    const vectors = []
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
        const batch = texts.slice(i, i + BATCH_SIZE)

        for (let attempt = 1; ; attempt++) {
            const res = await fetch(URL, {
                method: 'POST',
                headers: { 'x-goog-api-key': config.geminiApiKey, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    requests: batch.map((text) => ({
                        model: `models/${config.embeddingModel}`,
                        content: { parts: [{ text }] },
                        output_dimensionality: DIMENSIONS,
                    })),
                }),
                signal: AbortSignal.timeout(60_000),
            })

            if (res.ok) {
                const body = await res.json()
                vectors.push(...body.embeddings.map((e) => e.values))
                break
            }

            const text = await res.text()
            if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
                // Google puts the wait in the error body as RetryInfo, e.g. "retryDelay": "17s"
                const retryDelay = Number(text.match(/"retryDelay":\s*"([\d.]+)s"/)?.[1])
                const wait = (retryDelay || Math.min(2 ** attempt, 60)) * 1000
                await new Promise((resolve) => setTimeout(resolve, wait))
                continue
            }
            throw new Error(`embedding API ${res.status}: ${text.slice(0, 300)}`)
        }
    }
    return vectors
}

// chunks: [{ title, text }]. gemini-embedding-2 takes the task as part of the text, in this format.
export function embedDocuments(chunks) {
    return embedTexts(
        chunks.map((c) => `title: ${c.title || 'none'} | text: ${c.text}`),
        8,
    )
}

export async function embedQuery(query) {
    const [vector] = await embedTexts([`task: search result | query: ${query}`], 2)
    return vector
}
