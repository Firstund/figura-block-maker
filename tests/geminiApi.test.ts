import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_GEMINI_MODEL, generationConfig, geminiGenerate, GeminiHttpError, migrateGeminiModel, pickFlashModel } from '../src/lib/geminiApi'

const LIST = {
  models: [
    { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
    { name: 'models/gemini-3.9-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.9-flash-tts', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.9-flash-lite', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.9-flash-live', supportedGenerationMethods: ['bidiGenerateContent'] },
    { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] },
  ],
}
const ok = (text: string) => ({ candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text }] } }] })
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const GONE = { error: { code: 404, message: 'This model models/gemini-3.8-flash is no longer available to new users. Please update your code to use models/gemini-3.9-flash.' } }

afterEach(() => vi.unstubAllGlobals())

describe('Gemini 모델 이름', () => {
  it('기본 모델은 gemini-3.8-flash, 옛 값은 바꿈', () => {
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.8-flash')
    expect(migrateGeminiModel('gemini-2.5-flash')).toBe('gemini-3.8-flash')
    expect(migrateGeminiModel('models/gemini-2.5-pro')).toBe('gemini-3.8-flash')
    expect(migrateGeminiModel('gemini-2.0-flash')).toBe('gemini-3.8-flash')
    expect(migrateGeminiModel('gemini-1.5-flash')).toBe('gemini-3.8-flash')
    expect(migrateGeminiModel('')).toBe('gemini-3.8-flash')
    expect(migrateGeminiModel(undefined)).toBe('gemini-3.8-flash')
    expect(migrateGeminiModel('gemini-2.5-flash-lite')).toBe('gemini-2.5-flash-lite')
    expect(migrateGeminiModel('gemini-3.6-flash')).toBe('gemini-3.6-flash')
    expect(migrateGeminiModel('gemini-4-hydrogen')).toBe('gemini-4-hydrogen')
  })
  it('ListModels 에서 가장 새 Flash 고르기 (tts/image/live/lite 제외)', () => {
    expect(pickFlashModel(LIST.models)).toBe('gemini-3.9-flash')
    expect(pickFlashModel(LIST.models, ['gemini-3.9-flash'])).toBe('gemini-3.6-flash')
    expect(pickFlashModel(LIST.models.filter((m) => !/-flash$/.test(m.name)))).toBe('gemini-3.9-flash-lite')
    expect(pickFlashModel([])).toBeNull()
  })
  it('Gemini 3 은 temperature 빼고 thinkingLevel low', () => {
    expect(generationConfig('gemini-3.8-flash', { json: true, temperature: 0.3 })).toEqual({ responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'low' } })
    expect(generationConfig('gemini-4-hydrogen', { temperature: 0.3 })).toEqual({})
    expect(generationConfig('gemini-2.5-flash-lite', { temperature: 0.3 })).toEqual({ temperature: 0.3 })
  })
})

describe('geminiGenerate (fetch 모의)', () => {
  const body = { contents: [{ role: 'user', parts: [{ text: 'hi' }, { inline_data: { mime_type: 'image/png', data: 'AAAA' } }] }] }

  it('404 "no longer available" → ListModels → 최신 Flash 로 다시 시도 + 저장', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url.includes('/models?')) return res(200, LIST)
      if (url.includes('gemini-3.8-flash:generateContent')) return res(404, GONE)
      if (url.includes('gemini-3.9-flash:generateContent')) return res(200, ok('{"ok":true}'))
      return res(500, {})
    }))
    const changed: string[] = []
    const r = await geminiGenerate({ key: 'K', model: 'gemini-3.8-flash', body, json: true, onModelChange: (m) => changed.push(m) })
    expect(r.text).toBe('{"ok":true}')
    expect(r.model).toBe('gemini-3.9-flash')
    expect(changed).toEqual(['gemini-3.9-flash'])
    expect(calls.map((c) => c.url.replace('https://generativelanguage.googleapis.com/v1beta', ''))).toEqual([
      '/models/gemini-3.8-flash:generateContent',
      '/models?pageSize=1000',
      '/models/gemini-3.9-flash:generateContent',
    ])
    const sent = JSON.parse(String(calls[2].init!.body))
    expect(sent.contents[0].parts[1].inline_data).toEqual({ mime_type: 'image/png', data: 'AAAA' })
    expect(sent.generationConfig.responseMimeType).toBe('application/json')
    expect(sent.generationConfig.temperature).toBeUndefined()
    expect((calls[1].init!.headers as Record<string, string>)['x-goog-api-key']).toBe('K')
    expect((calls[2].init!.headers as Record<string, string>)['x-goog-api-key']).toBe('K')
  })

  it('저장된 옛 모델(gemini-2.5-flash)은 요청 전에 새 기본값으로', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (urls.push(url), res(200, ok('hello')))))
    const changed: string[] = []
    const r = await geminiGenerate({ key: 'K', model: 'gemini-2.5-flash', body, onModelChange: (m) => changed.push(m) })
    expect(r.text).toBe('hello')
    expect(urls[0]).toContain('/models/gemini-3.8-flash:generateContent')
    expect(changed).toEqual(['gemini-3.8-flash'])
  })

  it('429 는 다른 모델로 안 바꾸고 그대로 오류', async () => {
    const f = vi.fn(async () => res(429, { error: { message: 'quota' } }))
    vi.stubGlobal('fetch', f)
    await expect(geminiGenerate({ key: 'K', model: 'gemini-3.8-flash', body })).rejects.toMatchObject({ status: 429 })
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('ListModels 도 실패하면 원래 404 오류', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('/models?') ? res(403, { error: { message: 'denied' } }) : res(404, GONE))))
    const e = await geminiGenerate({ key: 'K', model: 'gemini-3.8-flash', body }).catch((x) => x)
    expect(e).toBeInstanceOf(GeminiHttpError)
    expect(e.status).toBe(404)
  })
})

describe('일러스트 자동 채우기 (fetch 모의)', () => {
  it('옛 모델 404 → 새 모델로 이미지 보내고 JSON 읽기', async () => {
    const { describeIllustration } = await import('../src/lib/gemini')
    const bodies: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/models?')) return res(200, LIST)
      bodies.push(JSON.parse(String(init!.body)))
      if (url.includes('gemini-3.9-flash:')) return res(200, ok('{"name":"Miru","hair":"silver hair","styles":["anime style"]}'))
      return res(404, GONE)
    }))
    let saved = ''
    const d = await describeIllustration('data:image/png;base64,QUJD', { geminiKey: 'K', geminiModel: 'gemini-3.8-flash' }, (m) => (saved = m))
    expect(d.name).toBe('Miru')
    expect(saved).toBe('gemini-3.9-flash')
    expect(bodies[1].contents[0].parts[1]).toEqual({ inline_data: { mime_type: 'image/png', data: 'QUJD' } })
  })
})
