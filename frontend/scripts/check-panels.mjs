/**
 * Randomised check: the Objects drawer and the glass panel (and their side tabs) never overlap on
 * screen, whatever the user clicks and in whatever order, including while the panels slide.
 *
 * Plays several seeded random sequences of real user actions (Objects tab, picking an object in the
 * drawer, closing it, Show card, collapsing the panel, Chat more, Escape, Home, clicking a name tag
 * in the scene, uploading a photo, True distances, the distance chips, starting and leaving the
 * Journey, waiting). After each action it samples the screen every 50 ms for 1.2 s and records any
 * overlap between: the drawer, the panel (only the part actually on screen), the Objects tab and the
 * panel's "Show card" tab. Any overlap is reported with the exact sequence of actions that led to it,
 * so it can be replayed. The server's /classify and /chat answers are faked in the browser.
 *
 * Writes ml/results/panels_check.json. Usage (from frontend/):  node scripts/check-panels.mjs [runs] [steps]
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const FRONTEND = fileURLToPath(new URL('..', import.meta.url))
const ROOT = path.resolve(FRONTEND, '..')
const RESULTS = path.join(ROOT, 'ml', 'results')
const PAGE_PORT = 5213
const RUNS = Number(process.argv[2] ?? 6)
const STEPS = Number(process.argv[3] ?? 30)
const PHOTO = path.join(RESULTS, 'gradcam', 'gradcam_examples.png')
const HEATMAP_B64 = (await fs.readFile(PHOTO)).toString('base64')
const FAKE_CLASSIFY = {
  top3: [
    { id: 'saturn', name: 'Saturn', prob: 0.78 },
    { id: 'jupiter', name: 'Jupiter', prob: 0.12 },
    { id: 'uranus', name: 'Uranus', prob: 0.05 },
  ],
  is_unknown: false,
  threshold: 0.46,
  known_classes: 14,
  gradcam_png_base64: HEATMAP_B64,
  latency_ms: 300,
}
const FAKE_CHAT = { answer: 'Saturn has rings made mostly of ice [1].', refused: false, citations: [{ n: 1, title: 'Saturn', url: 'https://science.nasa.gov/saturn', section: 'Rings', object_id: 'saturn', snippet: '…', score: 0.7, cited: true }], retrieval_ms: 10, llm_ms: 100, latency_ms: 110 }

/** Seeded random numbers, so a failing run can be replayed exactly. */
function rng(seed) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

// What is on the right edge, and which of it overlaps on screen right now.
const sample = (page) =>
  page.evaluate(() => {
    const onScreen = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      const box = { l: Math.max(0, r.left), r: Math.min(innerWidth, r.right), t: Math.max(0, r.top), b: Math.min(innerHeight, r.bottom) }
      const style = getComputedStyle(el)
      // only what can be seen: on screen, not hidden, not fully transparent
      return box.r - box.l > 2 && box.b - box.t > 2 && style.visibility !== 'hidden' && Number(style.opacity) > 0.05 ? box : null
    }
    const pieces = {
      drawer: onScreen(document.querySelector('[data-testid=object-browser]')),
      panel: onScreen(document.querySelector('[data-testid=glass-panel]')),
      objectsTab: onScreen(document.querySelector('[data-testid=browser-tab]')),
      panelTab: onScreen(document.querySelector('[data-testid=panel-tab]')),
    }
    const out = []
    const keys = Object.keys(pieces).filter((k) => pieces[k])
    for (let i = 0; i < keys.length; i++)
      for (let j = i + 1; j < keys.length; j++) {
        const a = pieces[keys[i]], b = pieces[keys[j]]
        const w = Math.min(a.r, b.r) - Math.max(a.l, b.l)
        const h = Math.min(a.b, b.b) - Math.max(a.t, b.t)
        if (w > 4 && h > 4) out.push(`${keys[i]} x ${keys[j]} (${Math.round(w)}x${Math.round(h)} px)`)
      }
    const s = window.astrolens.store.getState()
    return { overlaps: out, state: { browserOpen: s.browserOpen, panelOpen: s.panelOpen, panelPending: s.panelPending, panelView: s.panelView, object: s.currentObjectId, flying: s.isFlying } }
  })

const visible = async (page, sel) => {
  const el = await page.$(sel)
  return el ? el.isVisible() : false
}

/** The actions a user can take; each returns a short description, or null if it was not possible now. */
const ACTIONS = {
  async objectsTab(page) {
    if (!(await visible(page, '[data-testid=browser-tab]'))) return null
    await page.click('[data-testid=browser-tab]', { timeout: 2000 })
    return 'click Objects tab'
  },
  async drawerPick(page, rand) {
    const items = await page.$$('[data-testid=object-browser] li button')
    if (!items.length) return null
    const item = items[Math.floor(rand() * Math.min(items.length, 14))]
    const name = (await item.innerText()).split('\n')[0]
    await item.click({ timeout: 2000 })
    return `pick "${name}" in the drawer`
  },
  async drawerClose(page) {
    if (!(await visible(page, '[aria-label="Close object list"]'))) return null
    await page.click('[aria-label="Close object list"]', { timeout: 2000 })
    return 'close the drawer (x)'
  },
  async showCard(page) {
    if (!(await visible(page, '[data-testid=panel-tab]'))) return null
    await page.click('[data-testid=panel-tab]', { timeout: 2000 })
    return 'click the panel tab (Show card / chat / result)'
  },
  async collapse(page) {
    if (!(await visible(page, '[aria-label="Collapse panel"]'))) return null
    const box = await page.locator('[aria-label="Collapse panel"]').boundingBox()
    if (!box || box.x > 1440 || box.x < 0) return null
    await page.click('[aria-label="Collapse panel"]', { timeout: 2000 })
    return 'collapse the panel (>)'
  },
  async chatMore(page) {
    const b = page.locator('[data-testid=brief-card] button', { hasText: 'Chat more' })
    if (!(await b.count()) || !(await b.isVisible())) return null
    const box = await b.boundingBox()
    if (!box || box.x > 1440) return null
    await b.click({ timeout: 2000 })
    return 'click Chat more'
  },
  async escape(page) {
    await page.keyboard.press('Escape')
    return 'press Escape'
  },
  async home(page) {
    if (!(await visible(page, '[data-testid=home-button]'))) return null
    await page.click('[data-testid=home-button]', { timeout: 2000 })
    return 'click Home'
  },
  async sceneLabel(page, rand) {
    const labels = await page.$$('button[class*="bg-black/40"][class*="opacity-100"]')
    const ok = []
    for (const l of labels) {
      const b = await l.boundingBox()
      if (b && b.x > 0 && b.x < 1000 && b.y > 80 && b.y < 820) ok.push(l)
    }
    if (!ok.length) return null
    const l = ok[Math.floor(rand() * ok.length)]
    const name = await l.innerText()
    await l.click({ timeout: 2000 }).catch(() => null)
    return `click the "${name}" name tag in the scene`
  },
  async upload(page) {
    if (!(await page.$('[data-testid=upload-input]'))) return null
    await page.setInputFiles('[data-testid=upload-input]', PHOTO)
    return 'upload a photo (fake answer: Saturn 78%)'
  },
  async trueToggle(page) {
    const t = page.locator('[data-testid=true-scale-toggle]')
    if (!(await t.count()) || (await t.isDisabled())) return null
    await t.click({ timeout: 2000 })
    return 'switch True distances'
  },
  async chip(page, rand) {
    const chips = await page.$$('[data-testid^=scale-mark-]')
    if (!chips.length) return null
    const c = chips[Math.floor(rand() * chips.length)]
    if (await c.isDisabled()) return null
    const name = await c.innerText()
    await c.click({ timeout: 2000 })
    return `click the "${name}" distance chip`
  },
  async journey(page) {
    if (!(await visible(page, '[data-testid=journey-button]'))) return null
    await page.click('[data-testid=journey-button]', { timeout: 2000 })
    await page.waitForSelector('[data-testid=journey][data-arrived=true]', { timeout: 20000 }).catch(() => null)
    await page.click('[data-testid=journey-exit]', { timeout: 2000 })
    return 'start the Journey, then Exit'
  },
  async ask(page) {
    if (!(await visible(page, '[data-testid=chat-input]'))) return null
    await page.fill('[data-testid=chat-input]', 'What are the rings made of?')
    await page.click('[data-testid=chat-send]', { timeout: 2000 })
    return 'ask a question in the chat'
  },
  async wait(page) {
    await page.waitForTimeout(1500)
    return 'wait 1.5 s'
  },
}
const NAMES = Object.keys(ACTIONS)

async function main() {
  process.env.VITE_API_URL ??= 'http://localhost:8000' // server mode: this check fakes the server's answers
  const { createServer } = await import('vite')
  const server = await createServer({ root: FRONTEND, server: { port: PAGE_PORT, strictPort: true }, logLevel: 'warn' })
  await server.listen()
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] })
  const result = { script: 'frontend/scripts/check-panels.mjs', date: new Date().toISOString().slice(0, 10), runs: RUNS, steps_per_run: STEPS, failures: [] }
  let actionsDone = 0
  let samples = 0

  try {
    for (let run = 0; run < RUNS; run++) {
      const seed = 1000 + run
      const rand = rng(seed)
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      await page.route('**/classify', async (r) => {
        await new Promise((x) => setTimeout(x, 600))
        await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FAKE_CLASSIFY) })
      })
      await page.route('**/chat', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FAKE_CHAT) }))
      await page.goto(`http://localhost:${PAGE_PORT}/?app`)
      await page.waitForSelector('[data-testid=loading-screen][data-done=true]', { state: 'attached', timeout: 60000 })
      await page.waitForTimeout(800)
      const history = []
      for (let step = 0; step < STEPS; step++) {
        // pick an action that is possible right now (a few tries)
        let did = null
        for (let tries = 0; tries < 6 && !did; tries++) {
          const name = NAMES[Math.floor(rand() * NAMES.length)]
          did = await ACTIONS[name](page, rand).catch(() => null)
        }
        if (!did) continue
        history.push(did)
        actionsDone++
        for (let t = 0; t < 24; t++) {
          const s = await sample(page)
          samples++
          if (s.overlaps.length) {
            result.failures.push({ seed, after_ms: t * 50, actions: [...history], overlaps: s.overlaps, state: s.state })
            break
          }
          await page.waitForTimeout(50)
        }
        if (result.failures.length && result.failures.at(-1).seed === seed && result.failures.at(-1).actions.length === history.length) break // one failure per run
      }
      await page.close()
    }
  } finally {
    await browser.close()
    await server.close()
  }
  result.actions_played = actionsDone
  result.screen_samples = samples
  result.passed = result.failures.length === 0
  await fs.writeFile(path.join(RESULTS, 'panels_check.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify({ actions: actionsDone, samples, failures: result.failures }, null, 1))
  console.log(result.passed ? 'PASSED' : 'FAILED')
  process.exit(result.passed ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
