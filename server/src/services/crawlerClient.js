// HTTP client for the internal Go crawler.
import config from '../config/index.js'

// Errors carry the crawler's response text: log them, don't show them to users.
async function call(path, { timeoutMs = 15_000, ...options } = {}) {
    const res = await fetch(config.crawlerUrl + path, {
        ...options,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.crawlerToken}` },
        signal: AbortSignal.timeout(timeoutMs),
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
export const getLimits = () => call('/api/limits', { timeoutMs: 3000 })
// Cancels the jobs if they still run and deletes the pages and failures they stored.
export async function deleteJobs(jobIds) {
    if (jobIds.length) await call('/api/jobs/delete', { method: 'POST', body: JSON.stringify({ ids: jobIds }) })
}
