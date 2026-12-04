// POST /api/chat: the one part of the browser version that runs on a server (a Vercel function).
// It holds the Groq key, which must never reach the browser, and writes the chat's answer.
//
// The browser sends: { message, object_id, history, chunk_ids }. chunk_ids are the 5 paragraphs its
// own search found (src/browser/search.js). Only ids are accepted, never text: the paragraphs are looked
// up here (_chat_data.json, built by ml/scripts/export_browser_models.py --part search), so the key can
// only be used to answer from AstroLens's own sources.
//
// Same rules and prompt as the Python server (backend/app/nlp/chat.py): answer only from the numbered
// sources, cite them as [1], [2], say "I don't know from my sources." otherwise.
// Rate limits (per visitor per minute and per day, and for everyone per day) are counted in memory,
// so each running copy of the function counts separately; Groq's own limits are the final ceiling.

import { readFileSync } from 'node:fs'

const DATA = JSON.parse(readFileSync(new URL('./_chat_data.json', import.meta.url), 'utf8'))

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
const DEFAULT_MODEL = 'openai/gpt-oss-20b'
const REFUSAL = "I don't know from my sources."
const HISTORY_TURNS = 4
const HISTORY_CHARS = 2000 // each earlier message is cut to this before it goes to Groq (whose allowance is per token)
const MAX_BODY_BYTES = 100_000
const MAX_RETRY_WAIT_S = 8 // when Groq is busy, wait at most this long before the one retry
const SYSTEM_RULES = `You are AstroLens, a friendly astronomy guide inside a 3D space explorer.
Answer the user's question using ONLY the numbered sources in their message.
Rules:
1. After every sentence that states a fact, put the number of the source it came from in square brackets, like [1] or [2][4].
2. If the sources do not contain the answer, reply exactly: I don't know from my sources.
   Do not use outside knowledge, even if you know the answer.
3. Keep it short: 2 to 4 sentences in plain English for a curious beginner. Give numbers with their units.
4. {focus}`

const env = (name, fallback) => process.env[name]?.trim() || fallback
const limits = () => ({
  perMinute: Number(env('CHAT_PER_MINUTE', 6)),
  perDay: Number(env('CHAT_PER_DAY', 60)),
  globalPerDay: Number(env('CHAT_GLOBAL_PER_DAY', 900)), // under Groq's 1,000 requests a day
})

// ---- rate limits (same rules as backend/app/ratelimit.py) ----
const counts = { day: -1, recent: new Map(), today: new Map(), total: 0 }
export function resetLimits() {
  Object.assign(counts, { day: -1, recent: new Map(), today: new Map(), total: 0 })
}
function checkLimit(visitor, now = Date.now() / 1000) {
  const { perMinute, perDay, globalPerDay } = limits()
  const day = Math.floor(now / 86400)
  if (day !== counts.day) Object.assign(counts, { day, recent: new Map(), today: new Map(), total: 0 })
  const untilMidnight = Math.max(1, Math.ceil(86400 - (now % 86400)))
  if (counts.total >= globalPerDay)
    return { ok: false, retry: untilMidnight, message: 'The chat has answered as many questions as it can today. Please come back tomorrow; photos and typed commands still work.' }
  if ((counts.today.get(visitor) ?? 0) >= perDay)
    return { ok: false, retry: untilMidnight, message: `You have asked ${perDay} questions today, the daily limit. Please come back tomorrow.` }
  const recent = (counts.recent.get(visitor) ?? []).filter((t) => now - t < 60)
  if (recent.length >= perMinute) {
    const wait = Math.max(1, Math.ceil(60 - (now - recent[0])))
    counts.recent.set(visitor, recent)
    return { ok: false, retry: wait, message: `You're asking quickly. Please wait ${wait} seconds and try again.` }
  }
  counts.recent.set(visitor, [...recent, now])
  counts.today.set(visitor, (counts.today.get(visitor) ?? 0) + 1)
  counts.total += 1
  return { ok: true }
}

// ---- helpers ----
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } })
const fail = (status, detail, headers) => json(status, { detail }, headers)

/** Only this site may call the function: the browser's Origin must be this host (or a listed dev address). */
function originAllowed(request) {
  const origin = request.headers.get('origin')
  if (!origin) return false
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  const extra = env('ALLOWED_ORIGINS', '').split(',').map((s) => s.trim()).filter(Boolean)
  try {
    return new URL(origin).host === host || extra.includes(origin)
  } catch {
    return false
  }
}

/** The visitor's address: Vercel puts the browser's address first in X-Forwarded-For (it overwrites the header). */
const visitorOf = (request) => request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown'

/** Check the request body; returns { value } or { error }. */
function validate(body) {
  if (!body || typeof body !== 'object') return { error: 'The request was not understood.' }
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (!message || message.length > 500) return { error: 'Please ask a question of 1 to 500 characters.' }
  const objectId = body.object_id ?? null
  if (objectId !== null && !(typeof objectId === 'string' && objectId in DATA.objects)) return { error: `Unknown object '${objectId}'.` }
  const history = body.history ?? []
  if (!Array.isArray(history) || history.length > 20) return { error: 'The conversation history was not understood.' }
  for (const t of history) {
    if (!t || !['user', 'assistant'].includes(t.role) || typeof t.content !== 'string' || t.content.length > 4000)
      return { error: 'The conversation history was not understood.' }
  }
  const ids = body.chunk_ids
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 5 || new Set(ids).size !== ids.length ||
      ids.some((id) => typeof id !== 'string' || !Object.hasOwn(DATA.chunks, id)))
    return { error: 'The sources were not understood. Please reload the page and try again.' }
  return { value: { message, objectId, history, chunks: ids.map((id) => DATA.chunks[id]) } }
}

function buildMessages({ message, objectId, history, chunks }) {
  const name = objectId ? DATA.objects[objectId] : null
  const focus = name ? `The user is looking at ${name}. Words like "it" or "this" mean ${name}.` : 'The user has not picked an object.'
  const sources = chunks.map((c, i) => `[${i + 1}] ${c.title} - ${c.section}\n${c.text}`).join('\n\n')
  return [
    { role: 'system', content: SYSTEM_RULES.replace('{focus}', focus) },
    ...history.slice(-HISTORY_TURNS).map((t) => ({ role: t.role, content: t.content.slice(0, HISTORY_CHARS) })),
    { role: 'user', content: `Sources:\n\n${sources}\n\nQuestion: ${message}` },
  ]
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Ask Groq; if it is busy (429), wait (at most 8 s) and try once more. Returns { text } or { busy } / { error }. */
async function callGroq(messages) {
  const key = env('GROQ_API_KEY', '')
  if (!key) return { error: 'The chat is not set up on the server (no language model key).' }
  const body = JSON.stringify({ model: env('GROQ_MODEL', DEFAULT_MODEL), messages, temperature: 0.2, max_tokens: 800, reasoning_effort: 'low' })
  for (let attempt = 0; attempt < 2; attempt++) {
    let response
    try {
      response = await fetch(GROQ_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(30_000),
      })
    } catch {
      return { error: 'The language model did not answer. Please try again in a moment.' }
    }
    if (response.status === 429) {
      const wait = Number(response.headers.get('retry-after')) || 2
      if (attempt === 0 && wait <= MAX_RETRY_WAIT_S) {
        await sleep(wait * 1000)
        continue
      }
      return { busy: true }
    }
    if (!response.ok) return { error: 'The language model did not answer. Please try again in a moment.' }
    const data = await response.json().catch(() => null)
    return { text: (data?.choices?.[0]?.message?.content ?? '').trim() }
  }
  return { busy: true }
}

export async function POST(request) {
  const start = Date.now()
  if (!originAllowed(request)) return fail(403, 'This chat only answers the AstroLens page.')
  const raw = await request.text()
  if (raw.length > MAX_BODY_BYTES) return fail(413, 'That request is too large.')
  let body
  try {
    body = JSON.parse(raw)
  } catch {
    return fail(400, 'The request was not understood.')
  }
  const { value, error } = validate(body)
  if (error) return fail(400, error)
  const verdict = checkLimit(visitorOf(request))
  if (!verdict.ok) return fail(429, verdict.message, { 'Retry-After': String(verdict.retry) })

  const llmStart = Date.now()
  const reply = await callGroq(buildMessages(value))
  const llmMs = Date.now() - llmStart
  if (reply.busy) return fail(503, 'The guide is busy right now. Please try again in a few seconds.', { 'Retry-After': '5' })
  if (reply.error) return fail(503, reply.error)

  const answer = reply.text || REFUSAL
  const refused = answer.toLowerCase().includes(REFUSAL.toLowerCase().replace(/\.$/, ''))
  const used = refused ? new Set() : new Set([...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))
  const citations = value.chunks.map((c, i) => ({
    n: i + 1, title: c.title, url: c.url, section: c.section, object_id: c.object_id,
    snippet: c.text.slice(0, 240), cited: used.has(i + 1),
  }))
  console.log(`chat: ${value.objectId ?? '-'} | refused=${refused} | model ${llmMs} ms`) // never the question itself
  return json(200, { answer, refused, citations, llm_ms: llmMs, latency_ms: Date.now() - start })
}
