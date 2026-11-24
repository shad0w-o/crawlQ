import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { Router } from 'express'
import jwt from 'jsonwebtoken'
import config from '../config/index.js'
import { pool } from '../db/pool.js'
import { passwordFingerprint, requireAuth } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import * as crawler from '../services/crawlerClient.js'

const router = Router()
const scrypt = promisify(crypto.scrypt)

// stored as "salt:key", both hex
async function hashPassword(password) {
    const salt = crypto.randomBytes(16)
    const key = await scrypt(password, salt, 64)
    return `${salt.toString('hex')}:${key.toString('hex')}`
}

async function verifyPassword(password, stored) {
    const [salt, key] = stored.split(':')
    const derived = await scrypt(password, Buffer.from(salt, 'hex'), 64)
    return crypto.timingSafeEqual(derived, Buffer.from(key, 'hex'))
}

function readCredentials(body) {
    const username = String(body?.username || '').trim().toLowerCase()
    const password = String(body?.password || '')
    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
        throw new HttpError(400, 'username must be 3–32 characters: letters, numbers, _ . -')
    }
    if (password.length < 8) throw new HttpError(400, 'password must be at least 8 characters')
    return { username, password }
}

// user needs id and password_hash; ro marks a read-only demo session
const signToken = (user, readOnly = false) =>
    jwt.sign(
        { sub: String(user.id), pw: passwordFingerprint(user.password_hash), ...(readOnly && { ro: true }) },
        config.jwtSecret,
        { expiresIn: '7d' },
    )

router.post('/register', async (req, res) => {
    const { username, password } = readCredentials(req.body)
    const { rows } = await pool.query(
        `INSERT INTO users (username, password_hash) VALUES ($1, $2)
         ON CONFLICT (username) DO NOTHING
         RETURNING id, username, created_at, password_hash`,
        [username, await hashPassword(password)],
    )
    if (rows.length === 0) throw new HttpError(409, 'that username is taken')
    const { password_hash, ...user } = rows[0]
    res.status(201).json({ token: signToken(rows[0]), user })
})

router.post('/login', async (req, res) => {
    const { username, password } = readCredentials(req.body)
    const { rows } = await pool.query('SELECT * FROM users WHERE username = $1', [username])
    const user = rows[0]
    if (!user || !(await verifyPassword(password, user.password_hash))) {
        throw new HttpError(401, 'wrong username or password')
    }
    res.json({ token: signToken(user), user: { id: user.id, username: user.username, created_at: user.created_at } })
})

// "Try the demo": signs in to the DEMO_USERNAME account without its password, as a read-only session, so visitors
// can't change the demo or see what other visitors do. Signing in with the demo password gives a normal session.
router.get('/demo', async (req, res) => {
    res.json({ available: Boolean(config.demoUsername) })
})

router.post('/demo', async (req, res) => {
    const { rows } = config.demoUsername
        ? await pool.query('SELECT id, username, created_at, password_hash FROM users WHERE username = $1', [
              config.demoUsername,
          ])
        : { rows: [] }
    if (rows.length === 0) throw new HttpError(404, 'the demo is not set up')
    const { password_hash, ...user } = rows[0]
    res.json({ token: signToken(rows[0], true), user: { ...user, readOnly: true } })
})

router.get('/me', requireAuth, async (req, res) => {
    const { rows } = await pool.query('SELECT id, username, created_at FROM users WHERE id = $1', [req.user.id])
    if (rows.length === 0) throw new HttpError(401, 'user no longer exists')
    res.json({ user: { ...rows[0], readOnly: req.user.readOnly } })
})

router.put('/password', requireAuth, async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '')
    const newPassword = String(req.body?.newPassword || '')
    if (newPassword.length < 8) throw new HttpError(400, 'new password must be at least 8 characters')
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id])
    if (!rows[0] || !(await verifyPassword(currentPassword, rows[0].password_hash))) {
        throw new HttpError(403, 'current password is wrong')
    }
    // the new hash signs out every other session; this one gets a fresh token
    const { rows: updated } = await pool.query(
        'UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING id, password_hash',
        [req.user.id, await hashPassword(newPassword)],
    )
    res.json({ ok: true, token: signToken(updated[0]) })
})

// Deletes the user and, by cascade, all their sources, crawls, documents and chunks, then the crawler's copy of
// their crawls.
router.delete('/account', requireAuth, async (req, res) => {
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id])
    if (!rows[0] || !(await verifyPassword(String(req.body?.password || ''), rows[0].password_hash))) {
        throw new HttpError(403, 'password is wrong')
    }
    const { rows: jobs } = await pool.query(
        `SELECT c.crawler_job_id FROM crawls c JOIN sources s ON s.id = c.source_id
         WHERE s.user_id = $1 AND c.crawler_job_id IS NOT NULL`,
        [req.user.id],
    )
    await pool.query('DELETE FROM users WHERE id = $1', [req.user.id])
    res.status(204).end()
    crawler.deleteJobs(jobs.map((j) => j.crawler_job_id)).catch((err) => console.error('delete crawler jobs:', err.message))
})

export default router
