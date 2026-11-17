import { pool } from '../db/pool.js'

// How many candidates each half of hybrid search contributes before fusion.
const CANDIDATES = 50
// Reciprocal Rank Fusion constant; 60 is the value from the original RRF paper and the usual default.
const RRF_K = 60

const COLUMNS = `c.text, c.document_id, c.source_id, s.name AS source_name, d.title, d.url, c.embedding <=> $2 AS distance`

async function query(sql, params) {
    const client = await pool.connect()
    try {
        await client.query('BEGIN')
        await client.query('SET LOCAL hnsw.iterative_scan = strict_order')
        const { rows } = await client.query(sql, params)
        await client.query('COMMIT')
        return rows
    } catch (err) {
        await client.query('ROLLBACK')
        throw err
    } finally {
        client.release()
    }
}

export function vectorSearch(sourceIds, queryVector, k) {
    return query(
        `SELECT ${COLUMNS}
         FROM chunks c
         JOIN documents d ON d.id = c.document_id
         JOIN sources s ON s.id = c.source_id
         WHERE c.source_id = ANY($1)
         ORDER BY c.embedding <=> $2
         LIMIT $3`,
        [sourceIds, JSON.stringify(queryVector), k],
    )
}


export function search(sourceIds, queryVector, k, text) {
    return query(
        `WITH vec AS (
             SELECT id, row_number() OVER (ORDER BY dist) AS r
             FROM (SELECT c.id, c.embedding <=> $2 AS dist
                   FROM chunks c
                   WHERE c.source_id = ANY($1)
                   ORDER BY c.embedding <=> $2
                   LIMIT $5) v
         ),
         q AS (SELECT websearch_to_tsquery('english', $4) AS q),
         kw AS (
             SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.tsv, q.q) DESC) AS r
             FROM chunks c, q
             WHERE c.source_id = ANY($1) AND c.tsv @@ q.q
             ORDER BY ts_rank_cd(c.tsv, q.q) DESC
             LIMIT $5
         ),
         fused AS (
             SELECT id, sum(1.0 / ($6 + r)) AS score
             FROM (SELECT * FROM vec UNION ALL SELECT * FROM kw) both_lists
             GROUP BY id
             ORDER BY score DESC
             LIMIT $3
         )
         -- 1 = ranked first by both meaning and keywords
         SELECT ${COLUMNS}, (f.score * ($6 + 1) / 2)::float8 AS score
         FROM fused f
         JOIN chunks c ON c.id = f.id
         JOIN documents d ON d.id = c.document_id
         JOIN sources s ON s.id = c.source_id
         ORDER BY f.score DESC`,
        [sourceIds, JSON.stringify(queryVector), k, text, CANDIDATES, RRF_K],
    )
}
