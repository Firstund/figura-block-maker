// 참고 이미지 자동 검사 + 배경 정리 (순수 함수: 브라우저/노드 공용)

export interface RGBAImage {
  width: number
  height: number
  data: Uint8ClampedArray | Uint8Array
}

export type Level = 'ok' | 'warn' | 'bad'
export interface CheckItem {
  key: string
  level: Level
  text: string
}

export interface Analysis {
  width: number
  height: number
  bg: 'transparent' | 'solid' | 'busy'
  bgColor: [number, number, number]
  /** 피사체 상자 (픽셀) */
  bbox: { x0: number; y0: number; x1: number; y1: number } | null
  /** 피사체 키 / 이미지 키 */
  fill: number
  /** 피사체 가로/세로 */
  subjectAspect: number
  items: CheckItem[]
}

const dist2 = (r: number, g: number, b: number, c: number[]) => (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2

/** 테두리 픽셀로 배경 판단 */
export function borderStats(img: RGBAImage): { transparent: number; color: [number, number, number]; uniform: number } {
  const { width: w, height: h, data } = img
  const ring = Math.max(1, Math.round(Math.min(w, h) * 0.01))
  const px: number[] = []
  const push = (x: number, y: number) => px.push((y * w + x) * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) if (x < ring || y < ring || x >= w - ring || y >= h - ring) push(x, y)
  let transp = 0
  const rs: number[] = [], gs: number[] = [], bs: number[] = []
  for (const i of px) {
    if (data[i + 3] < 32) transp++
    else {
      rs.push(data[i])
      gs.push(data[i + 1])
      bs.push(data[i + 2])
    }
  }
  const med = (a: number[]) => {
    if (!a.length) return 255
    const s = [...a].sort((p, q) => p - q)
    return s[s.length >> 1]
  }
  const color: [number, number, number] = [med(rs), med(gs), med(bs)]
  let near = 0
  for (const i of px) if (data[i + 3] < 32 || dist2(data[i], data[i + 1], data[i + 2], color) < 40 * 40) near++
  return { transparent: transp / px.length, color, uniform: near / px.length }
}

/** 테두리에서 시작해 배경과 비슷한 픽셀을 채워 나가는 배경 마스크 (1 = 배경) */
/** color 가 null 이면 투명 픽셀만 배경으로 본다 (투명 PNG) */
export function backgroundMask(img: RGBAImage, color: number[] | null, tol = 48): Uint8Array {
  const { width: w, height: h, data } = img
  const mask = new Uint8Array(w * h)
  const q = new Int32Array(w * h)
  let qh = 0, qt = 0
  const t2 = tol * tol
  const isBg = (p: number) => {
    const i = p * 4
    return data[i + 3] < 32 || (color !== null && dist2(data[i], data[i + 1], data[i + 2], color) < t2)
  }
  const seed = (p: number) => {
    if (!mask[p] && isBg(p)) {
      mask[p] = 1
      q[qt++] = p
    }
  }
  for (let x = 0; x < w; x++) {
    seed(x)
    seed((h - 1) * w + x)
  }
  for (let y = 0; y < h; y++) {
    seed(y * w)
    seed(y * w + w - 1)
  }
  while (qh < qt) {
    const p = q[qh++]
    const x = p % w
    if (x > 0) seed(p - 1)
    if (x < w - 1) seed(p + 1)
    if (p >= w) seed(p - w)
    if (p < w * (h - 1)) seed(p + w)
  }
  return mask
}

export function subjectBBox(mask: Uint8Array, w: number, h: number) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  // 작은 점(먼지)은 무시: 줄마다 피사체 픽셀 수가 2개 이상일 때만
  for (let y = 0; y < h; y++) {
    let c = 0, minx = w, maxx = -1
    for (let x = 0; x < w; x++)
      if (!mask[y * w + x]) {
        c++
        if (x < minx) minx = x
        if (x > maxx) maxx = x
      }
    if (c >= 2) {
      if (y < y0) y0 = y
      y1 = y
      if (minx < x0) x0 = minx
      if (maxx > x1) x1 = maxx
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}

export type SlotKind = 'illust' | 'front' | 'side' | 'back'

export function analyze(img: RGBAImage, kind: SlotKind): Analysis {
  const { width: w, height: h } = img
  const items: CheckItem[] = []
  const short = Math.min(w, h)
  if (short < 256) items.push({ key: 'res', level: 'bad', text: `해상도가 너무 낮아요 (${w}×${h}). 512px 이상을 권장해요.` })
  else if (short < 512) items.push({ key: 'res', level: 'warn', text: `해상도 ${w}×${h} — Tripo 권장은 512px 이상이에요. (정리하기 누르면 512로 키워 줘요)` })
  else items.push({ key: 'res', level: 'ok', text: `해상도 ${w}×${h} 좋아요` })

  const bs = borderStats(img)
  let bg: Analysis['bg'] = 'busy'
  if (bs.transparent > 0.8) bg = 'transparent'
  else if (bs.uniform > 0.9) bg = 'solid'
  if (bg === 'busy') items.push({ key: 'bg', level: 'warn', text: '배경이 복잡해 보여요. 단색(흰색) 배경이 제일 좋아요. 자동 정리가 잘 안 되면 배경 지우기 앱으로 먼저 지워 주세요.' })
  else items.push({ key: 'bg', level: 'ok', text: bg === 'transparent' ? '투명 배경 좋아요 (정리하면 흰 배경으로 바꿔요)' : '단색 배경 좋아요' })

  const mask = backgroundMask(img, bs.transparent > 0.5 ? null : bs.color)
  const bbox = subjectBBox(mask, w, h)
  let fill = 0
  let aspect = 0
  if (!bbox) items.push({ key: 'subject', level: 'bad', text: '캐릭터를 찾지 못했어요.' })
  else {
    const bw = bbox.x1 - bbox.x0, bh = bbox.y1 - bbox.y0
    fill = bh / h
    aspect = bw / bh
    const edge = Math.max(1, Math.round(short * 0.004))
    const touch = { top: bbox.y0 <= edge, bottom: bbox.y1 >= h - edge, left: bbox.x0 <= edge, right: bbox.x1 >= w - edge }
    if (bg !== 'busy' && (touch.top || touch.bottom))
      items.push({ key: 'crop', level: 'bad', text: `캐릭터가 ${touch.top ? '위' : ''}${touch.top && touch.bottom ? '·' : ''}${touch.bottom ? '아래' : ''}쪽에서 잘린 것 같아요. 머리끝부터 발끝까지 다 보여야 해요.` })
    else if (bg !== 'busy' && (touch.left || touch.right)) items.push({ key: 'crop', level: 'warn', text: '캐릭터가 옆쪽 가장자리에 닿아 있어요. 손이나 장식이 잘리지 않았는지 확인하세요.' })
    else if (bg !== 'busy') items.push({ key: 'crop', level: 'ok', text: '잘린 곳 없이 다 보여요' })
    if (bg !== 'busy') {
      if (fill < 0.5) items.push({ key: 'fill', level: 'warn', text: '캐릭터가 작게 들어 있어요. 정리하기를 누르면 꽉 차게 잘라 줘요.' })
      const cx = (bbox.x0 + bbox.x1) / 2 / w
      if (Math.abs(cx - 0.5) > 0.12) items.push({ key: 'center', level: 'warn', text: '캐릭터가 가운데에 있지 않아요. 정리하기를 누르면 가운데로 맞춰요.' })
      if (kind === 'front' || kind === 'illust') {
        if (aspect < 0.3) items.push({ key: 'pose', level: 'warn', text: '팔이 몸에 붙어 있을 수 있어요. 팔을 몸에서 살짝 뗀 A포즈가 부위 나누기에 좋아요.' })
        else if (aspect > 0.95) items.push({ key: 'pose', level: 'warn', text: '아주 넓게 퍼진 자세(T포즈 등)예요. 마크에서는 팔을 살짝 내린 A포즈가 더 자연스러워요.' })
      }
    }
  }
  if (h < w && kind !== 'illust') items.push({ key: 'aspect', level: 'warn', text: '가로로 긴 이미지예요. 여러 장이 붙은 설정화라면 한 방향씩 잘라서 넣어 주세요.' })
  return { width: w, height: h, bg, bgColor: bs.color, bbox, fill, subjectAspect: aspect, items }
}

/** 여러 장의 피사체 크기가 비슷한지 (같은 비율로 찍혔는지) */
export function scaleConsistency(list: { kind: SlotKind; a: Analysis }[]): CheckItem | null {
  const views = list.filter((v) => v.kind !== 'illust' && v.a.bbox && v.a.bg !== 'busy')
  if (views.length < 2) return null
  const f = views.map((v) => v.a.fill)
  const ratio = Math.min(...f) / Math.max(...f)
  if (ratio < 0.85) return { key: 'scale', level: 'warn', text: '정면/측면/후면의 캐릭터 크기가 달라요. "정리하기"로 모두 같은 크기로 맞춘 이미지를 Tripo에 넣으세요.' }
  return { key: 'scale', level: 'ok', text: '세 방향 크기가 비슷해요' }
}

/**
 * 배경을 흰색으로 바꾸고 피사체 주변만 남긴 정사각형 이미지 (padding 비율)
 * 반환 이미지는 size×size.
 */
export function cleanImage(img: RGBAImage, opts: { padding?: number; minSize?: number; maxSize?: number; flip?: boolean } = {}): RGBAImage {
  const pad = opts.padding ?? 0.08
  const bs = borderStats(img)
  const mask = backgroundMask(img, bs.transparent > 0.5 ? null : bs.color)
  const bbox = subjectBBox(mask, img.width, img.height) ?? { x0: 0, y0: 0, x1: img.width, y1: img.height }
  const bw = bbox.x1 - bbox.x0, bh = bbox.y1 - bbox.y0
  const side = Math.ceil(Math.max(bw, bh) * (1 + pad * 2))
  const size = Math.max(opts.minSize ?? 512, Math.min(opts.maxSize ?? 1024, side))
  const scale = size / side
  const out = new Uint8ClampedArray(size * size * 4).fill(255)
  const cx = (bbox.x0 + bbox.x1) / 2, cy = (bbox.y0 + bbox.y1) / 2
  const { width: w, data } = img
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      // 출력 → 원본 좌표 (가장 가까운 픽셀; 축소 시에는 2×2 평균)
      const sx = cx + (x + 0.5 - size / 2) / scale
      const sy = cy + (y + 0.5 - size / 2) / scale
      const fx = opts.flip ? 2 * cx - sx : sx
      let r = 0, g = 0, b = 0, n = 0
      const taps = scale < 1 ? [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] : [[0, 0]]
      for (const [ox, oy] of taps) {
        const ix = Math.floor(fx + ox / scale), iy = Math.floor(sy + oy / scale)
        n++
        if (ix < 0 || iy < 0 || ix >= w || iy >= img.height || mask[iy * w + ix]) {
          r += 255; g += 255; b += 255
          continue
        }
        const i = (iy * w + ix) * 4
        const a = data[i + 3] / 255
        r += data[i] * a + 255 * (1 - a)
        g += data[i + 1] * a + 255 * (1 - a)
        b += data[i + 2] * a + 255 * (1 - a)
      }
      const o = (y * size + x) * 4
      out[o] = r / n
      out[o + 1] = g / n
      out[o + 2] = b / n
      out[o + 3] = 255
    }
  return { width: size, height: size, data: out }
}
