// 사람형 부위 나누기 (Figura 바닐라 부위 이름)
import { type Grid, gidx } from './voxel'

export const PARTS = ['Head', 'Body', 'RightArm', 'LeftArm', 'RightLeg', 'LeftLeg'] as const
export type PartName = (typeof PARTS)[number]
export const PART_KO: Record<PartName, string> = {
  Head: '머리',
  Body: '몸통',
  RightArm: '오른팔',
  LeftArm: '왼팔',
  RightLeg: '오른다리',
  LeftLeg: '왼다리',
}
export const PART_COLORS: Record<PartName, string> = {
  Head: '#ffcc33',
  Body: '#4fa3ff',
  RightArm: '#ff5a5a',
  LeftArm: '#ff9a3c',
  RightLeg: '#3ccf6e',
  LeftLeg: '#a46bff',
}

/** 블록벤치 단위의 나누는 선 (해상도가 바뀌어도 유지) */
export interface SplitParams {
  /** 이 높이 위 = 머리 */
  neckY: number
  /** 이 높이 아래 = 다리 */
  crotchY: number
  /** |x| 가 이것보다 크면 팔 (몸통 반폭) */
  shoulderX: number
  /** 팔로 칠 가장 낮은 높이 */
  armBottomY: number
  /** 다리 왼/오 가르는 x */
  centerX: number
}

/** +X = 오른쪽 (Blockbench에서 플레이어가 -Z(north)를 볼 때 오른팔은 +X) */
export function classifyPoint(p: SplitParams, x: number, y: number): PartName {
  const rx = x - p.centerX
  if (y >= p.neckY) return 'Head'
  if (Math.abs(rx) > p.shoulderX && y >= p.armBottomY) return rx > 0 ? 'RightArm' : 'LeftArm'
  if (y < p.crotchY) return rx > 0 ? 'RightLeg' : 'LeftLeg'
  return 'Body'
}

/** 복셀마다 부위 번호 (0~5, 빈칸 255) */
export function classify(g: Grid, p: SplitParams): Uint8Array {
  const out = new Uint8Array(g.nx * g.ny * g.nz).fill(255)
  for (let z = 0; z < g.nz; z++)
    for (let y = 0; y < g.ny; y++)
      for (let x = 0; x < g.nx; x++) {
        const id = gidx(g, x, y, z)
        if (!g.solid[id]) continue
        const cx = g.x0 + (x + 0.5) * g.s
        const cy = g.y0 + (y + 0.5) * g.s
        out[id] = PARTS.indexOf(classifyPoint(p, cx, cy))
      }
  return out
}

/** 자동으로 나누는 선 찾기 */
export function autoSplit(g: Grid, height: number, hint: Partial<SplitParams> = {}): SplitParams {
  const { nx, ny, nz, s } = g
  // 층별 x 점유
  const occ: Uint8Array[] = []
  for (let y = 0; y < ny; y++) {
    const row = new Uint8Array(nx)
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) if (g.solid[gidx(g, x, y, z)]) row[x] = 1
    occ.push(row)
  }
  const yOf = (j: number) => g.y0 + j * s // 층 j 의 아래 경계
  const colOf = (wx: number) => Math.floor((wx - g.x0) / s)
  const c0 = colOf(-1e-6) // x=0 왼쪽 칸
  const c1 = c0 + 1 // x=0 오른쪽 칸

  // 가운데를 포함한 연속 구간
  const centralRun = (row: Uint8Array): [number, number] | null => {
    let start = row[c0] ? c0 : row[c1] ? c1 : -1
    if (start < 0) return null
    let a = start, b = start
    while (a > 0 && row[a - 1]) a--
    while (b < nx - 1 && row[b + 1]) b++
    return [a, b]
  }

  // 1) 가랑이: 아래에서부터 가운데가 비어 있고 양쪽에 다리가 있는 층
  let crotchJ = -1
  let runStart = -1
  let legOuter = 0
  for (let j = 1; j < ny - 1; j++) {
    const y = yOf(j)
    if (y > height * 0.62) break
    const row = occ[j]
    // 가운데 근처에 빈 칸이 있고 그 양쪽에 다리가 있으면 "다리 층"
    let gapCol = -1
    for (const cc of [c0, c1, c0 - 1, c1 + 1, c0 - 2, c1 + 2]) {
      if (cc < 0 || cc >= nx || row[cc]) continue
      let left = false, right = false
      for (let x = 0; x < cc; x++) if (row[x]) left = true
      for (let x = cc + 1; x < nx; x++) if (row[x]) right = true
      if (left && right) { gapCol = cc; break }
    }
    if (gapCol >= 0) {
      if (runStart < 0 && y <= height * 0.35) runStart = j
      if (runStart >= 0) {
        crotchJ = j
        // 빈 칸에서 가장 가까운 덩어리(다리)의 바깥 끝
        let x = gapCol
        while (x < nx && !row[x]) x++
        while (x < nx && row[x]) x++
        let xl = gapCol
        while (xl >= 0 && !row[xl]) xl--
        while (xl >= 0 && row[xl]) xl--
        legOuter = Math.max(g.x0 + x * s, -(g.x0 + (xl + 1) * s))
      }
    } else if (runStart >= 0) break
  }
  let crotchY = crotchJ >= 0 ? yOf(crotchJ + 1) : height * 0.38
  crotchY = clamp(crotchY, height * 0.15, height * 0.6)

  // 2) 목: 위에서 내려오며, 바로 아래 층이 확 넓어지는(어깨/팔) 곳. 없으면 가장 좁은 층
  const widthAt = (j: number) => {
    const r = centralRun(occ[j])
    return r ? r[1] - r[0] + 1 : 0
  }
  let neckJ = -1
  let topJ = -1
  for (let j = ny - 2; j >= 1; j--) if (widthAt(j) > 0) { topJ = j; break }
  const lowJ = Math.max(1, Math.ceil((Math.max(height * 0.4, crotchY + height * 0.1) - g.y0) / s))
  let maxAbove = 0
  for (let j = topJ; j > lowJ; j--) {
    const w = widthAt(j)
    maxAbove = Math.max(maxAbove, w)
    const below = widthAt(j - 1)
    const fromTop = (topJ - j + 1) * s
    if (w > 0 && below >= w * 1.25 && below - w >= 2 && (w <= maxAbove * 0.85 || fromTop >= height * 0.18)) {
      neckJ = j
      break
    }
  }
  if (neckJ < 0) {
    let best = Infinity
    for (let j = topJ; j > lowJ; j--) {
      if (yOf(j) > height * 0.93) continue
      const w = widthAt(j)
      if (w > 0 && w <= best) {
        best = w
        neckJ = j
      }
    }
  }
  let neckY = neckJ >= 0 ? yOf(neckJ) : height * 0.75
  neckY = clamp(neckY, crotchY + height * 0.1, height * 0.95)

  if (legOuter === 0) {
    // 다리가 붙어 있으면: 가랑이 바로 아래 층의 전체 반폭
    const j = Math.max(1, Math.floor((crotchY - g.y0) / s) - 1)
    for (let x = 0; x < nx; x++) if (occ[j][x]) legOuter = Math.max(legOuter, Math.abs(g.x0 + (x + (x > c0 ? 1 : 0)) * s))
  }

  // 3) 몸통 반폭: 몸통 중간 층들의 가운데 구간 반폭 중앙값
  const halves: number[] = []
  for (let j = 1; j < ny - 1; j++) {
    const y = yOf(j)
    const span = neckY - crotchY
    if (y < crotchY + span * 0.15 || y > neckY - span * 0.3) continue
    const r = centralRun(occ[j])
    if (!r) continue
    const left = -(g.x0 + r[0] * s)
    const right = g.x0 + (r[1] + 1) * s
    halves.push(Math.max(left, right))
  }
  halves.sort((a, b) => a - b)
  let shoulderX = halves.length ? halves[Math.floor(halves.length / 2)] : height * 0.14
  if (legOuter > 0) shoulderX = Math.min(shoulderX, Math.max(legOuter * 1.05, height * 0.1))
  shoulderX = clamp(shoulderX, s, height * 0.4)

  return {
    neckY: round2(hint.neckY ?? neckY),
    crotchY: round2(hint.crotchY ?? crotchY),
    shoulderX: round2(hint.shoulderX ?? shoulderX),
    armBottomY: round2(hint.armBottomY ?? crotchY * 0.45),
    centerX: 0,
  }
}

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v))
}
function round2(v: number) {
  return Math.round(v * 100) / 100
}
