import config from '../config/index.js'
import { HttpError } from '../middleware/errors.js'

// round-robin position per provider, so load spreads across its keys even when none is rate limited
const nextKey = {}

// The chain entries that can actually run: a known provider with at least one key.
export const chain = config.llmChain.filter((entry) => {
    const provider = config.llmProviders[entry.provider]
    if (!provider) console.warn(`LLM_CHAIN: unknown provider "${entry.provider}" (known: ${Object.keys(config.llmProviders)})`)
    else if (provider.keys.length === 0) console.warn(`LLM_CHAIN: ${entry.provider} has no API keys, skipping it`)
    return provider?.keys.length > 0 && entry.model
})

// Starts a streamed answer. messages: [{ role: 'user' | 'assistant', content }], starting with a user message.
// Falls back along the chain until one provider accepts the request, so every failure that can be retried
// happens before the first token. Returns { provider, model, tokens }: tokens() yields the text as it arrives,
// and model is updated to the one the provider reports.
export async function streamAnswer({ system, messages, signal }) {
    if (chain.length === 0) throw new HttpError(503, 'no LLM is configured on the server')

    for (const entry of chain) {
        const provider = config.llmProviders[entry.provider]
        const keys = provider.keys
        const start = nextKey[entry.provider] ?? 0

        for (let i = 0; i < keys.length; i++) {
            const index = (start + i) % keys.length
            let res
            try {
                res = await fetch(`${provider.baseUrl}/chat/completions`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${keys[index]}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: entry.model,
                        messages: [{ role: 'system', content: system }, ...messages],
                        temperature: 0.2,
                        // reasoning models spend part of this on thinking before they answer
                        max_tokens: 2048,
                        stream: true,
                    }),
                    signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
                })
            } catch (err) {
                if (signal.aborted) throw err
                console.error(`${provider.name} unreachable: ${err.message}`)
                break // the provider is down, not the key: go to the next entry
            }

            // rate limited, or a key that was revoked: try this provider's next key
            if (res.status === 429 || res.status === 401 || res.status === 403) {
                if (res.status !== 429) console.error(`${provider.name} key #${index + 1} was rejected (${res.status})`)
                await res.body?.cancel()
                continue
            }
            // anything else (a removed model, a 5xx) won't get better with another key
            if (!res.ok) {
                console.error(`${provider.name} ${entry.model}: ${res.status} ${(await res.text()).slice(0, 300)}`)
                break
            }

            nextKey[entry.provider] = (index + 1) % keys.length
            const answer = { provider: provider.name, model: entry.model, tokens: () => readTokens(res.body, answer) }
            return answer
        }
    }
    throw new HttpError(503, 'All models are busy right now. Try again in a minute.')
}

// The OpenAI streaming format: server-sent events, one JSON chunk per "data:" line, ending with [DONE].
// Only delta.content is the answer; reasoning models send their thinking in other fields, which are skipped.
async function* readTokens(body, answer) {
    let buffer = ''
    for await (const piece of body.pipeThrough(new TextDecoderStream())) {
        buffer += piece
        const lines = buffer.split('\n')
        buffer = lines.pop()
        for (const line of lines) {
            if (!line.startsWith('data:')) continue
            const data = line.slice(5).trim()
            if (data === '[DONE]') return
            const chunk = JSON.parse(data)
            if (chunk.model) answer.model = chunk.model
            const text = chunk.choices?.[0]?.delta?.content
            if (text) yield text
        }
    }
}
