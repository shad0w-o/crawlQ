import pg from 'pg'
import config from '../config/index.js'

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 })

pool.on('error', (err) => console.error('idle pg client error:', err.message))
