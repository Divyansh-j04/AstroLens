// Sentence embeddings in the browser: text -> 384 numbers, by the fine-tuned MiniLM (8-bit ONNX,
// ml/scripts/export_browser_models.py). Same tokenizer file as the Python model, read by
// @huggingface/tokenizers; the averaging and length-1 scaling are inside the model, so the output can
// be compared with the stored vectors by a plain dot product (cosine similarity).

import { sessionLoader } from './engine'

const DIR = '/models/minilm'
const MAX_TOKENS = 256 // MiniLM reads at most 256 word pieces, like the Python model

const loadSession = sessionLoader(`${DIR}/model.onnx`)
let tokenizerPromise = null

function loadTokenizer() {
  tokenizerPromise ??= Promise.all([
    import('@huggingface/tokenizers'),
    fetch(`${DIR}/tokenizer.json`).then((r) => r.json()),
    fetch(`${DIR}/tokenizer_config.json`).then((r) => r.json()),
  ])
    .then(([{ Tokenizer }, json, config]) => new Tokenizer(json, config))
    .catch((err) => {
      tokenizerPromise = null
      throw err
    })
  return tokenizerPromise
}

export const loadEmbedder = () => Promise.all([loadSession(), loadTokenizer()])

/** Keep the first 254 word pieces between the start and end markers, as the Python tokenizer does. */
const cut = (ids) => (ids.length > MAX_TOKENS ? [...ids.slice(0, MAX_TOKENS - 1), ids[ids.length - 1]] : ids)

/** One normalised vector (Float32Array of 384) for `text`. */
export async function embed(text) {
  const [{ ort, session }, tokenizer] = await loadEmbedder()
  const enc = tokenizer.encode(text, { return_token_type_ids: true })
  const tensor = (values) => {
    const v = cut(values)
    return new ort.Tensor('int64', BigInt64Array.from(v, BigInt), [1, v.length])
  }
  const { embedding } = await session.run({
    input_ids: tensor(enc.ids),
    attention_mask: tensor(enc.attention_mask),
    token_type_ids: tensor(enc.token_type_ids),
  })
  return embedding.data
}

/** Stored vectors from the export: <stem>.json (entries) + <stem>.bin (float32 rows). Loaded once. */
const vectorCache = new Map()
export function loadVectors(stem) {
  if (!vectorCache.has(stem)) {
    const promise = Promise.all([
      fetch(`/models/${stem}.json`).then((r) => r.json()),
      fetch(`/models/${stem}.bin`).then((r) => r.arrayBuffer()),
    ]).then(([meta, buffer]) => {
      const matrix = new Float32Array(buffer)
      if (matrix.length !== meta.count * meta.dim) throw new Error(`${stem}: vectors do not match the list`)
      return { ...meta, matrix }
    })
    promise.catch(() => vectorCache.delete(stem))
    vectorCache.set(stem, promise)
  }
  return vectorCache.get(stem)
}

/** Dot product of a query vector with every stored row: one cosine similarity per entry. */
export function similarities(query, { matrix, dim, count }) {
  const scores = new Float32Array(count)
  for (let r = 0; r < count; r++) {
    let s = 0
    const off = r * dim
    for (let i = 0; i < dim; i++) s += matrix[off + i] * query[i]
    scores[r] = s
  }
  return scores
}
