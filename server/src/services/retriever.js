import { pool } from '../db/pool.js'

// Top-k chunks across the given sources closest to the query vector (cosine distance),
// with their document's title and URL and the source's name.
export async function search(sourceIds, queryVector, k) {
    const client = await pool.connect()
    try {
        await client.query('BEGIN')
        // pgvector 0.8+: keep walking the HNSW index until k rows pass the source_id filter,
        // otherwise a filtered search over a big shared index can return fewer than k rows.
        await client.query('SET LOCAL hnsw.iterative_scan = strict_order')
        const { rows } = await client.query(
            `SELECT c.text, c.document_id, c.source_id, s.name AS source_name, d.title, d.url,
                    c.embedding <=> $2 AS distance
             FROM chunks c
             JOIN documents d ON d.id = c.document_id
             JOIN sources s ON s.id = c.source_id
             WHERE c.source_id = ANY($1)
             ORDER BY c.embedding <=> $2
             LIMIT $3`,
            [sourceIds, JSON.stringify(queryVector), k],
        )
        await client.query('COMMIT')
        return rows
    } catch (err) {
        await client.query('ROLLBACK')
        throw err
    } finally {
        client.release()
    }
}
