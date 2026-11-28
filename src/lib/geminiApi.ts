// Gemini REST (generateContent) 공통 도우미 — figura-block-maker / song-maker 에 같은 파일이 있어요.
// 모델 이름은 ai.google.dev/gemini-api/docs/models (2026-11 기준) 확인:
//   gemini-3.8-flash = 현재 Flash 추천. gemini-2.5-flash 는 새 사용자에게 막힘(404).

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'

/** 설정 화면 목록 (직접 입력도 가능) */
export const GEMINI_MODEL_CHOICES: { id: string; label: string }[] = [
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash (추천)' },
  { id: 'gemini-3.6-flash', label: 'gemini-3.6-flash' },
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (가볍고 빠름)' },
  { id: 'gemini-flash-latest', label: 'gemini-flash-latest (항상 최신 Flash)' },
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen' },
]

/** 새 사용자에게 막혔거나 꺼진 모델 → 저장된 값이면 기본값으로 바꿔요 */
const RETIRED = /^(models\/)?gemini-(1\.|2\.0-|2\.5-(flash|pro)$|2\.5-flash-preview|2\.5-pro-preview|3-pro-preview$|3\.1-flash-lite-preview$|exp|pro$)/

export function migrateGeminiModel(model: string | undefined | null): string {
  const m = (model ?? '').trim().replace(/^models\//, '')
  if (!m || RETIRED.test(m)) return DEFAULT_GEMINI_MODEL
  return m
}

export interface ListedModel {
  name: string
  supportedGenerationMethods?: string[]
}

function version(id: string): number[] {
  const m = id.match(/^gemini-(\d+(?:\.\d+)*)/)
  return m ? m[1].split('.').map(Number) : [0]
}
function cmpVer(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** ListModels 결과에서 generateContent 되는 가장 새 Flash 모델 고르기 */
export function pickFlashModel(models: ListedModel[], exclude: string[] = []): string | null {
  const ids = models
    .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((id) => !exclude.includes(id) && !RETIRED.test(id))
    .filter((id) => /^gemini-\d/.test(id) && /flash/.test(id))
    .filter((id) => !/(tts|image|live|audio|embedding|transcribe|robotics|omni|banana|thinking|exp)/.test(id))
  const rank = (id: string) => (/^gemini-[\d.]+-flash$/.test(id) ? 3 : /^gemini-[\d.]+-flash-lite$/.test(id) ? 2 : /preview/.test(id) ? 0 : 1)
  ids.sort((a, b) => rank(b) - rank(a) || cmpVer(version(b), version(a)))
  return ids[0] ?? null
}

/** 모델에 맞는 generationConfig (Gemini 3 이상은 temperature 대신 thinkingLevel) */
export function generationConfig(model: string, opts: { json?: boolean; temperature?: number } = {}): Record<string, unknown> {
  const v = version(model)[0]
  const cfg: Record<string, unknown> = {}
  if (opts.json) cfg.responseMimeType = 'application/json'
  if (v >= 3 || /latest/.test(model)) {
    if (v === 3) cfg.thinkingConfig = { thinkingLevel: 'low' }
  } else if (opts.temperature !== undefined) cfg.temperature = opts.temperature
  return cfg
}

const BASE = 'https://generativelanguage.googleapis.com/v1beta'

export async function listModels(key: string, signal?: AbortSignal): Promise<ListedModel[]> {
  const out: ListedModel[] = []
  let page = ''
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${BASE}/models?pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, { headers: { 'x-goog-api-key': key }, signal })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new GeminiHttpError(r.status, j?.error?.message ?? r.statusText)
    out.push(...(j.models ?? []))
    page = j.nextPageToken
    if (!page) break
  }
  return out
}

export class GeminiHttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** 모델이 없거나(404) 더 이상 못 쓰는 경우 */
export function isModelGone(status: number, msg: string): boolean {
  return status === 404 || /no longer available|not found|is not supported for generateContent|deprecated|has been shut ?down/i.test(msg)
}

export interface GenerateArgs {
  key: string
  model: string
  /** generationConfig 를 뺀 요청 본문 (contents, system_instruction …) */
  body: Record<string, unknown>
  json?: boolean
  temperature?: number
  signal?: AbortSignal
  /** 자동으로 다른 모델로 바꿨을 때 (설정에 저장하세요) */
  onModelChange?: (model: string) => void
}

/** generateContent 호출. 모델이 막혔으면 ListModels 로 최신 Flash 를 찾아 한 번 다시 시도. */
export async function geminiGenerate(a: GenerateArgs): Promise<{ text: string; model: string; raw: unknown }> {
  const call = async (model: string) => {
    const r = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': a.key },
      body: JSON.stringify({ ...a.body, generationConfig: generationConfig(model, { json: a.json, temperature: a.temperature }) }),
      signal: a.signal,
    })
    const j = await r.json().catch(() => ({}))
    return { r, j }
  }
  let model = migrateGeminiModel(a.model)
  if (model !== a.model.trim()) a.onModelChange?.(model)
  let { r, j } = await call(model)
  if (!r.ok && isModelGone(r.status, j?.error?.message ?? '')) {
    let next: string | null = null
    try {
      next = pickFlashModel(await listModels(a.key, a.signal), [model])
    } catch {
      next = model === DEFAULT_GEMINI_MODEL ? null : DEFAULT_GEMINI_MODEL
    }
    if (next && next !== model) {
      ;({ r, j } = await call(next))
      if (r.ok) {
        model = next
        a.onModelChange?.(next)
      }
    }
  }
  if (!r.ok) throw new GeminiHttpError(r.status, j?.error?.message ?? r.statusText)
  const parts: { text?: string; thought?: boolean }[] = j?.candidates?.[0]?.content?.parts ?? []
  const text = parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('')
  return { text, model, raw: j }
}
