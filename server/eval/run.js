// Last verified local run, 2026-11-18 (53 questions):
// vector  hit@1 0.87, hit@5 0.98, hit@10 0.98, MRR 0.91
// hybrid  hit@1 0.91, hit@5 0.98, hit@10 0.98, MRR 0.94
// Hybrid reached hit@1 1.00 and MRR 1.00 for identifier questions.
import fs from 'node:fs'
import { pool } from '../src/db/pool.js'
import { embedQuery } from '../src/services/embedder.js'
import { search, vectorSearch } from '../src/services/retriever.js'

const dir = new URL('.', import.meta.url)
const questions = JSON.parse(fs.readFileSync(new URL('questions.json', dir), 'utf8'))
const cacheFile = new URL('.vectors.json', dir)
const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {}

const { rows } = await pool.query('SELECT DISTINCT source_id FROM documents WHERE url = ANY($1)', [
    questions.flatMap((q) => q.urls),
])
const sourceIds = rows.map((r) => r.source_id)

const K = 10
const MODES = { vector: (q, v) => vectorSearch(sourceIds, v, K), hybrid: (q, v) => search(sourceIds, v, K, q) }
const results = Object.fromEntries(Object.keys(MODES).map((m) => [m, []]))
for (const { q, answer, urls, type } of questions) {
    // a question whose answer isn't indexed (page changed, re-crawl cut it) can't be scored
    const { rowCount } = await pool.query(
        'SELECT 1 FROM chunks c JOIN documents d ON d.id = c.document_id WHERE d.url = ANY($1) AND c.text ILIKE $2 LIMIT 1',
        [urls, `%${answer}%`],
    )
    if (!rowCount) {
        console.log('skipped, answer not indexed:', q)
        continue
    }
    cache[q] ??= await embedQuery(q)
    const isAnswer = (c) => urls.includes(c.url) && c.text.toLowerCase().includes(answer.toLowerCase())
    for (const [mode, run] of Object.entries(MODES)) {
        const chunks = await run(q, cache[q])
        const rank = chunks.findIndex(isAnswer) + 1 // 0 = not in the top K
        results[mode].push({ q, type, rank, top: chunks[0]?.url })
    }
}
fs.writeFileSync(cacheFile, JSON.stringify(cache))
await pool.end()

function score(list) {
    const hit = (n) => (list.filter((r) => r.rank > 0 && r.rank <= n).length / list.length).toFixed(2)
    const mrr = list.reduce((sum, r) => sum + (r.rank ? 1 / r.rank : 0), 0) / list.length
    return `hit@1 ${hit(1)}   hit@5 ${hit(5)}   hit@10 ${hit(10)}   MRR ${mrr.toFixed(2)}   (${list.length})`
}

// questions not ranked first, with each mode's rank, so regressions are as visible as wins
const fmt = (r) => (r.rank ? `#${r.rank}` : 'miss').padEnd(8)
results.vector.forEach((v, i) => {
    const ranks = Object.keys(MODES).map((m) => results[m][i])
    if (ranks.every((r) => r.rank === 1)) return
    console.log(ranks.map(fmt).join(''), v.q)
})
console.log(Object.keys(MODES).map((m) => m.padEnd(8)).join(''))

for (const [mode, list] of Object.entries(results)) {
    console.log(`\n${mode}`)
    console.log('  all        ', score(list))
    console.log('  keyword    ', score(list.filter((r) => r.type === 'keyword')))
    console.log('  paraphrase ', score(list.filter((r) => r.type === 'paraphrase')))
    console.log('  identifier ', score(list.filter((r) => r.type === 'identifier')))
}
