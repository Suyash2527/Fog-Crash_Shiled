import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { writeFile } from 'node:fs/promises'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const page = await browser.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))
const report = { errors, chapters: [], frames: null, focus: null }
const out = new URL('../screenshots/after/', import.meta.url)
for (const [width, height] of [[1440, 900], [390, 844]]) {
  await page.setViewportSize({ width, height })
  await page.goto('http://127.0.0.1:5173/story')
  await page.locator('.run--3d').waitFor({ timeout: 60000 })
  await page.waitForTimeout(1200)
  const start = await page.locator('.pin-spacer').evaluate(el => el.getBoundingClientRect().top + scrollY)
  for (const [label, progress] of [['fog', .3], ['truck', .5], ['warning', .95]]) {
    await page.evaluate(y => window.scrollTo({ top: y, behavior: 'instant' }), start + height * 5 * progress)
    await page.waitForTimeout(1800)
    const title = await page.locator('.chapters__live .chapter__title').innerText()
    report.chapters.push({ width, label, title, scroll: await page.evaluate(() => scrollY) })
    await page.screenshot({ path: fileURLToPath(new URL(`story-${label}-${width}x${height}.png`, out)) })
  }
}
await page.setViewportSize({ width: 1440, height: 900 })
await page.goto('http://127.0.0.1:5173/story')
await page.locator('.run--3d').waitFor({ timeout: 60000 })
await page.waitForTimeout(1500)
const start = await page.locator('.pin-spacer').evaluate(el => el.getBoundingClientRect().top + scrollY)
report.frames = await page.evaluate(async start => {
  const gaps = []
  let previous = performance.now()
  const begun = previous
  await new Promise(resolve => {
    function tick(now) {
      gaps.push(now - previous); previous = now
      window.scrollTo(0, start + Math.min(1, (now - begun) / 5000) * innerHeight * 5)
      if (now - begun < 5000) requestAnimationFrame(tick); else resolve()
    }
    requestAnimationFrame(tick)
  })
  gaps.sort((a, b) => a - b)
  return { medianMs: gaps[Math.floor(gaps.length / 2)], p95Ms: gaps[Math.floor(gaps.length * .95)], samples: gaps.length, note: 'Headless Chrome on this machine; not a physical mid-range laptop benchmark.' }
}, start)
await page.emulateMedia({ reducedMotion: 'reduce' })
await page.goto('http://127.0.0.1:5173/story')
await page.waitForTimeout(1800)
if (await page.locator('.pin-spacer').count()) errors.push('Reduced-motion story pinned')
await page.goto('http://127.0.0.1:5173/')
await page.getByRole('link', { name: 'Skip to alerts', exact: true }).waitFor({ state: 'attached' })
await page.keyboard.press('Tab')
report.focus = await page.evaluate(() => ({ text: document.activeElement?.textContent, outline: getComputedStyle(document.activeElement).outlineColor }))
console.log(JSON.stringify(report))
await writeFile(new URL('story-checks.json', out), JSON.stringify(report, null, 2))
await browser.close()
