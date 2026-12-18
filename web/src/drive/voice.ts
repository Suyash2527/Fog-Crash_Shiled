// Speaking advisories. On AWS the message carries a Polly (Kajal) mp3; locally the browser's own
// speech synthesis reads the same text. Every warning starts with a short two-tone chime so the
// driver's ear turns to it before the words begin. Browsers only allow audio after a tap, hence
// unlockAudio() inside the Start button.
import type { DriverMsg } from '../realtime/feed'

let audio: HTMLAudioElement | null = null
let ctx: AudioContext | null = null
let muted = false

export function setMuted(m: boolean) {
  muted = m
  if (m) {
    pending = null
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    audio?.pause()
    current = null
    busyUntil = 0
  }
}

export function unlockAudio() {
  audio = audio ?? new Audio()
  // A silent play inside the tap handler unlocks later plays on iOS and Chrome.
  audio.src = 'data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4LjI5LjEwMAAAAAAAAAAAAAAA'
  audio.play().catch(() => {})
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (AC) ctx = ctx ?? new AC()
  void ctx?.resume()
  if ('speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(''))
}

/** Neural and online voices sound like a person; the old offline ones sound like a robot. */
const NATURAL = /natural|neural|online|google|premium|enhanced|swara|neerja|kajal|heera|madhur|prabhat/i

export function pickVoice(voices: SpeechSynthesisVoice[], lang: 'en' | 'hi'): SpeechSynthesisVoice | undefined {
  const want = lang === 'hi' ? ['hi-IN', 'hi'] : ['en-IN', 'en-GB', 'en']
  for (const w of want) {
    const all = voices.filter((x) => x.lang.toLowerCase().replace('_', '-').startsWith(w.toLowerCase()))
    const v = all.find((x) => NATURAL.test(x.name)) ?? all[0]
    if (v) return v
  }
  return undefined
}

/** Two rising tones for "ahead", three urgent ones for "you are in it". About half a second. */
export function chime(inside: boolean): number {
  if (!ctx || muted) return 0
  const tones = inside ? [880, 880, 880] : [660, 990]
  const step = inside ? 0.16 : 0.2
  const t0 = ctx.currentTime + 0.02
  tones.forEach((f, i) => {
    const o = ctx!.createOscillator()
    const g = ctx!.createGain()
    o.type = 'sine'
    o.frequency.value = f
    const t = t0 + i * step
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.35, t + 0.015)
    g.gain.exponentialRampToValueAtTime(0.001, t + step * 0.95)
    o.connect(g).connect(ctx!.destination)
    o.start(t)
    o.stop(t + step)
  })
  return (tones.length * step + 0.08) * 1000
}

// One warning is always heard to the end. Advisories can arrive faster than a sentence takes to say
// (zones change, the demo runs at 10x), and cancelling mid-sentence is what made the voice break.
// So: never cut a sentence off, except to announce that the driver is now inside the zone; keep only
// the newest waiting sentence; and hold a reference to the utterance so Chrome does not drop it.
let current: SpeechSynthesisUtterance | null = null
let currentUrgent = false
let busyUntil = 0 // covers the mp3 path and the chime
let pending: { msg: DriverMsg; urgent: boolean } | null = null

function isBusy(): boolean {
  return Date.now() < busyUntil || (('speechSynthesis' in window) && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) || current !== null
}

function done() {
  current = null
  currentUrgent = false
  busyUntil = 0
  const next = pending
  pending = null
  if (next) window.setTimeout(() => say(next.msg, next.urgent), 250)
}

export function speak(msg: DriverMsg) {
  if (!msg.text || muted) return
  const urgent = !!msg.inside
  if (isBusy() && !(urgent && !currentUrgent)) {
    pending = { msg, urgent } // the newest waiting warning replaces an older one
    return
  }
  say(msg, urgent)
}

function say(msg: DriverMsg, urgent: boolean) {
  if (muted || !msg.text) return
  if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  audio?.pause()
  currentUrgent = urgent
  const wait = chime(urgent)
  busyUntil = Date.now() + wait + 400
  window.setTimeout(() => {
    if (muted) return done()
    if (msg.audio_url && audio) {
      audio.src = msg.audio_url
      audio.onended = done
      audio.play().catch(() => speakText(msg.text!, msg.lang ?? 'en', done))
      busyUntil = Date.now() + 15000 // until onended
      return
    }
    speakText(msg.text!, msg.lang ?? 'en', done)
  }, wait)
}

export function speakText(text: string, lang: 'en' | 'hi', onDone?: () => void) {
  if (!('speechSynthesis' in window) || muted) return onDone?.()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'
  const v = pickVoice(window.speechSynthesis.getVoices(), lang)
  if (v) u.voice = v
  u.rate = 0.95 // a touch slower than default: heard over road noise, understood the first time
  u.pitch = 1
  let finished = false
  const end = () => {
    if (finished) return
    finished = true
    window.clearTimeout(keepAlive)
    onDone?.()
  }
  u.onend = end
  u.onerror = end
  current = u
  window.speechSynthesis.resume() // Chrome can be left paused after a tab switch
  window.speechSynthesis.speak(u)
  // Some browsers never fire onend; free the voice after the longest this sentence could take.
  const keepAlive = window.setTimeout(end, 3000 + text.length * 110)
}

/** What the start screen's "Test voice" button plays, so the driver sets the volume before driving. */
export function testVoice(lang: 'en' | 'hi') {
  const text = lang === 'hi' ? 'आवाज़ ठीक है। कोहरे में आगे रुका ट्रैफ़िक होने पर हम आपको बताएँगे।' : 'Voice check. We will tell you when traffic stops ahead in fog.'
  if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  const wait = chime(false)
  window.setTimeout(() => speakText(text, lang, () => (current = null)), wait)
}

export function buzz(inside: boolean) {
  if (muted) return
  navigator.vibrate?.(inside ? [300, 120, 300, 120, 300] : [200, 100, 200])
}
