import { Router } from 'express'
import { pool } from '../db/pool.js'
import { HttpError } from '../middleware/errors.js'
import * as crawler from '../services/crawlerClient.js'

const router = Router()

// Loads a source owned by the user, 404 otherwise (also for other users' sources, so ids don't leak).
export async function getOwnedSource(id, userId) {
    const sourceId = Number(id)
    if (!Number.isInteger(sourceId)) throw new HttpError(404, 'source not found')
    const { rows } = await pool.query('SELECT * FROM sources WHERE id = $1 AND user_id = $2', [sourceId, userId])
    if (rows.length === 0) throw new HttpError(404, 'source not found')
    return rows[0]
}

// Validates a list of source ids from a request body and checks they all belong to the user.
export async function getOwnedSourceIds(ids, userId) {
    const sourceIds = [...new Set((Array.isArray(ids) ? ids : []).map(Number))]
    if (sourceIds.some((id) => !Number.isInteger(id))) throw new HttpError(400, 'invalid source id')
    const { rows } = await pool.query('SELECT id FROM sources WHERE id = ANY($1) AND user_id = $2', [
        sourceIds,
        userId,
    ])
    if (rows.length !== sourceIds.length) throw new HttpError(404, 'source not found')
    return sourceIds
}

function readUrls(value) {
    if (!Array.isArray(value)) return []
    const urls = value.map((u) => String(u).trim()).filter(Boolean)
    for (const u of urls) {
        let parsed
        try {
            parsed = new URL(u)
        } catch {
            throw new HttpError(400, `invalid URL: ${u}`)
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new HttpError(400, `only http(s) URLs are supported: ${u}`)
        }
    }
    return [...new Set(urls)]
}

router.post('/', async (req, res) => {
    const name = String(req.body?.name || '').trim()
    if (!name) throw new HttpError(400, 'name is required')
    const urls = readUrls(req.body?.urls)

    const client = await pool.connect()
    try {
        await client.query('BEGIN')
        const { rows } = await client.query('INSERT INTO sources (user_id, name) VALUES ($1, $2) RETURNING *', [
            req.user.id,
            name,
        ])
        await client.query('INSERT INTO source_urls (source_id, url) SELECT $1, unnest($2::text[])', [rows[0].id, urls])
        await client.query('COMMIT')
        res.status(201).json({ source: { ...rows[0], urls } })
    } catch (err) {
        await client.query('ROLLBACK')
        throw err
    } finally {
        client.release()
    }
})

router.get('/', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT s.*,
             count(d.id)::int AS document_count,
             (count(d.id) FILTER (WHERE d.index_status = 'indexed'))::int AS indexed_count,
             EXISTS (SELECT 1 FROM crawls c WHERE c.source_id = s.id
                     AND c.status IN ('queued', 'crawling', 'pulling', 'indexing')) AS crawling
         FROM sources s
         LEFT JOIN documents d ON d.source_id = s.id
         WHERE s.user_id = $1
         GROUP BY s.id
         ORDER BY s.created_at DESC`,
        [req.user.id],
    )
    res.json({ sources: rows })
})

// Everything the source page shows, in one response: the source and its seed URLs, the crawl history with the
// latest crawl's indexing counts, and the documents. The page polls this while a crawl runs.
router.get('/:id', async (req, res) => {
    const source = await getOwnedSource(req.params.id, req.user.id)
    const [urls, crawls, documents] = await Promise.all([
        pool.query('SELECT url FROM source_urls WHERE source_id = $1 ORDER BY id', [source.id]),
        pool.query('SELECT * FROM crawls WHERE source_id = $1 ORDER BY id DESC', [source.id]),
        pool.query(
            `SELECT id, url, title, depth, index_status, index_error, crawl_id, created_at, updated_at
             FROM documents WHERE source_id = $1 ORDER BY id`,
            [source.id],
        ),
    ])
    // how far indexing of the latest crawl's pages has got
    const latest = crawls.rows[0]
    if (latest) {
        latest.indexing = { pending: 0, indexing: 0, indexed: 0, failed: 0 }
        for (const d of documents.rows) if (d.crawl_id === latest.id) latest.indexing[d.index_status]++
    }
    res.json({
        source: { ...source, urls: urls.rows.map((r) => r.url) },
        crawls: crawls.rows,
        documents: documents.rows,
    })
})

router.patch('/:id', async (req, res) => {
    const source = await getOwnedSource(req.params.id, req.user.id)
    const name = req.body?.name === undefined ? source.name : String(req.body.name).trim()
    if (!name) throw new HttpError(400, 'name cannot be empty')

    const client = await pool.connect()
    try {
        await client.query('BEGIN')
        const { rows } = await client.query('UPDATE sources SET name = $2, updated_at = now() WHERE id = $1 RETURNING *', [
            source.id,
            name,
        ])
        if (req.body?.urls !== undefined) {
            await client.query('DELETE FROM source_urls WHERE source_id = $1', [source.id])
            await client.query('INSERT INTO source_urls (source_id, url) SELECT $1, unnest($2::text[])', [
                source.id,
                readUrls(req.body.urls),
            ])
        }
        await client.query('COMMIT')
        res.json({ source: rows[0] })
    } catch (err) {
        await client.query('ROLLBACK')
        throw err
    } finally {
        client.release()
    }
})

router.delete('/:id', async (req, res) => {
    const source = await getOwnedSource(req.params.id, req.user.id)
    const { rows: jobs } = await pool.query(
        'SELECT crawler_job_id FROM crawls WHERE source_id = $1 AND crawler_job_id IS NOT NULL',
        [source.id],
    )
    await pool.query('DELETE FROM sources WHERE id = $1', [source.id]) // cascades to crawls, documents, chunks
    res.status(204).end()
    crawler.deleteJobs(jobs.map((j) => j.crawler_job_id)).catch((err) => console.error('delete crawler jobs:', err.message))
})

// Requeue documents whose indexing failed (e.g. the embedding API was down).
router.post('/:id/reindex', async (req, res) => {
    const source = await getOwnedSource(req.params.id, req.user.id)
    const { rowCount } = await pool.query(
        `UPDATE documents SET index_status = 'pending', index_error = NULL, updated_at = now()
         WHERE source_id = $1 AND index_status = 'failed'`,
        [source.id],
    )
    res.json({ requeued: rowCount })
})

export default router
