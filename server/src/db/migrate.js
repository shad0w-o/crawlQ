// Applies every migrations/*.sql file not yet recorded in schema_migrations, in filename order.
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pool } from './pool.js'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations')

await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
`)
const { rows } = await pool.query('SELECT name FROM schema_migrations')
const applied = new Set(rows.map((r) => r.name))
const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.sql')).sort()

for (const file of files) {
    if (applied.has(file)) continue
    const sql = await fs.readFile(path.join(dir, file), 'utf8')
    const client = await pool.connect()
    try {
        await client.query('BEGIN')
        await client.query(sql)
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
        await client.query('COMMIT')
        console.log(`applied ${file}`)
    } catch (err) {
        await client.query('ROLLBACK')
        console.error(`failed ${file}: ${err.message}`)
        process.exitCode = 1
        break
    } finally {
        client.release()
    }
}

await pool.end()
