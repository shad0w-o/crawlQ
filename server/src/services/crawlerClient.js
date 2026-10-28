// HTTP client for the internal Go crawler.
import config from '../config/index.js'

async function call(path, options = {}) {
    const res = await fetch(config.crawlerUrl + path, {
        ...options,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.crawlerToken}` },
        signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
        const err = new Error(`crawler ${res.status}: ${(await res.text()).trim()}`)
        err.crawlerStatus = res.status
        throw err
    }
    return res.json()
}

export const startCrawl = (opts) => call('/api/crawls', { method: 'POST', body: JSON.stringify(opts) })
export const getCrawl = (jobId) => call(`/api/crawls/${jobId}`)
export const cancelCrawl = (jobId) => call(`/api/crawls/${jobId}/cancel`, { method: 'POST' })
export const getDocuments = (jobId, after, limit) =>
    call(`/api/crawls/${jobId}/documents?after=${after}&limit=${limit}`)
export const getFailures = (jobId) => call(`/api/crawls/${jobId}/failures`)
export const getLimits = () => call('/api/limits')
