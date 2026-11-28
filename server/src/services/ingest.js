// Background work that runs inside the server process, outside any request:

/*
Neither polls while there's nothing to do. 
each runs only while it has work and stops after a pass that finds none.
Whatever creates work wakes them: starting a crawl, pulled pages, reindex failed, and server start. 
*/

import crypto from 'node:crypto'
import config from '../config/index.js'
import { pool } from '../db/pool.js'
import * as crawler from './crawlerClient.js'
import { chunkText } from './chunker.js'
import { embedDocuments } from './embedder.js'

const PULL_BATCH = 50

export async function startBackgroundJobs() {
    // A crash mid-index leaves rows stuck in 'indexing'.
    await pool.query(`UPDATE documents SET index_status = 'pending' WHERE index_status = 'indexing'`)
    // pick up whatever was in progress when the server last stopped
    wakeCrawlSync()
    wakeIndexer()
}

function loop(fn, ms) {
    let running = false
    let again = false
    const tick = async () => {
        again = false
        let more = true // after an error, keep retrying
        try {
            more = await fn()
        } catch (err) {
            console.error(`${fn.name} failed:`, err.message)
        }
        if (more || again) setTimeout(tick, ms)
        else running = false
    }
    return function wake() {
        if (running) {
            again = true
            return
        }
        running = true
        tick()
    }
}

// Inserts or updates a document. If a re-crawl returns identical content for an already
// indexed page, it stays indexed and is not re-embedded.
export async function upsertDocument(db, { sourceId, crawlId, url, title, content, depth }) {
    const hash = crypto.createHash('sha256').update(content).digest('hex')
    const { rows } = await db.query(
        `INSERT INTO documents (source_id, crawl_id, url, title, content, content_hash, depth)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (source_id, url) DO UPDATE SET
             crawl_id = EXCLUDED.crawl_id,
             title = EXCLUDED.title,
             content = EXCLUDED.content,
             content_hash = EXCLUDED.content_hash,
             depth = EXCLUDED.depth,
             index_status = CASE
                 WHEN documents.content_hash = EXCLUDED.content_hash AND documents.index_status = 'indexed' THEN 'indexed'
                 ELSE 'pending' END,
             index_error = NULL,
             updated_at = now()
         RETURNING id, url, title, index_status`,
        [sourceId, crawlId, url, title, content, hash, depth],
    )
    return rows[0]
}

// Returns whether any crawl is still active, i.e. whether to keep polling.
async function syncCrawls() {
    const { rows } = await pool.query(
        `SELECT *, created_at < now() - interval '1 minute' AS stale FROM crawls
         WHERE status IN ('queued', 'crawling', 'pulling', 'indexing')
         ORDER BY id`,
    )
    for (const crawl of rows) {
        // A crawl still 'queued' after a minute lost its start request (server restart, timeout): check the
        // crawler. A fresh one is still being started by its request.
        if (crawl.status === 'queued' && !crawl.stale) continue
        try {
            await advanceCrawl(crawl)
        } catch (err) {
            console.error(`crawl ${crawl.id} (${crawl.status}):`, err.message)
        }
    }
    return rows.length > 0
}

async function advanceCrawl(crawl) {
    if (crawl.status === 'queued' || crawl.status === 'crawling') {
        let job
        try {
            job = await crawler.getCrawl(crawl.crawler_job_id)
        } catch (err) {
            if (err.crawlerStatus !== 404) throw err
            // the crawler keeps jobs in memory, so a crawler restart forgets them
            await pool.query(
                `UPDATE crawls SET status = 'failed', error = $2, completed_at = now(), updated_at = now() WHERE id = $1`,
                [
                    crawl.id,
                    crawl.status === 'queued'
                        ? 'the crawl never started; try again'
                        : 'the crawler restarted and lost this crawl; try again',
                ],
            )
            return
        }

        const p = job.progress
        // a cancelled crawl still keeps and indexes the pages it fetched before stopping
        const finished = p.status === 'completed' || p.status === 'cancelled'
        const nextStatus = p.status === 'failed' ? 'failed' : finished ? 'pulling' : 'crawling'
        await pool.query(
            `UPDATE crawls SET status = $2, discovered = $3, processed = $4, failed = $5, queued = $6,
                 current_url = $7, current_depth = $8, error = $9,
                 completed_at = CASE WHEN $2 = 'failed' THEN now() END, updated_at = now()
             WHERE id = $1`,
            [
                crawl.id,
                nextStatus,
                p.discovered,
                p.processed,
                p.failed,
                p.queued,
                p.currentUrl || null,
                p.currentDepth ?? null,
                // the crawler's last error is for the logs; users see why a crawl failed, or that it was stopped
                nextStatus === 'failed'
                    ? p.lastError || 'the crawl failed'
                    : p.status === 'cancelled'
                      ? 'stopped early; the pages fetched so far were kept'
                      : null,
            ],
        )
        if (nextStatus !== 'pulling') return
        crawl.status = 'pulling'
    }

    if (crawl.status === 'pulling') {
        // Page through the crawler's output. Upserts are idempotent, so if the server dies
        // between saving a batch and saving the cursor, re-pulling that batch is harmless.
        let after = Number(crawl.pull_cursor)
        while (true) {
            const { documents, nextAfter } = await crawler.getDocuments(crawl.crawler_job_id, after, PULL_BATCH)
            if (documents.length === 0) break

            const client = await pool.connect()
            try {
                await client.query('BEGIN')
                for (const doc of documents) {
                    await upsertDocument(client, {
                        sourceId: crawl.source_id,
                        crawlId: crawl.id,
                        url: doc.url,
                        title: doc.title || '',
                        content: doc.content,
                        depth: doc.depth,
                    })
                }
                await client.query('UPDATE crawls SET pull_cursor = $2, updated_at = now() WHERE id = $1', [
                    crawl.id,
                    nextAfter,
                ])
                await client.query('COMMIT')
            } catch (err) {
                await client.query('ROLLBACK')
                throw err
            } finally {
                client.release()
            }
            after = nextAfter
            wakeIndexer()
        }
        await pool.query(`UPDATE crawls SET status = 'indexing', updated_at = now() WHERE id = $1`, [crawl.id])
        crawl.status = 'indexing'
        wakeIndexer()
    }

    if (crawl.status === 'indexing') {
        const { rows } = await pool.query(
            `SELECT count(*)::int AS remaining FROM documents
             WHERE crawl_id = $1 AND index_status IN ('pending', 'indexing')`,
            [crawl.id],
        )
        if (rows[0].remaining === 0) {
            await pool.query(
                `UPDATE crawls SET status = 'completed', completed_at = now(), updated_at = now() WHERE id = $1`,
                [crawl.id],
            )
        }
    }
}

async function indexPending() {
    while (true) {
        // SKIP LOCKED so two loops (or two instances) never claim the same document
        const { rows: docs } = await pool.query(
            `UPDATE documents SET index_status = 'indexing', updated_at = now()
             WHERE id IN (
                 SELECT id FROM documents WHERE index_status = 'pending'
                 ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED
             )
             RETURNING id, source_id, title, content, content_hash`,
            [config.indexConcurrency],
        )
        if (docs.length === 0) return
        await Promise.all(docs.map(indexDocument))
    }
}

async function indexDocument(doc) {
    try {
        const texts = chunkText(doc.content)
        // the title goes with each chunk so the embedding knows which page it came from
        const vectors = await embedDocuments(texts.map((text) => ({ title: doc.title, text })))

        // only take a connection for the writes, not while waiting on the embedding API
        const client = await pool.connect()
        try {
            await client.query('BEGIN')
            await client.query('DELETE FROM chunks WHERE document_id = $1', [doc.id])
            await client.query(
                `INSERT INTO chunks (document_id, source_id, chunk_index, text, embedding)
                 SELECT $1, $2, ord - 1, t, e::vector
                 FROM unnest($3::text[], $4::text[]) WITH ORDINALITY AS x(t, e, ord)`,
                [doc.id, doc.source_id, texts, vectors.map((v) => JSON.stringify(v))],
            )
            // If the content changed while we were embedding, the row is back to 'pending'
            // and this matches nothing; the next pass re-indexes it with the new content.
            await client.query(
                `UPDATE documents SET index_status = 'indexed', index_error = NULL, updated_at = now()
                 WHERE id = $1 AND content_hash = $2`,
                [doc.id, doc.content_hash],
            )
            await client.query('COMMIT')
        } catch (err) {
            await client.query('ROLLBACK')
            throw err
        } finally {
            client.release()
        }
    } catch (err) {
        console.error(`index document ${doc.id}:`, err.message)
        // the full error can carry the embedding provider's account details: users get a summary
        const message = err.message.startsWith('embedding API 429')
            ? 'the embedding service is rate limited; reindex later'
            : 'could not index this page; reindex later'
        await pool.query(
            `UPDATE documents SET index_status = 'failed', index_error = $2, updated_at = now()
             WHERE id = $1 AND index_status = 'indexing'`,
            [doc.id, message],
        )
    }
}

export const wakeCrawlSync = loop(syncCrawls, config.crawlPollMs)
export const wakeIndexer = loop(indexPending, config.indexPollMs)
