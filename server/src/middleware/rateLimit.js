import { ipKeyGenerator, rateLimit as expressRateLimit } from 'express-rate-limit'

export function rateLimit({ name, windowMs, limit, key = (req) => ipKeyGenerator(req.ip) }) {
    return expressRateLimit({
        windowMs,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        keyGenerator: key,
        handler: (req, res) => {
            console.warn(`rate limit: ${name} for ${key(req)}`)
            const retryAfterSeconds = req.rateLimit?.resetTime
                ? Math.max(1, Math.ceil((req.rateLimit.resetTime.getTime() - Date.now()) / 1000))
                : Math.ceil(windowMs / 1000)
            res.set('Retry-After', String(retryAfterSeconds))
            res.status(429).json({
                error: 'too many requests; try again later',
                limit,
                retryAfterSeconds,
            })
        },
    })
}

export const userAndIP = (req) => `${req.user.id}:${ipKeyGenerator(req.ip)}`
