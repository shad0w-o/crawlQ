import { Router } from 'express'
import { HttpError } from '../middleware/errors.js'
import { rateLimit, userAndIP } from '../middleware/rateLimit.js'
import { embedQuery } from '../services/embedder.js'
import { search } from '../services/retriever.js'
import { getUserSettings, normalizeSettings } from './settings.js'
import { getOwnedSourceIds } from './sources.js'

const router = Router()

router.post('/search', rateLimit({ name: 'search', windowMs: 60_000, limit: 60, key: userAndIP }), async (req, res) => {
    const query = String(req.body?.query || '').trim()
    if (!query) throw new HttpError(400, 'query is required')
    if (query.length > 2000) throw new HttpError(400, 'query is too long')
    const sourceIds = await getOwnedSourceIds(req.body?.sourceIds, req.user.id)
    if (sourceIds.length === 0) throw new HttpError(400, 'pick at least one source')
    const { searchK } = normalizeSettings({ searchK: req.body?.k }, await getUserSettings(req.user.id))

    const vector = await embedQuery(query)
    const rows = await search(sourceIds, vector, searchK, query)
    res.json({
        results: rows.map((r) => ({
            text: r.text,
            title: r.title,
            url: r.url,
            documentId: r.document_id,
            sourceId: r.source_id,
            sourceName: r.source_name,
            score: r.score, // hybrid relevance, 0–1
        })),
    })
})

export default router
