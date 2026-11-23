import { Router } from 'express'
import { pool } from '../db/pool.js'
import { HttpError } from '../middleware/errors.js'
import * as crawler from '../services/crawlerClient.js'

const router = Router()

export const DEFAULT_SETTINGS = {
    recursive: true,
    maxDepth: 2,
    maxPages: 50,
    concurrency: 5,
    delayMs: 500,
    searchK: 10,
    chatTopK: 8,
}

const RETRIEVAL_LIMITS = { searchK: [1, 50], chatTopK: [1, 20] }

export function normalizeSettings(input, base = DEFAULT_SETTINGS) {
    const out = { ...DEFAULT_SETTINGS, ...base }
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
        const value = input?.[key]
        if (value === undefined || value === null) continue
        if (key === 'recursive') {
            out.recursive = Boolean(value)
        } else {
            const n = Number(value)
            if (value === '' || !Number.isFinite(n)) throw new HttpError(400, `${key} must be a number`)
            const [min, max] = RETRIEVAL_LIMITS[key] ?? [0, Infinity]
            out[key] = Math.min(Math.max(Math.round(n), min), max)
        }
    }
    return out
}

export async function getUserSettings(userId) {
    const { rows } = await pool.query('SELECT settings FROM users WHERE id = $1', [userId])
    return normalizeSettings(rows[0]?.settings)
}

// The crawler's limits, shown as ranges in the forms. Cached because they only change on crawler redeployments.
// A failed lookup is remembered for a minute too, so an unreachable crawler doesn't stall every settings request.
let crawlLimits = null
let nextCheckAt = 0

async function getCrawlLimits() {
    if (Date.now() < nextCheckAt) return crawlLimits ?? {}
    try {
        const l = await crawler.getLimits()
        crawlLimits = {
            maxDepth: { min: 0, max: l.maxDepth },
            maxPages: { min: 1, max: l.maxPages },
            concurrency: { min: 1, max: l.concurrency },
            delayMs: { min: l.minDelayMs, max: l.maxDelayMs },
        }
        nextCheckAt = Date.now() + 10 * 60_000
        return crawlLimits
    } catch (err) {
        console.error('crawler limits:', err.message)
        nextCheckAt = Date.now() + 60_000
        return crawlLimits ?? {} // crawler unreachable: forms just show no range
    }
}

async function response(settings) {
    return {
        settings,
        limits: {
            ...(await getCrawlLimits()),
            ...Object.fromEntries(Object.entries(RETRIEVAL_LIMITS).map(([k, [min, max]]) => [k, { min, max }])),
        },
    }
}

router.get('/', async (req, res) => {
    res.json(await response(await getUserSettings(req.user.id)))
})

router.put('/', async (req, res) => {
    const settings = normalizeSettings(req.body, await getUserSettings(req.user.id))
    await pool.query('UPDATE users SET settings = $2 WHERE id = $1', [req.user.id, settings])
    res.json(await response(settings))
})

export default router
