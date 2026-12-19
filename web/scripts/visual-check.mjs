// Run with PLAYWRIGHT_PATH pointing to an installed playwright package. No app dependency.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdir, writeFile } from 'node:fs/promises'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright')
const phase = process.argv[2] || 'after'
const base = process.env.QA_URL || 'http://127.0.0.1:5173'
const out = new URL(`../screenshots/${phase}/`, import.meta.url)
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const context = await browser.newContext()
const errors = []
const page = await context.newPage()
page.on('pageerror', e => errors.push(e.message))
page.on('console', m => { if (m.type() === 'error') errors.push(m.text().replace(/https?:[^\s]+/g, '[resource]')) })
page.on('requestfailed', r => console.log('Request failed:', r.url().split('?')[0], r.failure()?.errorText))
const command = async (verb, body = {}) => {
  const r = await fetch(`http://localhost:8787/${verb}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`${verb}: ${r.status}`)
  return r.json()
}
const capture = async (name, sizes) => {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(900)
    await page.screenshot({ path: fileURLToPath(new URL(`${name}-${width}x${height}.png`, out)), fullPage: false })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    if (overflow) errors.push(`Horizontal overflow: ${name} ${width}x${height}`)
  }
}
const sizes = [[1440, 900], [390, 844]]
await command('reset')
await command('speed', { x: 10 })
await page.goto(base)
await page.waitForTimeout(4000)
await page.getByRole('button', { name: 'Start scenario', exact: true }).click()
await page.waitForTimeout(1500)
await capture('control-clear', sizes)
await page.getByRole('button', { name: 'Show on map', exact: true }).first().waitFor({ timeout: 60000 })
await page.waitForTimeout(1200)
await command('pause')
await capture('control-danger', sizes)
await page.getByRole('button', { name: 'Show on map', exact: true }).first().click()
await capture('control-map-action', [[1440, 900]])
if (phase !== 'before') {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(base)
  await page.getByRole('button', { name: 'Show on map', exact: true }).first().click()
  await page.locator('.maplibregl-map').waitFor()
  await page.waitForTimeout(2000)
  await capture('control-map-action', [[390, 844]])
}
if (process.argv.includes('--control-only')) { await browser.close(); process.exit(0) }
await page.goto(`${base}/drive`)
await capture('drive-ready', [...sizes, [844, 390]])
await page.getByRole('button', { name: 'Start drive', exact: true }).click()
await command('resume')
await page.waitForFunction(() => document.querySelector('main')?.textContent.includes('Slow to'), { timeout: 60000 })
await page.waitForTimeout(1200)
await command('pause')
await capture('drive-danger', [...sizes, [844, 390]])
if (phase !== 'before') {
  if (await page.getByRole('navigation', { name: 'Pages' }).count()) errors.push('Driver navigation remains after starting')
  await page.getByRole('button', { name: 'हिन्दी', exact: true }).click()
  await command('resume')
  await page.waitForTimeout(1200)
  await command('pause')
  await capture('drive-hindi', [[390, 844], [844, 390]])
  await page.getByRole('button', { name: 'English', exact: true }).click()
  await command('resume')
  await page.getByText('DANGER · STOPPED TRAFFIC', { exact: true }).waitFor({ timeout: 120000 })
  await page.waitForTimeout(1200)
  await command('pause')
  await capture('drive-inside-zone', [...sizes, [844, 390]])
  await command('resume')
  await page.getByText('Road ahead is clear', { exact: true }).waitFor({ timeout: 120000 })
  await command('pause')
  await capture('drive-naturally-cleared', [[390, 844], [844, 390]])
}
await command('reset')
await capture('drive-cleared', [[390, 844], [844, 390]])
await page.goto(base)
await capture('control-cleared', sizes)
await page.goto(`${base}/story`)
await page.waitForTimeout(2500)
await capture('story-hero', sizes)
await page.getByRole('link', { name: 'Skip the drive', exact: true }).click()
await page.waitForTimeout(1500)
await capture('story-explanation', sizes)
if (phase !== 'before') {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await page.goto(`${base}/story`)
    await page.locator('.run--3d').waitFor({ timeout: 60000 })
    const start = await page.locator('.pin-spacer').evaluate(el => el.getBoundingClientRect().top + scrollY)
    for (const [label, progress] of [['fog', .3], ['truck', .5], ['warning', .95]]) {
      await page.evaluate(y => window.scrollTo(0, y), start + height * 5 * progress)
      await page.waitForTimeout(1200)
      await capture(`story-${label}`, [[width, height]])
    }
  }
  const reduced = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } })
  const rp = await reduced.newPage()
  await rp.goto(`${base}/story`)
  await rp.waitForTimeout(2000)
  if (await rp.locator('.pin-spacer').count()) errors.push('Reduced-motion story is scroll-pinned')
  if (await rp.locator('.run--3d').count()) errors.push('Reduced-motion story loaded 3D')
  await rp.getByRole('link', { name: 'Skip the drive', exact: true }).click()
  await rp.screenshot({ path: fileURLToPath(new URL('story-reduced-motion-390x844.png', out)) })
  await rp.goto(base)
  await rp.getByRole('link', { name: 'Skip to alerts', exact: true }).waitFor({ state: 'attached' })
  await rp.keyboard.press('Tab')
  const focused = await rp.evaluate(() => ({ text: document.activeElement?.textContent, outline: getComputedStyle(document.activeElement).outlineColor }))
  if (!focused.text?.includes('Skip to alerts') || focused.outline !== 'rgb(255, 210, 63)') errors.push(`Keyboard skip link or caution focus ring failed: ${JSON.stringify(focused)}`)
  await reduced.close()
}
await writeFile(new URL('checks.json', out), JSON.stringify({ errors }, null, 2))
console.log(JSON.stringify({ phase, errors }))
await browser.close()
