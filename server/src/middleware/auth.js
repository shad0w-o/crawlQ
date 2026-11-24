import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import config from '../config/index.js'
import { pool } from '../db/pool.js'

// Tokens carry a short fingerprint of the password hash. A new password means a new hash (fresh salt), so every
// token issued before the change stops matching.
export const passwordFingerprint = (passwordHash) =>
    crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 16)

// A token is valid while its user exists and its password hasn't changed since it was issued.
export async function requireAuth(req, res, next) {
    const header = req.get('authorization') || ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : null
    if (!token) return res.status(401).json({ error: 'missing token' })
    let payload
    try {
        payload = jwt.verify(token, config.jwtSecret)
    } catch {
        return res.status(401).json({ error: 'invalid or expired token' })
    }
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [Number(payload.sub)])
    if (rows.length === 0 || passwordFingerprint(rows[0].password_hash) !== payload.pw) {
        return res.status(401).json({ error: 'session expired; sign in again' })
    }
    req.user = { id: Number(payload.sub), readOnly: Boolean(payload.ro) }
    next()
}

// Demo sessions can look around and search, but not change anything.
export function blockReadOnly(req, res, next) {
    if (!req.user.readOnly || req.method === 'GET' || req.path === '/search') return next()
    res.status(403).json({ error: 'the demo is read-only', code: 'read_only' })
}
