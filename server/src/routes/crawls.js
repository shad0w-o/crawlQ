import { Router } from 'express'
import { pool } from '../db/pool.js'
import { HttpError } from '../middleware/errors.js'
import * as crawler from '../services/crawlerClient.js'
import { getUserSettings, normalizeSettings } from './settings.js'
import { getOwnedSource } from './sources.js'

const router = Router()

const ACTIVE = ['queued', 'crawling', 'pulling', 'indexing']

async function getOwnedCrawl(id, userId) {
    const crawlId = Number(id)
    if (!Number.isInteger(crawlId)) throw new HttpError(404, 'crawl not found')
    const { rows } = await pool.query(
        `SELECT c.* FROM crawls c JOIN sources s ON s.id = c.source_id WHERE c.id = $1 AND s.user_id = $2`,
        [crawlId, userId],
    )
    if (rows.length === 0) throw new HttpError(404, 'crawl not found')
    return rows[0]
}

// Starts a crawl and returns immediately; the background loop in services/ingest.js follows it from here.
// Body: any of recursive, maxDepth, maxPages, concurrency, delayMs. Missing ones come from the user's settings.
router.post('/sources/:id/crawls', async (req, res) => {
    const source = await getOwnedSource(req.params.id, req.user.id)
    const { rows: urls } = await pool.query('SELECT url FROM source_urls WHERE source_id = $1', [source.id])
    if (urls.length === 0) throw new HttpError(400, 'source has no URLs to crawl')

    const opts = normalizeSettings(req.body, await getUserSettings(req.user.id))

    // only one active crawl per source at a time
    const { rows } = await pool.query(
        `INSERT INTO crawls (source_id, recursive, max_depth, max_pages, concurrency, delay_ms)
         SELECT $1, $2, $3, $4, $5, $6
         WHERE NOT EXISTS (SELECT 1 FROM crawls WHERE source_id = $1 AND status = ANY($7))
         RETURNING *`,
        [
            source.id,
            opts.recursive,
            opts.maxDepth,
            opts.maxPages,
            opts.concurrency,
            opts.delayMs,
            ACTIVE,
        ],
    )
    if (rows.length === 0) throw new HttpError(409, 'a crawl is already running for this source')
    const crawl = rows[0]

    try {
        const job = await crawler.startCrawl({
            seeds: urls.map((u) => u.url),
            recursive: opts.recursive,
            maxDepth: opts.maxDepth,
            maxPages: opts.maxPages,
            concurrency: opts.concurrency,
            delayMs: opts.delayMs,
        })
        const { rows: updated } = await pool.query(
            `UPDATE crawls SET crawler_job_id = $2, status = 'crawling', updated_at = now() WHERE id = $1 RETURNING *`,
            [crawl.id, job.id],
        )
        res.status(202).json({ crawl: updated[0] })
    } catch (err) {
        await pool.query(
            `UPDATE crawls SET status = 'failed', error = $2, completed_at = now(), updated_at = now() WHERE id = $1`,
            [crawl.id, err.message],
        )
        throw new HttpError(502, `could not start crawl: ${err.message}`)
    }
})

// URLs the crawl couldn't fetch or parse. Read from the crawler on demand; it keeps them per job.
router.get('/crawls/:id/failures', async (req, res) => {
    const crawl = await getOwnedCrawl(req.params.id, req.user.id)
    if (!crawl.crawler_job_id) return res.json({ failures: [] })
    try {
        res.json(await crawler.getFailures(crawl.crawler_job_id))
    } catch (err) {
        throw new HttpError(502, `could not load failures from the crawler: ${err.message}`)
    }
})

// Stops the crawler early. Pages fetched so far are still pulled and indexed.
router.post('/crawls/:id/cancel', async (req, res) => {
    const crawl = await getOwnedCrawl(req.params.id, req.user.id)
    if (crawl.status !== 'crawling') throw new HttpError(409, `crawl is ${crawl.status}, not crawling`)
    await crawler.cancelCrawl(crawl.crawler_job_id)
    res.json({ ok: true })
})

export default router
