import { describe, expect, it } from 'vitest'
import { analyze, cleanImage, scaleConsistency, type RGBAImage } from '../src/lib/imagecheck'
import { buildImageGenInstruction, buildPrompt, EMPTY_CHAR } from '../src/lib/prompt'
import { parseDescription } from '../src/lib/gemini'

/** 배경 위에 사람 모양(머리+몸+팔+다리) 그리기 */
function figure(w: number, h: number, opts: { bg?: number[] | 'noise' | 'transparent'; top?: number; bottom?: number; armsOut?: boolean } = {}): RGBAImage {
  const data = new Uint8ClampedArray(w * h * 4)
  const bg = opts.bg ?? [255, 255, 255]
  for (let i = 0; i < w * h; i++) {
    if (bg === 'transparent') data.set([0, 0, 0, 0], i * 4)
    else if (bg === 'noise') data.set([(i * 97) % 256, (i * 31) % 256, (i * 57) % 256, 255], i * 4)
    else data.set([...bg, 255], i * 4)
  }
  const top = opts.top ?? Math.round(h * 0.1)
  const bottom = opts.bottom ?? Math.round(h * 0.9)
  const H = bottom - top
  const cx = w / 2
  const rect = (x0: number, y0: number, x1: number, y1: number, c: number[]) => {
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(h, Math.round(y1)); y++)
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(w, Math.round(x1)); x++) data.set([...c, 255], (y * w + x) * 4)
  }
  const u = H / 32
  rect(cx - 4 * u, top, cx + 4 * u, top + 8 * u, [240, 200, 170])
  rect(cx - 4 * u, top + 8 * u, cx + 4 * u, top + 20 * u, [40, 60, 200])
  const ao = opts.armsOut ? 2 * u : 0
  rect(cx - 8 * u - ao, top + 8 * u, cx - 4 * u - ao, top + 20 * u, [200, 40, 40])
  rect(cx + 4 * u + ao, top + 8 * u, cx + 8 * u + ao, top + 20 * u, [200, 40, 40])
  rect(cx - 4 * u, top + 20 * u, cx - 0.5 * u, bottom, [30, 30, 30])
  rect(cx + 0.5 * u, top + 20 * u, cx + 4 * u, bottom, [30, 30, 30])
  return { width: w, height: h, data }
}

describe('이미지 자동 검사', () => {
  it('흰 배경 + 전신: 배경 OK, 잘림 없음, 해상도 OK', () => {
    const a = analyze(figure(600, 800, { armsOut: true }), 'front')
    expect(a.bg).toBe('solid')
    expect(a.items.find((i) => i.key === 'crop')?.level).toBe('ok')
    expect(a.items.find((i) => i.key === 'res')?.level).toBe('ok')
    expect(a.fill).toBeGreaterThan(0.75)
    expect(a.fill).toBeLessThan(0.85)
  })
  it('투명 배경 인식', () => {
    expect(analyze(figure(512, 512, { bg: 'transparent' }), 'front').bg).toBe('transparent')
  })
  it('복잡한 배경 경고', () => {
    const a = analyze(figure(512, 512, { bg: 'noise' }), 'front')
    expect(a.bg).toBe('busy')
    expect(a.items.find((i) => i.key === 'bg')?.level).toBe('warn')
  })
  it('발이 잘린 그림 → 잘림 경고', () => {
    const a = analyze(figure(400, 600, { bottom: 600 }), 'front')
    expect(a.items.find((i) => i.key === 'crop')?.level).toBe('bad')
  })
  it('저해상도 경고', () => {
    expect(analyze(figure(200, 300), 'front').items.find((i) => i.key === 'res')?.level).toBe('bad')
    expect(analyze(figure(300, 400), 'front').items.find((i) => i.key === 'res')?.level).toBe('warn')
  })
  it('크기가 다른 정면/후면 → 경고, 정리 후엔 같은 크기', () => {
    const big = figure(512, 512)
    const small = figure(512, 512, { top: 180, bottom: 400 })
    const s1 = scaleConsistency([{ kind: 'front', a: analyze(big, 'front') }, { kind: 'back', a: analyze(small, 'back') }])
    expect(s1?.level).toBe('warn')
    const c1 = cleanImage(big), c2 = cleanImage(small)
    const s2 = scaleConsistency([{ kind: 'front', a: analyze(c1, 'front') }, { kind: 'back', a: analyze(c2, 'back') }])
    expect(s2?.level).toBe('ok')
  })
  it('정리하기: 정사각형, 흰 배경, 투명은 흰색으로', () => {
    const c = cleanImage(figure(300, 500, { bg: 'transparent' }))
    expect(c.width).toBe(c.height)
    expect(c.width).toBeGreaterThanOrEqual(512)
    expect([...c.data.slice(0, 4)]).toEqual([255, 255, 255, 255])
    const a = analyze(c, 'front')
    expect(a.bg).toBe('solid')
    expect(a.items.find((i) => i.key === 'crop')?.level).toBe('ok')
  })
  it('투명 배경에서 머리가 테두리에 닿아도 머리를 지우지 않음', () => {
    const img = figure(400, 400, { bg: 'transparent', top: 0 })
    const c = cleanImage(img)
    // 머리 색(살구색)이 결과에 남아 있어야 함
    let skin = 0
    for (let i = 0; i < c.data.length; i += 4) if (c.data[i] === 240 && c.data[i + 1] === 200) skin++
    expect(skin).toBeGreaterThan(100)
  })
  it('좌우 뒤집기', () => {
    const img = figure(400, 400)
    // 왼쪽 팔만 초록으로
    for (let y = 0; y < 400; y++) for (let x = 0; x < 200; x++) { const i = (y * 400 + x) * 4; if (img.data[i] === 200 && img.data[i + 1] === 40) img.data.set([0, 200, 0, 255], i) }
    const a = cleanImage(img), b = cleanImage(img, { flip: true })
    const greenSide = (c: RGBAImage) => { let l = 0, r = 0; for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; if (c.data[i + 1] > 150 && c.data[i] < 50) (x < c.width / 2 ? l++ : r++) } return l > r ? 'L' : 'R' }
    expect(greenSide(a)).toBe('L')
    expect(greenSide(b)).toBe('R')
  })
})

describe('Tripo 프롬프트', () => {
  it('A포즈 등 고정 태그 + 캐릭터 정보, 중복 제거, 길이 제한', () => {
    const { prompt, negative } = buildPrompt({ ...EMPTY_CHAR, name: 'Miru', hair: 'long silver, twin tails', eyes: 'red', outfit: 'black hoodie, shorts, sneakers', colors: 'black, white, red', accessories: 'cat ear headphones', styles: ['anime style', 'anime style', 'cute'], body: 'chibi, 3 heads tall, big head' })
    expect(prompt.startsWith('full body, standing')).toBe(true)
    for (const t of ['A-pose', 'arms slightly away from body', 'legs slightly apart', 'plain white background', 'long silver hair', 'twin tails', 'red eyes', 'black hoodie', 'cat ear headphones', 'chibi']) expect(prompt).toContain(t)
    expect(prompt.match(/anime style/g)?.length).toBe(1)
    expect(prompt).toContain('black, white and red color scheme')
    expect(prompt.length).toBeLessThanOrEqual(1024)
    expect(negative.length).toBeLessThanOrEqual(255)
    expect(negative).toContain('cropped')
    expect(buildImageGenInstruction({ ...EMPTY_CHAR, name: 'Miru' })).toContain('"Miru"')
  })
  it('Gemini 답(JSON) 읽기', () => {
    const d = parseDescription('```json\n{"name":"Miru","hair":"silver hair","styles":["anime style"],"notes_ko":"꼬리가 얇아요"}\n```')
    expect(d.name).toBe('Miru')
    expect(d.styles).toEqual(['anime style'])
    expect(d.notes_ko).toContain('꼬리')
  })
})
