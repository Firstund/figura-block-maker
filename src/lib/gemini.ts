// (선택) Gemini로 일러스트 보고 캐릭터 정보 자동 채우기 — 키는 이 브라우저 localStorage 에만 저장
import type { CharInfo } from './prompt'

const KEY = 'figura-block-maker-settings'
export interface AISettings {
  geminiKey: string
  geminiModel: string
}
export function loadSettings(): AISettings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return { geminiKey: s.geminiKey ?? '', geminiModel: s.geminiModel || 'gemini-2.5-flash' }
  } catch {
    return { geminiKey: '', geminiModel: 'gemini-2.5-flash' }
  }
}
export function saveSettings(s: AISettings) {
  localStorage.setItem(KEY, JSON.stringify(s))
}

const SYSTEM = `You look at a character illustration and describe it for a 3D generator (Tripo).
Return ONLY JSON with English comma-separated tag strings:
{"name": "", "kind": "girl|boy|woman|man|robot|animal character, anthropomorphic|monster|mascot character",
 "hair": "e.g. long silver hair, twin tails, straight bangs", "eyes": "e.g. red", "outfit": "e.g. black sailor uniform, pleated skirt, knee socks, loafers",
 "colors": "main colors e.g. black, white, red", "accessories": "e.g. cat ear headband, red ribbon",
 "extra": "other visible features e.g. fox tail, wings (or empty)",
 "body": "normal proportions|chibi, 3 heads tall, big head|2 heads tall, super deformed|tall, slim|stocky, sturdy build",
 "styles": ["anime style" ...], "notes_ko": "Korean: 1-3 short tips about things that may be hard to model (thin parts, floating parts, asymmetric details)"}
Keep each field short (max ~12 tags). Do not describe the pose or background.`

export async function describeIllustration(dataUrl: string, s: AISettings): Promise<Partial<CharInfo> & { notes_ko?: string }> {
  if (!s.geminiKey) throw new Error('Gemini API 키를 먼저 넣어 주세요.')
  const [head, data] = dataUrl.split(',')
  const mime = head.match(/data:(.*?);/)?.[1] ?? 'image/jpeg'
  const body = {
    system_instruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: [{ text: 'Describe this character.' }, { inline_data: { mime_type: mime, data } }] }],
    generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(s.geminiModel)}:generateContent`
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': s.geminiKey }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) {
    const msg = j?.error?.message ?? r.statusText
    if (r.status === 429) throw new Error('Gemini 무료 사용량을 다 썼어요. 잠시 뒤 다시 해 보세요.')
    if (r.status === 400 && /API key/i.test(msg)) throw new Error('Gemini API 키가 올바르지 않아요.')
    throw new Error(`Gemini 오류 (${r.status}): ${msg}`)
  }
  const text = (j?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('')
  return parseDescription(text)
}

export function parseDescription(text: string): Partial<CharInfo> & { notes_ko?: string } {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) throw new Error('Gemini 답을 읽지 못했어요.')
  const o = JSON.parse(m[0])
  const str = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) ? v.join(', ') : '')
  const out: Partial<CharInfo> & { notes_ko?: string } = {}
  for (const k of ['name', 'kind', 'hair', 'eyes', 'outfit', 'colors', 'accessories', 'extra', 'body'] as const) if (o[k]) out[k] = str(o[k])
  if (Array.isArray(o.styles)) out.styles = o.styles.filter((x: unknown) => typeof x === 'string')
  if (o.notes_ko) out.notes_ko = str(o.notes_ko)
  return out
}
