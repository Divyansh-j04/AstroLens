// Typed commands in the browser ("take me to the red planet" -> Mars). The same rules as the server's
// backend/app/nlp/navigator.py, step for step:
// 1. Remove command words at the start ("take me to", "fly to", "show me", ...).
// 2. Score every name and nickname from objects.json: MiniLM similarity (meaning), or spelling
//    similarity (difflib's ratio, for typos like "jupitr") if that is higher; keep each object's best.
//    A single word ("pluto", "jupitr", "M42") is scored by spelling only: names of different planets mean
//    almost the same to MiniLM, so an object AstroLens lacks (Pluto) would otherwise go to Neptune.
// 3. A question goes to the chat; a clear winner (>= 0.60 and 0.05 ahead of the next) is flown to;
//    a weaker or tied match (>= 0.45) asks which of two objects was meant; anything else is a chat question.
//    A single word uses the stricter spelling thresholds (0.75 to fly, 0.60 to ask).
// Returns the same answer shape as the server's POST /navigate.

import { OBJECTS } from '../objects'
import { embed, loadEmbedder, loadVectors, similarities } from './embedder'
import { ratio } from './spelling'

const FLY_THRESHOLD = 0.6
const ASK_THRESHOLD = 0.45
const MARGIN = 0.05
const SPELL_FLY_THRESHOLD = 0.75
const SPELL_ASK_THRESHOLD = 0.6

const COMMAND_WORDS = new RegExp(
  "^(please\\s+|can you\\s+|could you\\s+|i want to\\s+|let'?s\\s+)*" +
    '(take me to|take me|fly me to|fly to|go to|go|show me|show|navigate to|travel to|visit|find|open|zoom (in )?(to|on)|jump to)\\s+',
  'i',
)
const QUESTION_START =
  /^(what|why|how|when|who|which|whose|is|are|was|were|does|do|did|can|could|would|will|tell me|explain|describe)\b/i

export const clean = (text) => text.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').replace(COMMAND_WORDS, '').trim()
export const isQuestion = (text) => text.trim().endsWith('?') || QUESTION_START.test(text.trim())
const withoutThe = (s) => s.toLowerCase().replace(/^the /, '')
const round3 = (x) => Math.round(x * 1000) / 1000

let tablePromise = null

/** Every name and nickname with its vector: the stored ones from the export, any missing ones embedded now. */
function aliasTable() {
  tablePromise ??= (async () => {
    const stored = await loadVectors('aliases')
    const index = new Map(stored.entries.map((e, r) => [`${e.id}\n${e.text}`, r]))
    const rows = OBJECTS.flatMap((o) => [o.name, ...(o.aliases ?? [])].map((text) => ({ id: o.id, text })))
    const matrix = new Float32Array(rows.length * stored.dim)
    for (const [r, row] of rows.entries()) {
      const at = index.get(`${row.id}\n${row.text}`)
      const vector = at === undefined ? await embed(row.text) : stored.matrix.subarray(at * stored.dim, (at + 1) * stored.dim)
      matrix.set(vector, r * stored.dim)
    }
    return { rows, vectors: { matrix, dim: stored.dim, count: rows.length } }
  })().catch((err) => {
    tablePromise = null
    throw err
  })
  return tablePromise
}

export const loadNavigator = () => Promise.all([loadEmbedder(), aliasTable()])

/** Objects ordered by their best name/nickname score, best first (by spelling alone with spellingOnly). */
async function rank(text, spellingOnly) {
  const { rows, vectors } = await aliasTable()
  const scores = spellingOnly ? null : similarities(await embed(text), vectors)
  const best = new Map()
  rows.forEach((row, r) => {
    const spelt = ratio(withoutThe(text), withoutThe(row.text))
    const score = spellingOnly ? spelt : Math.max(scores[r], spelt)
    best.set(row.id, Math.max(best.get(row.id) ?? -1, score))
  })
  return [...best.entries()].sort((a, b) => b[1] - a[1])
}

/** { intent: fly_to | clarify | chat, object_id, score, needs_clarification, candidates, latency_ms } */
export async function navigateInBrowser(text) {
  await loadNavigator()
  const start = performance.now()
  const target = clean(text) || text
  const oneWord = target.split(' ').length === 1 && !isQuestion(text)
  const [fly, ask] = oneWord ? [SPELL_FLY_THRESHOLD, SPELL_ASK_THRESHOLD] : [FLY_THRESHOLD, ASK_THRESHOLD]
  const ranked = await rank(target, oneWord)
  const [[topId, top], [, second]] = ranked
  const names = Object.fromEntries(OBJECTS.map((o) => [o.id, o.name]))
  const candidates = ranked.slice(0, 3).map(([id, s]) => ({ id, name: names[id], score: round3(s) }))
  let result
  if (isQuestion(text)) result = { intent: 'chat', object_id: top >= FLY_THRESHOLD ? topId : null, candidates }
  else if (top >= fly && top - second >= MARGIN) result = { intent: 'fly_to', object_id: topId, candidates }
  else if (top >= ask) result = { intent: 'clarify', object_id: null, candidates: candidates.slice(0, 2) }
  else result = { intent: 'chat', object_id: null, candidates }
  return {
    ...result,
    score: round3(top),
    needs_clarification: result.intent === 'clarify',
    latency_ms: Math.round((performance.now() - start) * 10) / 10,
  }
}
