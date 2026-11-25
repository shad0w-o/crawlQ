import pg from 'pg'
import config from '../config/index.js'

// Heroku Postgres only takes SSL connections, with a certificate node can't verify, hence rejectUnauthorized: false.
export const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 10,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined,
})

pool.on('error', (err) => console.error('idle pg client error:', err.message))
