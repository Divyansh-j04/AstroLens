/**
 * Browser check for the browser version: the AI parts run inside Microsoft Edge exactly as on the
 * live page, and their answers are compared with the Python server's.
 *
 *   classifier: every test photo (189) goes through src/browser/classifier.js (onnxruntime-web, the
 *               browser's own image decoding and resizing). Compared with PyTorch's answers from
 *               ml/results/classifier_reference.json: same top-1, accuracy, the "unknown" decision,
 *               probability differences, and times. Three heatmaps are saved for a look by eye.
 *
 *   navigate:   the 47 command phrases (ml/data/eval/commands.json) through src/browser/navigator.js
 *               (MiniLM 8-bit + spelling + the server's rules). Compared with the same rules run in
 *               Python on the same 8-bit model (ml/results/navigate_reference.json): same decision per
 *               phrase, and the number right (fly_to the expected object).
 *
 * Writes ml/results/browser_check.json (one key per part) and ml/results/browser_screens/.
 * Usage (from frontend/):  node scripts/check-browser.mjs classifier navigate
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = path.resolve(FRONTEND, '..')
const RESULTS = path.join(ROOT, 'ml', 'results')
const SHOTS = path.join(RESULTS, 'browser_screens')
const IMAGES = path.join(ROOT, 'ml', 'data', 'raw', 'images')
const PAGE_PORT = 5199
const HEATMAP_EXAMPLES = 3

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null
}

async function checkClassifier(page) {
  const reference = JSON.parse(await fs.readFile(path.join(RESULTS, 'classifier_reference.json'), 'utf8'))
  const classifier = JSON.parse(await fs.readFile(path.join(ROOT, 'backend', 'app', 'data', 'classifier.json'), 'utf8'))
  await page.route('**/testphoto/**', async (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname.replace('/testphoto/', ''))
    await route.fulfill({ status: 200, contentType: 'image/jpeg', body: await fs.readFile(path.join(IMAGES, rel)) })
  })
  const loadStart = Date.now()
  await page.evaluate(async () => {
    const m = await import('/src/browser/classifier.js')
    window.__clf = m
    await m.loadClassifier()
  })
  const loadMs = Date.now() - loadStart

  const rows = []
  for (const ref of reference) {
    const r = await page.evaluate(async (file) => {
      const blob = await (await fetch(`/testphoto/${file}`)).blob()
      const t0 = performance.now()
      const out = await window.__clf.classifyInBrowser(new File([blob], file.split('/')[1], { type: 'image/jpeg' }))
      return { top1: out.top3[0].id, prob: out.top3[0].prob, unknown: out.is_unknown, model_ms: out.latency_ms,
               total_ms: performance.now() - t0, heatmap: out.gradcam_png_base64 }
    }, ref.file)
    rows.push({ ...ref, browser: r })
  }

  await fs.mkdir(SHOTS, { recursive: true })
  const examples = ['saturn', 'jupiter', 'crab_nebula'].map((c) => rows.find((r) => r.label === c && r.browser.top1 === c)).filter(Boolean)
  for (const row of examples.slice(0, HEATMAP_EXAMPLES)) {
    await fs.writeFile(path.join(SHOTS, `heatmap_${row.label}.png`), Buffer.from(row.browser.heatmap, 'base64'))
  }

  const n = rows.length
  const same = rows.filter((r) => r.browser.top1 === r.top1)
  const disagreements = rows.filter((r) => r.browser.top1 !== r.top1)
    .map((r) => ({ file: r.file, label: r.label, pytorch: `${r.top1} ${r.prob}`, browser: `${r.browser.top1} ${r.browser.prob}` }))
  const unknownSame = rows.filter((r) => (r.prob < classifier.threshold) === r.browser.unknown).length
  const diffs = same.map((r) => Math.abs(r.prob - r.browser.prob))
  return {
    test_photos: n,
    same_top1_as_pytorch: `${same.length} of ${n}`,
    top1_accuracy_pytorch: +(rows.filter((r) => r.top1 === r.label).length / n).toFixed(4),
    top1_accuracy_browser: +(rows.filter((r) => r.browser.top1 === r.label).length / n).toFixed(4),
    same_unknown_decision: `${unknownSame} of ${n}`,
    top1_probability_difference_median: +median(diffs).toFixed(4),
    top1_probability_difference_max: +Math.max(...diffs).toFixed(4),
    disagreements,
    model_load_ms: loadMs,
    model_ms_median: +median(rows.map((r) => r.browser.model_ms)).toFixed(1),
    photo_to_answer_ms_median: +median(rows.map((r) => r.browser.total_ms)).toFixed(1),
    heatmap_examples: `ml/results/browser_screens/heatmap_*.png (${HEATMAP_EXAMPLES})`,
    browser: 'Microsoft Edge (headless), onnxruntime-web wasm, 1 thread',
  }
}

async function checkNavigate(page) {
  const reference = JSON.parse(await fs.readFile(path.join(RESULTS, 'navigate_reference.json'), 'utf8'))
  const loadStart = Date.now()
  await page.evaluate(async () => {
    window.__nav = await import('/src/browser/navigator.js')
    await window.__nav.loadNavigator()
  })
  const loadMs = Date.now() - loadStart
  const rows = []
  for (const ref of reference) {
    const r = await page.evaluate((text) => window.__nav.navigateInBrowser(text), ref.text)
    rows.push({ ref, r, correct: r.intent === 'fly_to' && r.object_id === ref.expect })
  }
  const differ = rows.filter(({ ref, r }) => ref.intent !== r.intent || ref.object_id !== r.object_id)
  const scoreDiffs = rows.map(({ ref, r }) => Math.abs(ref.score - r.score))
  const byType = {}
  for (const { ref, correct } of rows) byType[ref.type] = (byType[ref.type] ?? 0) + (correct ? 1 : 0)
  return {
    phrases: rows.length,
    correct_browser: `${rows.filter((x) => x.correct).length} of ${rows.length}`,
    correct_python_8bit: `${reference.filter((x) => x.correct).length} of ${reference.length}`,
    correct_by_type: byType,
    same_decision_as_python: `${rows.length - differ.length} of ${rows.length}`,
    differences: differ.map(({ ref, r }) => ({ text: ref.text, python: `${ref.intent} ${ref.object_id}`, browser: `${r.intent} ${r.object_id}` })),
    top_score_difference_max: +Math.max(...scoreDiffs).toFixed(4),
    model_load_ms: loadMs,
    ms_median: +median(rows.map(({ r }) => r.latency_ms)).toFixed(1),
  }
}

async function main() {
  const parts = process.argv.slice(2)
  if (!parts.length || parts.some((p) => !['classifier', 'navigate'].includes(p))) {
    console.error('usage: node scripts/check-browser.mjs [classifier] [navigate]')
    process.exit(2)
  }
  delete process.env.VITE_API_URL // browser mode
  const { createServer } = await import('vite')
  const server = await createServer({ root: FRONTEND, server: { port: PAGE_PORT, strictPort: true }, logLevel: 'warn' })
  await server.listen()
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const errors = []
  const outFile = path.join(RESULTS, 'browser_check.json')
  const results = JSON.parse(await fs.readFile(outFile, 'utf8').catch(() => '{}'))
  try {
    const page = await browser.newPage()
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.goto(`http://localhost:${PAGE_PORT}/?app`)
    if (parts.includes('classifier')) results.classifier = { ...(await checkClassifier(page)), console_errors: errors.length }
    if (parts.includes('navigate')) results.navigate = { ...(await checkNavigate(page)), console_errors: errors.length }
  } finally {
    await browser.close()
    await server.close()
  }
  results.checked = new Date().toISOString().slice(0, 10)
  await fs.writeFile(outFile, JSON.stringify(results, null, 2) + '\n')
  for (const p of parts) console.log(p, JSON.stringify(results[p], null, 2))
  if (errors.length) console.log('console errors:', errors.slice(0, 5))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
