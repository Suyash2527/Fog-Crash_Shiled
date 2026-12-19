import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { writeFile } from 'node:fs/promises'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const { default: lighthouse } = await import(pathToFileURL(process.env.LIGHTHOUSE_PATH))
const { default: desktopConfig } = await import(new URL('./config/desktop-config.js', pathToFileURL(process.env.LIGHTHOUSE_PATH)))
const result = []
for (const preset of process.argv.includes('--desktop-only') ? ['desktop'] : ['desktop', 'mobile']) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--remote-debugging-port=9224'] })
  try {
    const run = await lighthouse('http://127.0.0.1:4173/', { port: 9224, onlyCategories: ['performance', 'accessibility'], output: 'json', logLevel: 'error' }, preset === 'desktop' ? desktopConfig : undefined)
    await writeFile(new URL(`../screenshots/lighthouse-${preset}.json`, import.meta.url), run.report)
    result.push({ preset, performance: run.lhr.categories.performance.score, accessibility: run.lhr.categories.accessibility.score, lcp: run.lhr.audits['largest-contentful-paint'].displayValue, cls: run.lhr.audits['cumulative-layout-shift'].displayValue })
  } finally { await browser.close() }
}
console.log(JSON.stringify(result))
