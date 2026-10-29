// Splits text into ~250-word chunks that end on sentence boundaries where possible,
// with ~40 words of overlap so an idea cut at a boundary still appears whole in one chunk.
// Works on word positions because crawled content arrives whitespace-collapsed (no paragraphs).
const MAX_WORDS = 250
const OVERLAP_WORDS = 40

export function chunkText(text) {
    const words = text.split(/\s+/).filter(Boolean)
    const sentenceStart = words.map((w, i) => i === 0 || /[.!?]["')\]]?$/.test(words[i - 1]))

    const chunks = []
    let start = 0
    while (start < words.length) {
        let end = Math.min(start + MAX_WORDS, words.length)
        if (end < words.length) {
            // back off to the last sentence start, but never below half a chunk
            for (let i = end; i > start + MAX_WORDS / 2; i--) {
                if (sentenceStart[i]) {
                    end = i
                    break
                }
            }
        }
        chunks.push(words.slice(start, end).join(' '))
        if (end === words.length) break

        let next = end - OVERLAP_WORDS
        for (let i = next; i < end; i++) {
            if (sentenceStart[i]) {
                next = i
                break
            }
        }
        start = next
    }
    return chunks
}
