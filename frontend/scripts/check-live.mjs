/**
 * Live check of the deployed browser version: drives the public page in Microsoft Edge (playwright-core).
 *   1. A Saturn test photo -> classified in the browser, flies to Saturn, Saturn's card.
 *   2. A portrait the classifier alone takes for a planet (ml/results/face_check.json) -> the face message.
 *      Its screenshot (live_screens/person.jpg) shows a real person, so it is kept out of git.
 *   2b. A cat photo -> the unknown message.
 *   3. Typed command "take me to the red planet" -> flies to Mars.
 *   4. Chat: the first suggested question for Mars -> an answer with numbered sources (Vercel function + Groq).
 *   5. Chat: an off-topic question -> refused.
 *   5b. Typed "pluto" (not an AstroLens object) -> no flight; it is asked in the chat instead.
 *   6. Key check: every response the browser receives from the site is searched for GROQ_API_KEY from
 *      .env (the key itself is never printed or written). Also lists which /api/ addresses were called.
 * Uses 2 Groq requests. Photos come from ml/data/raw (not committed), as in check-phase3.mjs.
 *
 * Writes ml/results/live_check.json and ml/results/live_screens/.
 * Usage (from frontend/):  node scripts/check-live.mjs [https://astrolens-rho.vercel.app]
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const FRONTEND = fileURLToPath(new URL('..', import.meta.url))
const ROOT = path.resolve(FRONTEND, '..')
const RESULTS = path.join(ROOT, 'ml', 'results')
const SHOTS = path.join(RESULTS, 'live_screens')
const RAW = path.join(ROOT, 'ml', 'data', 'raw')
const SITE = (process.argv[2] ?? 'https://astrolens-rho.vercel.app').replace(/\/$/, '')

async function pickPhotos() {
  const split = (await fs.readFile(path.join(ROOT, 'ml', 'data', 'split.csv'), 'utf8')).split(/\r?\n/)
  const header = split[0].split(',')
  const rows = split.slice(1).filter(Boolean).map((l) => Object.fromEntries(l.split(',').map((v, i) => [header[i], v])))
  const saturn = rows.find((r) => r.class === 'saturn' && r.split === 'test' && r.view === 'whole')
  const manifest = await fs.readFile(path.join(ROOT, 'ml', 'data', 'manifest.csv'), 'utf8')
  const cat = manifest.match(/^(unknown_[0-9a-f]+\.jpg),Featured pictures of cats,/m)
  const faces = JSON.parse(await fs.readFile(path.join(RESULTS, 'face_check.json'), 'utf8'))
  const person = faces.people.accepted_before.find((p) => p.face >= faces.face_threshold)
  return { saturn: path.join(RAW, 'images', 'saturn', saturn.file), cat: path.join(RAW, 'unknown', cat[1]),
    person: path.join(RAW, person.file), personAsClassifierAlone: `${person.top1} ${person.prob}` }
}

async function readKey() {
  const env = await fs.readFile(path.join(ROOT, '.env'), 'utf8')
  const key = env.match(/^GROQ_API_KEY=(.*)$/m)?.[1].trim().replace(/^["']|["']$/g, '')
  if (!key) throw new Error('GROQ_API_KEY is not in .env, so the key check cannot run')
  return Buffer.from(key)
}

async function main() {
  const key = await readKey()
  const photos = await pickPhotos()
  await fs.mkdir(SHOTS, { recursive: true })
  const result = { script: 'frontend/scripts/check-live.mjs', site: SITE, checked: new Date().toISOString().slice(0, 10) }

  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] })
  const consoleErrors = []
  const scans = [] // one promise per response: does its body contain the key?
  const apiCalls = []
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.on('pageerror', (e) => consoleErrors.push(String(e)))
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()))
    page.on('request', (r) => new URL(r.url()).pathname.startsWith('/api/') && apiCalls.push(`${r.method()} ${new URL(r.url()).pathname}`))
    page.on('response', (r) => {
      if (!r.url().startsWith(SITE)) return
      scans.push(r.body().then((b) => ({ url: new URL(r.url()).pathname, bytes: b.length, leak: b.includes(key) }), () => ({ url: new URL(r.url()).pathname, unreadable: true })))
    })

    const t0 = Date.now()
    await page.goto(`${SITE}/?app`)
    await page.waitForSelector('[data-testid=loading-screen][data-done=true]', { state: 'attached', timeout: 120000 })
    result.page_load_ms = Date.now() - t0
    await page.waitForTimeout(800)

    // The live build has no debug hooks (window.astrolens is dev-only), so every wait reads the page itself.
    const card = () => page.locator('[data-testid=card-name]').first().innerText().catch(() => '')
    const waitForCard = async (name) => {
      const t = Date.now()
      await page.waitForFunction((n) => document.querySelector('[data-testid=card-name]')?.textContent.trim() === n, name, { timeout: 120000 }).catch(() => {})
      await page.waitForTimeout(1500) // flight and panel slide-in
      return Date.now() - t
    }

    // 1. Saturn photo (the first upload also downloads the classifier, so its time includes that)
    const t1 = Date.now()
    await page.setInputFiles('[data-testid=upload-input]', photos.saturn)
    await waitForCard('Saturn')
    result.photo_saturn = { card: await card(), first_upload_to_card_ms: Date.now() - t1 }
    result.photo_saturn.pass = result.photo_saturn.card === 'Saturn'
    await page.screenshot({ path: path.join(SHOTS, 'saturn.jpg'), type: 'jpeg', quality: 75 })

    // 2. Portrait (before the cat, so later screenshots show the cat's thumbnail, not a person's face)
    const t2b = Date.now()
    await page.setInputFiles('[data-testid=upload-input]', photos.person)
    const faceShown = await page.waitForSelector('[data-testid=face-message]', { state: 'visible', timeout: 60000 }).then(() => true, () => false)
    result.photo_person = { classifier_alone_said: photos.personAsClassifierAlone, face_message_shown: faceShown,
      stayed_unknown: await page.locator('[data-testid=unknown-card]').isVisible(), ms: Date.now() - t2b }
    result.photo_person.pass = faceShown && result.photo_person.stayed_unknown
    await page.waitForTimeout(800)
    await page.screenshot({ path: path.join(SHOTS, 'person.jpg'), type: 'jpeg', quality: 75 })

    // 2b. Cat photo
    const t2 = Date.now()
    await page.setInputFiles('[data-testid=upload-input]', photos.cat)
    const unknownShown = await page.waitForSelector('[data-testid=unknown-card]', { state: 'visible', timeout: 60000 }).then(() => true, () => false)
    result.photo_cat = { unknown_shown: unknownShown, ms: Date.now() - t2 }
    result.photo_cat.pass = unknownShown
    await page.waitForTimeout(800)
    await page.screenshot({ path: path.join(SHOTS, 'cat.jpg'), type: 'jpeg', quality: 75 })

    // 3. Typed command
    await page.fill('[data-testid=command-input]', 'take me to the red planet')
    const t3 = Date.now()
    await page.click('[data-testid=command-go]')
    await waitForCard('Mars')
    result.command = { text: 'take me to the red planet', card: await card(), ms_to_card: Date.now() - t3 }
    result.command.pass = result.command.card === 'Mars'

    // 4 and 5. Chat
    const waitForAnswer = async (n) => {
      const t = Date.now()
      await page.waitForFunction(
        (count) => document.querySelectorAll('[data-testid=chat-answer]').length >= count && !document.querySelector('[data-typing=true]'),
        n,
        { timeout: 120000 },
      )
      await page.waitForTimeout(300)
      const last = page.locator('[data-testid=chat-answer]').nth(n - 1)
      return {
        ms: Date.now() - t,
        answer: await last.locator('p').first().innerText(),
        refused: (await last.getAttribute('data-refused')) === 'true',
        sources: await last.locator('[data-testid=chat-sources] li').count(),
      }
    }
    await page.click('text=Chat more')
    await page.waitForSelector('[data-testid=question-chips] button', { timeout: 15000 })
    const chip = await page.locator('[data-testid=question-chips] button').first().innerText()
    await page.locator('[data-testid=question-chips] button').first().click()
    result.chat = { question: chip, ...(await waitForAnswer(1)) }
    result.chat.pass = !result.chat.refused && result.chat.sources > 0 // citations show as number badges, not [n] text
    await page.screenshot({ path: path.join(SHOTS, 'mars_chat.jpg'), type: 'jpeg', quality: 75 })

    const offTopic = 'Who won the 2022 football World Cup?'
    await page.fill('[data-testid=chat-input]', offTopic)
    await page.click('[data-testid=chat-send]')
    result.chat_off_topic = { question: offTopic, ...(await waitForAnswer(2)) }
    result.chat_off_topic.pass = result.chat_off_topic.refused

    // 5b. A thing AstroLens lacks: "pluto" must not fly anywhere (it used to go to Neptune); it is asked in the chat.
    const heading = () => page.locator('[data-testid=chat-panel] h2').first().innerText()
    const before = await heading()
    await page.fill('[data-testid=command-input]', 'pluto')
    await page.click('[data-testid=command-go]')
    result.command_not_included = { text: 'pluto', ...(await waitForAnswer(3)), chat_heading_before: before, chat_heading_after: await heading() }
    result.command_not_included.pass = result.command_not_included.chat_heading_after === before && !/neptune/i.test(result.command_not_included.chat_heading_after)
  } finally {
    await browser.close()
  }

  const all = await Promise.all(scans)
  for (const r of all.filter((x) => x.unreadable)) { // bodies the browser hook could not hand over: download them here
    const b = Buffer.from(await (await fetch(SITE + r.url)).arrayBuffer())
    Object.assign(r, { bytes: b.length, leak: b.includes(key) })
  }
  const scanned = all.filter((r) => r.bytes !== undefined)
  result.key_check = {
    responses_scanned: scanned.length,
    megabytes_scanned: Math.round(scanned.reduce((s, r) => s + r.bytes, 0) / 1e5) / 10,
    responses_with_key: scanned.filter((r) => r.leak).map((r) => r.url),
    downloaded_separately: all.filter((r) => r.unreadable).map((r) => r.url), // the browser hook could not hand these over
    api_calls: [...new Set(apiCalls)],
  }
  result.key_check.pass = scanned.length > 0 && result.key_check.responses_with_key.length === 0
  result.console_errors = consoleErrors.slice(0, 5)
  const checks = ['photo_saturn', 'photo_cat', 'photo_person', 'command', 'chat', 'chat_off_topic', 'command_not_included', 'key_check']
  result.passed = `${checks.filter((c) => result[c]?.pass).length}/${checks.length}`

  await fs.writeFile(path.join(RESULTS, 'live_check.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result, null, 2))
  if (!checks.every((c) => result[c]?.pass)) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
