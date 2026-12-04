// Chat search in the browser: find the 5 paragraphs closest in meaning to a question, as the server's
// backend/app/nlp/retriever.py does. The question becomes a MiniLM vector; its similarity with every
// paragraph's stored vector is one pass over the list. Paragraphs about the object on the open card
// get a small bonus (+0.10), so "how big is it?" on Mars prefers Mars texts.
// Only paragraph ids leave the browser; /api/chat looks up their text itself.

import { embed, loadEmbedder, loadVectors, similarities } from './embedder'

const CURRENT_OBJECT_BONUS = 0.1
const TOP_K = 5

export const loadSearch = () => Promise.all([loadEmbedder(), loadVectors('chunks')])

/** [{ id, object_id, score }] for the 5 best paragraphs, best first. */
export async function searchInBrowser(query, objectId = null) {
  const [, index] = await loadSearch()
  const scores = similarities(await embed(query), index)
  if (objectId) index.entries.forEach((e, r) => e.object_id === objectId && (scores[r] += CURRENT_OBJECT_BONUS))
  const order = Array.from(scores.keys()).sort((a, b) => scores[b] - scores[a] || a - b)
  return order.slice(0, TOP_K).map((r) => ({ ...index.entries[r], score: Math.round(scores[r] * 1000) / 1000 }))
}
