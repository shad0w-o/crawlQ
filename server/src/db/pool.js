import pg from 'pg'
import config from '../config/index.js'

// Any database not on this machine (Supabase, in production) gets an encrypted connection. Supabase's certificate
// is signed by its own CA, which node doesn't know, hence rejectUnauthorized: false: still encrypted, not verified.
const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(config.databaseUrl).hostname)

export const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 10,
    ssl: local ? undefined : { rejectUnauthorized: false },
})

pool.on('error', (err) => console.error('idle pg client error:', err.message))
