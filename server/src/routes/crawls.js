import crypto from 'node:crypto'
import { Router } from 'express'
import { pool } from '../db/pool.js'
import { HttpError } from '../middleware/errors.js'
import { rateLimit, userAndIP } from '../middleware/rateLimit.js'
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

router.post('/sources/:id/crawls', rateLimit({ name: 'crawl', windowMs: 60 * 60_000, limit: 10, key: userAndIP }), async (req, res) => {
    const source = await getOwnedSource(req.params.id, req.user.id)
    const { rows: urls } = await pool.query('SELECT url FROM source_urls WHERE source_id = $1', [source.id])
    if (urls.length === 0) throw new HttpError(400, 'source has no URLs to crawl')

    const opts = normalizeSettings(req.body, await getUserSettings(req.user.id))

    // The job id is chosen here and saved before the crawler is asked, so a crawl whose start timed out (or whose
    // server died mid-request) can still be found on the crawler: cancelled below, or picked up by syncCrawls.
    const jobId = crypto.randomBytes(16).toString('hex')

    // only one active crawl per source at a time
    const { rows } = await pool.query(
        `INSERT INTO crawls (source_id, recursive, max_depth, max_pages, concurrency, delay_ms, crawler_job_id)
         SELECT $1, $2, $3, $4, $5, $6, $8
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
            jobId,
        ],
    )
    if (rows.length === 0) throw new HttpError(409, 'a crawl is already running for this source')
    const crawl = rows[0]

    try {
        await crawler.startCrawl({
            id: jobId,
            seeds: urls.map((u) => u.url),
            recursive: opts.recursive,
            maxDepth: opts.maxDepth,
            maxPages: opts.maxPages,
            concurrency: opts.concurrency,
            delayMs: opts.delayMs,
        })
        const { rows: updated } = await pool.query(
            `UPDATE crawls SET status = 'crawling', updated_at = now() WHERE id = $1 AND status = 'queued' RETURNING *`,
            [crawl.id],
        )
        res.status(202).json({ crawl: updated[0] ?? crawl })
    } catch (err) {
        console.error(`crawl ${crawl.id}: could not start:`, err.message)
        await pool.query(
            `UPDATE crawls SET status = 'failed', error = 'the crawler could not start this crawl',
                 completed_at = now(), updated_at = now() WHERE id = $1`,
            [crawl.id],
        )
        // a timeout doesn't mean the crawler didn't start it: make sure it isn't left running
        crawler.cancelCrawl(jobId).catch(() => {})
        throw new HttpError(502, 'could not start the crawl; try again in a minute')
    }
})

// One crawl with its indexing counts: what the source page polls while the crawl runs.
router.get('/crawls/:id', async (req, res) => {
    const crawl = await getOwnedCrawl(req.params.id, req.user.id)
    const { rows } = await pool.query(
        'SELECT index_status, count(*)::int AS n FROM documents WHERE crawl_id = $1 GROUP BY index_status',
        [crawl.id],
    )
    crawl.indexing = { pending: 0, indexing: 0, indexed: 0, failed: 0 }
    for (const r of rows) crawl.indexing[r.index_status] = r.n
    res.json({ crawl })
})

router.get('/crawls/:id/failures', async (req, res) => {
    const crawl = await getOwnedCrawl(req.params.id, req.user.id)
    if (!crawl.crawler_job_id) return res.json({ failures: [] })
    try {
        res.json(await crawler.getFailures(crawl.crawler_job_id))
    } catch (err) {
        console.error(`crawl ${crawl.id} failures:`, err.message)
        throw new HttpError(502, 'could not load failures from the crawler')
    }
})

router.post('/crawls/:id/cancel', async (req, res) => {
    const crawl = await getOwnedCrawl(req.params.id, req.user.id)
    if (crawl.status !== 'crawling') throw new HttpError(409, `crawl is ${crawl.status}, not crawling`)
    try {
        await crawler.cancelCrawl(crawl.crawler_job_id)
    } catch (err) {
        // the crawl finished between the page's last poll and this click
        if (err.crawlerStatus === 404) throw new HttpError(409, 'the crawl already finished')
        console.error(`crawl ${crawl.id} cancel:`, err.message)
        throw new HttpError(502, 'could not reach the crawler')
    }
    res.json({ ok: true })
})

export default router
