// 메시 데이터(three.js와 무관한 순수 구조) + 방향/크기 정규화

export interface TexInfo {
  w: number
  h: number
  data: Uint8ClampedArray // RGBA
  flipY: boolean
  /** three.js Texture.matrix (column-major 3x3) — UV 변환 */
  matrix: number[]
  /** 줄인 텍스처들 (1/2, 1/4 …) — 처음 쓸 때 만듦 */
  mips?: { w: number; h: number; data: Uint8ClampedArray }[]
}

/** 2×2 평균으로 줄인 텍스처 (알파 가중) */
export function buildMips(t: TexInfo): NonNullable<TexInfo['mips']> {
  if (t.mips) return t.mips
  const out: NonNullable<TexInfo['mips']> = [{ w: t.w, h: t.h, data: t.data }]
  let cur = out[0]
  while (cur.w > 1 && cur.h > 1 && out.length < 12) {
    const w = Math.max(1, cur.w >> 1), h = Math.max(1, cur.h >> 1)
    const d = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, a = 0
        for (let k = 0; k < 4; k++) {
          const sx = Math.min(cur.w - 1, x * 2 + (k & 1)), sy = Math.min(cur.h - 1, y * 2 + (k >> 1))
          const i = (sy * cur.w + sx) * 4
          const al = cur.data[i + 3]
          r += cur.data[i] * al
          g += cur.data[i + 1] * al
          b += cur.data[i + 2] * al
          a += al
        }
        const o = (y * w + x) * 4
        if (a > 0) {
          d[o] = r / a
          d[o + 1] = g / a
          d[o + 2] = b / a
        }
        d[o + 3] = a / 4
      }
    cur = { w, h, data: d }
    out.push(cur)
  }
  t.mips = out
  return out
}

export interface MatInfo {
  /** sRGB 0..1 */
  color: [number, number, number]
  tex: TexInfo | null
  /** 이 값보다 알파가 낮은 텍셀은 무시 */
  alphaCut: number
}

export interface MeshSource {
  triCount: number
  /** 삼각형당 9개 (x,y,z ×3) */
  positions: Float32Array
  /** 삼각형당 6개, 없으면 null */
  uvs: Float32Array | null
  /** 삼각형당 9개 sRGB 버텍스 컬러 (없으면 1) */
  colors: Float32Array
  /** 삼각형별 재질 번호 */
  mat: Uint16Array
  materials: MatInfo[]
}

export type UpAxis = 'y' | 'z' | '-z' | 'x'

export interface OrientOptions {
  up: UpAxis
  /** Y축 회전(도). 0이면 glTF 기본(얼굴이 +Z)을 Blockbench 앞(-Z, north)으로 돌림 */
  yaw: number
  /** 블록벤치 단위(=픽셀) 키. 마크 플레이어 = 32 */
  height: number
}

export interface Bounds {
  min: [number, number, number]
  max: [number, number, number]
}

/**
 * 원본 좌표 → Blockbench 좌표.
 * - 위쪽을 +Y로
 * - glTF 앞(+Z)을 Blockbench 앞(-Z)으로 (= 180° 회전) + 사용자 yaw
 * - 발바닥 y=0, 키 = height, 하체 기준 가운데 정렬
 */
export function orientVec(o: OrientOptions, x: number, y: number, z: number): [number, number, number] {
  const yaw = ((o.yaw + 180) * Math.PI) / 180
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  if (o.up === 'z') {
    const t = y
    y = z
    z = -t
  } else if (o.up === '-z') {
    const t = y
    y = -z
    z = t
  } else if (o.up === 'x') {
    const t = x
    x = -y
    y = t
  }
  return [x * cy + z * sy, y, -x * sy + z * cy]
}

export function normalizeMesh(src: MeshSource, o: OrientOptions): { mesh: MeshSource; bounds: Bounds; matrix: number[] } {
  const p = src.positions
  const out = new Float32Array(p.length)
  const yaw = ((o.yaw + 180) * Math.PI) / 180
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  for (let i = 0; i < p.length; i += 3) {
    let x = p[i]
    let y = p[i + 1]
    let z = p[i + 2]
    // 위쪽 축을 Y로
    if (o.up === 'z') {
      const t = y
      y = z
      z = -t
    } else if (o.up === '-z') {
      const t = y
      y = -z
      z = t
    } else if (o.up === 'x') {
      const t = x
      x = -y
      y = t
    }
    // Y축 회전
    const rx = x * cy + z * sy
    const rz = -x * sy + z * cy
    out[i] = rx
    out[i + 1] = y
    out[i + 2] = rz
  }
  // 크기
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 1; i < out.length; i += 3) {
    if (out[i] < minY) minY = out[i]
    if (out[i] > maxY) maxY = out[i]
  }
  const scale = o.height / Math.max(1e-9, maxY - minY)
  // 하체(아래쪽 55%) 기준 가로 중심, 전체 기준 깊이 중심 → 팔 자세가 비대칭이어도 다리가 가운데
  const lowCut = minY + (maxY - minY) * 0.55
  let lx0 = Infinity, lx1 = -Infinity, z0 = Infinity, z1 = -Infinity, ax0 = Infinity, ax1 = -Infinity
  for (let i = 0; i < out.length; i += 3) {
    const x = out[i], y = out[i + 1], z = out[i + 2]
    if (x < ax0) ax0 = x
    if (x > ax1) ax1 = x
    if (y <= lowCut) {
      if (x < lx0) lx0 = x
      if (x > lx1) lx1 = x
    }
    if (z < z0) z0 = z
    if (z > z1) z1 = z
  }
  const cx = Number.isFinite(lx0) ? (lx0 + lx1) / 2 : (ax0 + ax1) / 2
  const cz = (z0 + z1) / 2
  const b: Bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
  for (let i = 0; i < out.length; i += 3) {
    out[i] = (out[i] - cx) * scale
    out[i + 1] = (out[i + 1] - minY) * scale
    out[i + 2] = (out[i + 2] - cz) * scale
    for (let k = 0; k < 3; k++) {
      const v = out[i + k]
      if (v < b.min[k]) b.min[k] = v
      if (v > b.max[k]) b.max[k] = v
    }
  }
  // 뷰어용 4x4 (column-major): p' = scale * (R p - c)
  const c1 = orientVec(o, 1, 0, 0), c2 = orientVec(o, 0, 1, 0), c3 = orientVec(o, 0, 0, 1)
  const matrix = [
    c1[0] * scale, c1[1] * scale, c1[2] * scale, 0,
    c2[0] * scale, c2[1] * scale, c2[2] * scale, 0,
    c3[0] * scale, c3[1] * scale, c3[2] * scale, 0,
    -cx * scale, -minY * scale, -cz * scale, 1,
  ]
  return { mesh: { ...src, positions: out }, bounds: b, matrix }
}

/** 원본 메시 대략 크기로 위쪽 축 추측 (Z가 제일 길면 Z-up 으로 봄) */
export function guessUpAxis(src: MeshSource): UpAxis {
  const p = src.positions
  const mn = [Infinity, Infinity, Infinity]
  const mx = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (p[i + k] < mn[k]) mn[k] = p[i + k]
      if (p[i + k] > mx[k]) mx[k] = p[i + k]
    }
  }
  const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]
  if (ext[2] > ext[1] * 1.3 && ext[2] >= ext[0]) return 'z'
  return 'y'
}

/** 텍스처 샘플 (nearest), sRGB 0..1 RGBA. level>0 이면 줄인 텍스처(넓은 영역 평균)에서 */
export function sampleTex(t: TexInfo, u: number, v: number, out: number[], level = 0): void {
  let tw = t.w, th = t.h, td = t.data
  if (level > 0) {
    const mips = buildMips(t)
    const m = mips[Math.min(mips.length - 1, level)]
    tw = m.w
    th = m.h
    td = m.data
  }
  const m = t.matrix
  const uu = m[0] * u + m[3] * v + m[6]
  const vv = m[1] * u + m[4] * v + m[7]
  let fu = uu - Math.floor(uu)
  let fv = vv - Math.floor(vv)
  if (t.flipY) fv = 1 - fv
  let px = Math.floor(fu * tw)
  let py = Math.floor(fv * th)
  if (px >= tw) px = tw - 1
  if (py >= th) py = th - 1
  if (px < 0) px = 0
  if (py < 0) py = 0
  const i = (py * tw + px) * 4
  out[0] = td[i] / 255
  out[1] = td[i + 1] / 255
  out[2] = td[i + 2] / 255
  out[3] = td[i + 3] / 255
}
