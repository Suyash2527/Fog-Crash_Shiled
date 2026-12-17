// Speaking advisories. On AWS the message carries a Polly (Kajal) mp3; locally the browser's own
// speech synthesis reads the same text. Browsers only allow audio after a tap, hence unlock().
import type { DriverMsg } from '../realtime/feed'

let audio: HTMLAudioElement | null = null

export function unlockAudio() {
  audio = audio ?? new Audio()
  // A silent play inside the tap handler unlocks later plays on iOS and Chrome.
  audio.src = 'data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4LjI5LjEwMAAAAAAAAAAAAAAA'
  audio.play().catch(() => {})
  if ('speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(''))
}

export function pickVoice(voices: SpeechSynthesisVoice[], lang: 'en' | 'hi'): SpeechSynthesisVoice | undefined {
  const want = lang === 'hi' ? ['hi-IN', 'hi'] : ['en-IN', 'en-GB', 'en']
  for (const w of want) {
    const v = voices.find((x) => x.lang.toLowerCase().startsWith(w.toLowerCase()))
    if (v) return v
  }
  return undefined
}

export function speak(msg: DriverMsg) {
  if (!msg.text) return
  if (msg.audio_url && audio) {
    audio.src = msg.audio_url
    audio.play().catch(() => speakLocally(msg))
    return
  }
  speakLocally(msg)
}

function speakLocally(msg: DriverMsg) {
  if (!('speechSynthesis' in window) || !msg.text) return
  const u = new SpeechSynthesisUtterance(msg.text)
  const lang = msg.lang ?? 'en'
  u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'
  const v = pickVoice(window.speechSynthesis.getVoices(), lang)
  if (v) u.voice = v
  u.rate = 1
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(u)
}

export function buzz(inside: boolean) {
  navigator.vibrate?.(inside ? [300, 120, 300, 120, 300] : [200, 100, 200])
}
