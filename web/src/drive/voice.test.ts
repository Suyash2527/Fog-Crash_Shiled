import { describe, expect, it } from 'vitest'
import { pickVoice } from './voice'

const v = (lang: string) => ({ lang, name: lang }) as SpeechSynthesisVoice

describe('pickVoice', () => {
  it('prefers Indian English, then any English', () => {
    expect(pickVoice([v('en-US'), v('en-IN')], 'en')?.lang).toBe('en-IN')
    expect(pickVoice([v('fr-FR'), v('en-US')], 'en')?.lang).toBe('en-US')
  })
  it('finds Hindi or gives up', () => {
    expect(pickVoice([v('en-IN'), v('hi-IN')], 'hi')?.lang).toBe('hi-IN')
    expect(pickVoice([v('en-IN')], 'hi')).toBeUndefined()
  })
})

describe('pickVoice prefers natural voices', () => {
  it('takes a neural voice over an older one in the same language', () => {
    const voices = [{ lang: 'en-IN', name: 'Microsoft Ravi' }, { lang: 'en-IN', name: 'Microsoft Neerja Online (Natural)' }] as SpeechSynthesisVoice[]
    expect(pickVoice(voices, 'en')?.name).toContain('Natural')
  })
})
