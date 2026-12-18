import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A fake browser speech engine: records what was said and whether anything was cut off.
function fakeSpeech() {
  const said: string[] = []
  let cancelled = 0
  let live: { text: string; onend?: () => void } | null = null
  const synth = {
    get speaking() { return live !== null },
    pending: false,
    getVoices: () => [],
    resume: () => {},
    pause: () => {},
    cancel: () => { if (live) cancelled++; live = null },
    speak: (u: { text: string; onend?: () => void }) => { said.push(u.text); live = u },
  }
  const finish = () => { const u = live; live = null; u?.onend?.() }
  return { synth, said, finish, cancelled: () => cancelled }
}

describe('speak never cuts a warning off halfway', () => {
  let s: ReturnType<typeof fakeSpeech>
  beforeEach(() => {
    vi.useFakeTimers()
    s = fakeSpeech()
    class U { text: string; lang = ''; voice = null; rate = 1; pitch = 1; onend?: () => void; onerror?: () => void; constructor(t: string) { this.text = t } }
    vi.stubGlobal('window', { speechSynthesis: s.synth, setTimeout, clearTimeout })
    vi.stubGlobal('SpeechSynthesisUtterance', U)
    vi.resetModules()
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('queues a new warning until the current one ends, keeping only the newest', async () => {
    const { speak } = await import('./voice')
    speak({ type: 'advisory', ts: 1, km: 1, visibility_m: 40, text: 'first' })
    vi.advanceTimersByTime(10)
    speak({ type: 'advisory', ts: 2, km: 1, visibility_m: 40, text: 'second' })
    speak({ type: 'advisory', ts: 3, km: 1, visibility_m: 40, text: 'third' })
    vi.advanceTimersByTime(500)
    expect(s.said).toEqual(['first'])
    expect(s.cancelled()).toBe(0)
    s.finish()
    vi.advanceTimersByTime(500)
    expect(s.said).toEqual(['first', 'third'])
  })

  it('interrupts only to say the driver is now inside the zone', async () => {
    const { speak } = await import('./voice')
    speak({ type: 'advisory', ts: 1, km: 1, visibility_m: 40, text: 'ahead' })
    vi.advanceTimersByTime(10)
    speak({ type: 'advisory', ts: 2, km: 1, visibility_m: 40, text: 'inside', inside: true })
    vi.advanceTimersByTime(500)
    expect(s.said).toEqual(['ahead', 'inside'])
  })
})
