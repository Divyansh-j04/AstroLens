// Where the page's AI runs.
// - Browser mode (the default): photos and typed commands are handled on the visitor's own computer
//   (src/browser/), and the chat's answer comes from this site's own /api/chat function.
// - Server mode: when the page is built with VITE_API_URL (e.g. http://localhost:8000, or a demo
//   tunnel), everything goes to that FastAPI server instead, as before.
export const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')
export const USE_SERVER = API_URL !== ''

import { OBJECTS_BY_ID } from './objects'

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024 // must match MAX_UPLOAD_BYTES in backend/app/main.py
const TIMEOUT_MS = 90_000 // a sleeping free-tier server can take up to a minute to wake up
export const SLOW_AFTER_MS = 5_000 // after this, the page says the server may be waking up

/** An error whose message is safe to show to the user as it is. */
export class UploadError extends Error {}

/** Checks done in the browser before uploading, so an obviously bad file never leaves the page. */
export function checkFile(file) {
  if (!file.type.startsWith('image/')) throw new UploadError('That file is not an image. Please choose a JPEG, PNG or WebP photo.')
  if (file.size > MAX_UPLOAD_BYTES) throw new UploadError('That image is larger than 8 MB. Please choose a smaller photo.')
}

/** Classify a photo. Resolves to { top3, is_unknown, face_detected, threshold, known_classes, gradcam_png_base64, latency_ms };
 *  rejects with an UploadError carrying a plain message. */
export async function classifyImage(file) {
  checkFile(file)
  return USE_SERVER ? classifyOnServer(file) : classifyHere(file)
}

async function classifyHere(file) {
  let classify
  try {
    ;({ classifyInBrowser: classify } = await import('./browser/classifier'))
  } catch {
    throw new UploadError("Couldn't load the recogniser. Check your connection and try again.")
  }
  try {
    return await classify(file)
  } catch (err) {
    if (err?.name === 'EncodingError' || err?.name === 'InvalidStateError')
      throw new UploadError('The image could not be read; it may be damaged. Please try another photo.')
    throw new UploadError("Couldn't run the recogniser in this browser. Check your connection and try again.")
  }
}

/** POST /classify on the server. */
async function classifyOnServer(file) {
  const body = new FormData()
  body.append('file', file)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  let response
  try {
    response = await fetch(`${API_URL}/classify`, { method: 'POST', body, signal: controller.signal })
  } catch (err) {
    if (err.name === 'AbortError') throw new UploadError('The server took too long to answer. Please try again in a minute.')
    throw new UploadError("Can't reach the AstroLens server. Check your connection, or try again in a minute.")
  } finally {
    clearTimeout(timer)
  }
  if (!response.ok) {
    let detail = ''
    try {
      detail = (await response.json()).detail
    } catch {
      // not a JSON error body
    }
    if (response.status === 502 || response.status === 503 || response.status === 504)
      throw new UploadError(detail || 'The server is starting up. Please try again in a minute.')
    throw new UploadError(detail || `The server could not classify that image (error ${response.status}).`)
  }
  return response.json()
}

/** POST a JSON body and return the JSON answer, turning failures into plain-language UploadErrors. */
async function postJson(path, body, timeoutMs = 60_000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (err) {
    if (err.name === 'AbortError') throw new UploadError('The server took too long to answer. Please try again.')
    throw new UploadError("Can't reach the AstroLens server. Check your connection, or try again in a minute.")
  } finally {
    clearTimeout(timer)
  }
  if (!response.ok) {
    let detail = ''
    try {
      detail = (await response.json()).detail
    } catch {
      // not a JSON error body
    }
    throw new UploadError(typeof detail === 'string' && detail ? detail : `The server could not answer (error ${response.status}).`)
  }
  return response.json()
}

/** A chat answer from the collected texts, with numbered sources.
 *  Browser mode: the 5 closest paragraphs are found here, and /api/chat (this site's own function, which
 *  holds the language-model key) writes the answer from them. Server mode: the server does both. */
export async function askChat(message, objectId, history) {
  if (USE_SERVER) return postJson('/chat', { message, object_id: objectId ?? null, history }, 90_000)
  const start = performance.now()
  let hits
  try {
    const { searchInBrowser } = await import('./browser/search')
    const name = objectId ? OBJECTS_BY_ID[objectId]?.name : null // "how far is it?" -> "Mars: how far is it?"
    hits = await searchInBrowser(name ? `${name}: ${message}` : message, objectId)
  } catch {
    throw new UploadError("Couldn't load the chat's search. Check your connection and try again.")
  }
  const retrievalMs = Math.round((performance.now() - start) * 10) / 10
  const r = await postJson('/api/chat', { message, object_id: objectId ?? null, history, chunk_ids: hits.map((h) => h.id) }, 60_000)
  return {
    ...r,
    citations: r.citations.map((c, i) => ({ ...c, score: hits[i]?.score })),
    retrieval_ms: retrievalMs,
    latency_ms: Math.round(performance.now() - start),
  }
}

/** Typed text -> fly_to, clarify (two options) or chat. */
export async function navigateText(text) {
  if (USE_SERVER) return postJson('/navigate', { text }, 30_000)
  try {
    const { navigateInBrowser } = await import('./browser/navigator')
    return await navigateInBrowser(text)
  } catch {
    throw new UploadError("Couldn't load the command matcher. Check your connection and try again.")
  }
}
