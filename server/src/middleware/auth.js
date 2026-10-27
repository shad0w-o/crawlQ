import jwt from 'jsonwebtoken'
import config from '../config/index.js'

export function requireAuth(req, res, next) {
    const header = req.get('authorization') || ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : null
    if (!token) return res.status(401).json({ error: 'missing token' })
    try {
        const payload = jwt.verify(token, config.jwtSecret)
        req.user = { id: Number(payload.sub) }
        next()
    } catch {
        res.status(401).json({ error: 'invalid or expired token' })
    }
}

