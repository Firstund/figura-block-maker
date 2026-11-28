// 팔 자세 알아내기(T/A/차렷) + 팔 내리기 (정규화된 Blockbench 좌표: 발 y=0, 키 H, 얼굴 -Z, 오른팔 +X)
import type { Bounds, MeshSource } from './mesh'
import { autoSplit, type SplitParams } from './split'
import { fillInterior, gidx, voxelize } from './voxel'

export type PoseKind = 'T' | 'A' | 'down' | 'unknown'

export interface ArmInfo {
  /** +1 = 오른팔(+X), -1 = 왼팔 */
  sign: 1 | -1
  /** 어깨 회전 중심 (|x|, y) */
  pivot: [number, number]
  /** 손 끝 쪽 중심 (|x|, y) */
  hand: [number, number]
  /** 수평 아래로 몇 도 (0 = T포즈, 90 = 차렷) */
  angle: number
  /** 팔 반두께 */
  radius: number
  /** 어깨~손 길이 */
  length: number
}

export interface PoseInfo {
  kind: PoseKind
  arms: ArmInfo[]
  /** 팔 펼친 폭 / 몸통 폭 */
  spanRatio: number
  split: SplitParams
  /** 머리(목 위) 반폭 · 깊이 중심 */
  headHalf: number
  headZ: number
  /** 사람이 읽는 설명 */
  text: string
}

/** 앞에서 본 실루엣(48칸)으로 팔 자세 알아내기 */
export function detectPose(mesh: MeshSource, bounds: Bounds, height: number, res = 48): PoseInfo {
  const g = voxelize(mesh, bounds, res, height)
  fillInterior(g)
  const split = autoSplit(g, height)
  const s = g.s
  // 앞에서 본 점유 (x, y)
  const occ = new Uint8Array(g.nx * g.ny)
  for (let z = 0; z < g.nz; z++) for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++) if (g.solid[gidx(g, x, y, z)]) occ[y * g.nx + x] = 1
  const cx = (i: number) => g.x0 + (i + 0.5) * s
  const cy = (j: number) => g.y0 + (j + 0.5) * s
  const torso = split.shoulderX
  const yTop = split.neckY + height * 0.03
  const yLow = Math.max(split.crotchY * 0.5, height * 0.15)
  let maxSpan = 0
  const arms: ArmInfo[] = []
  for (const sign of [1, -1] as const) {
    // 몸통 바깥 칸 중에서 가장 멀리 뻗은 덩어리(= 팔)만. 목 높이로 자르지 않음(어깨가 높은 캐릭터)
    const inArea = (i: number, j: number) => {
      const y = cy(j)
      if (y < yLow || y > height * 0.92) return false
      return cx(i) * sign > torso + s * 0.5 && occ[j * g.nx + i] === 1
    }
    let seedI = -1, seedJ = -1, best = -Infinity
    for (let j = 0; j < g.ny; j++)
      for (let i = 0; i < g.nx; i++)
        if (inArea(i, j) && cy(j) <= yTop + height * 0.25) {
          const ax = cx(i) * sign
          if (ax > best) {
            best = ax
            seedI = i
            seedJ = j
          }
        }
    const cells: [number, number][] = []
    if (seedI >= 0) {
      const seen = new Uint8Array(g.nx * g.ny)
      const st = [seedJ * g.nx + seedI]
      seen[st[0]] = 1
      while (st.length) {
        const id = st.pop()!
        const i = id % g.nx, j = (id - i) / g.nx
        cells.push([cx(i) * sign, cy(j)])
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const ni = i + di, nj = j + dj
            if (ni < 0 || nj < 0 || ni >= g.nx || nj >= g.ny) continue
            const nid = nj * g.nx + ni
            if (!seen[nid] && inArea(ni, nj)) {
              seen[nid] = 1
              st.push(nid)
            }
          }
      }
    }
    for (const c of cells) if (c[0] > maxSpan) maxSpan = c[0]
    if (cells.length < 3) continue
    const reach = Math.max(...cells.map((c) => c[0]))
    if (reach - torso < height * 0.06) continue
    const handCells = cells.filter((c) => c[0] >= reach - height * 0.05)
    const hand: [number, number] = [avg(handCells.map((c) => c[0])), avg(handCells.map((c) => c[1]))]
    // 팔 중심선 따라가기: 바깥(손) 열부터 안쪽으로, 앞 열 중심에 가장 가까운 세로 구간을 고름
    const byCol = new Map<number, number[]>()
    for (const [ax, y] of cells) {
      const k = Math.round(ax * 1000)
      if (!byCol.has(k)) byCol.set(k, [])
      byCol.get(k)!.push(y)
    }
    const keys = [...byCol.keys()].sort((a, b) => b - a)
    const line: { ax: number; c: number; len: number; joint?: boolean }[] = []
    let prev = NaN
    for (const k of keys) {
      const ys = byCol.get(k)!.sort((a, b) => a - b)
      const runs: number[][] = []
      let run: number[] = [ys[0]]
      for (let q = 1; q < ys.length; q++) {
        if (ys[q] - ys[q - 1] <= s * 1.01) run.push(ys[q])
        else {
          runs.push(run)
          run = [ys[q]]
        }
      }
      runs.push(run)
      let pick = runs[0]
      if (isNaN(prev)) {
        for (const r of runs) if (r.length > pick.length) pick = r
      } else {
        let bd = Infinity
        for (const r of runs) {
          const c = (r[0] + r[r.length - 1]) / 2
          const d = Math.abs(c - prev)
          if (d < bd) {
            bd = d
            pick = r
          }
        }
      }
      let c = (pick[0] + pick[pick.length - 1]) / 2
      let len = pick.length * s
      // 몸/머리와 붙은 열(구간이 갑자기 두꺼워짐)은 직선 맞추기에서 뺌
      const armPart = line.filter((l) => !l.joint && l.ax <= reach - (reach - torso) * 0.15)
      const ref = armPart.length >= 2 ? armPart.map((l) => l.len).sort((a, b) => a - b)[Math.floor(armPart.length / 2)] : Infinity
      if (k / 1000 <= reach - (reach - torso) * 0.15 && len > ref * 1.8 + s) {
        c = prev
        len = ref
        line.push({ ax: k / 1000, c, len, joint: true })
        continue
      }
      prev = c
      line.push({ ax: k / 1000, c, len })
    }
    // 손 부분(바깥 15%)은 빼고 직선 맞추기
    const span = reach - torso
    let fit = line.filter((l) => !l.joint && l.ax <= reach - span * 0.15 && l.ax >= torso + s)
    if (fit.length < 2) fit = line
    let angle = 0
    let cAtTorso = fit.length ? fit[fit.length - 1].c : hand[1]
    if (fit.length >= 2) {
      const mx = avg(fit.map((l) => l.ax)), my = avg(fit.map((l) => l.c))
      let sxy = 0, sxx = 0
      for (const l of fit) {
        sxy += (l.ax - mx) * (l.c - my)
        sxx += (l.ax - mx) ** 2
      }
      const slope = sxx > 1e-9 ? sxy / sxx : 0
      angle = (Math.atan(-slope) * 180) / Math.PI
      cAtTorso = my + slope * (torso - mx)
    }
    // 차렷에 가까우면 열이 거의 없으니 손 위치로
    if (fit.length < 2) angle = (Math.atan2(cAtTorso - hand[1], Math.max(s, hand[0] - torso)) * 180) / Math.PI
    angle = Math.max(-10, Math.min(90, angle))
    const lens = fit.map((l) => l.len).sort((a, b) => a - b)
    const thick = lens.length ? lens[Math.min(lens.length - 1, Math.floor(lens.length * 0.75))] : s * 2
    const cosA = Math.cos((Math.max(0, Math.min(80, angle)) * Math.PI) / 180)
    const radius = Math.max(s, (thick * cosA) / 2)
    // 어깨 회전 중심: 몸통 옆, 팔 중심선보다 살짝 위
    const pivot: [number, number] = [torso, cAtTorso + radius * 0.1]
    arms.push({ sign, pivot, hand, angle, radius, length: Math.hypot(hand[0] - pivot[0], hand[1] - pivot[1]) + radius })
  }
  const spanRatio = maxSpan / Math.max(s, torso)
  // 머리 반폭: 목 위 칸들의 |x| 90% 지점
  const hx: number[] = []
  let hz = 0, hn = 0
  for (let z = 0; z < g.nz; z++)
    for (let j = 0; j < g.ny; j++) {
      if (cy(j) < split.neckY) continue
      for (let i = 0; i < g.nx; i++)
        if (g.solid[gidx(g, i, j, z)]) {
          hx.push(Math.abs(cx(i)) + s / 2)
          hz += g.z0 + (z + 0.5) * s
          hn++
        }
    }
  hx.sort((a, b) => a - b)
  const headHalf = hx.length ? hx[Math.floor(hx.length * 0.9)] : height / 8
  const headZ = hn ? hz / hn : 0
  let kind: PoseKind = 'unknown'
  if (arms.length) {
    const a = avg(arms.map((x) => x.angle))
    kind = a < 28 ? 'T' : a < 62 ? 'A' : 'down'
  } else if (spanRatio < 2.2) kind = 'down'
  const deg = arms.length ? Math.round(avg(arms.map((x) => x.angle))) : 90
  const text =
    kind === 'T'
      ? `T포즈예요 (팔이 수평에서 ${deg}° 아래). 그대로면 걸을 때 팔이 옆으로 뻗은 막대가 돼요.`
      : kind === 'A'
        ? `A포즈예요 (팔이 수평에서 ${deg}° 아래).`
        : kind === 'down'
          ? '팔이 이미 내려가 있어요.'
          : '팔 자세를 못 알아냈어요.'
  return { kind, arms, spanRatio, split, headHalf, headZ, text }
}

function avg(a: number[]) {
  return a.reduce((p, c) => p + c, 0) / Math.max(1, a.length)
}

function smoothstepRange(v: number, a: number, b: number) {
  return smooth((v - a) / Math.max(1e-6, b - a))
}

function smooth(t: number) {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

export interface LowerOptions {
  /** 목표 각도: 수평 아래로 몇 도 (90 = 완전 차렷) */
  target: number
  /** 몸통에서 바깥으로 띄우기 (블록벤치 px) */
  gap: number
}

/**
 * 스켈레톤 없는 메시: 어깨 바깥 꼭짓점을 어깨 중심으로 돌려 내림.
 * 겨드랑이 근처는 부드럽게 섞음. 머리(목 위)는 안 건드림.
 */
export function lowerArms(mesh: MeshSource, pose: PoseInfo, o: LowerOptions): MeshSource {
  if (!pose.arms.length) return mesh
  const p = mesh.positions
  const out = new Float32Array(p.length)
  const H = pose.split.neckY
  for (let i = 0; i < p.length; i += 3) {
    let x = p[i], y = p[i + 1]
    const z = p[i + 2]
    const arm = pose.arms.find((a) => a.sign === (x >= 0 ? 1 : -1))
    if (arm && y < Math.max(H, arm.pivot[1] + arm.radius * 1.5) + arm.radius) {
      const ax = x * arm.sign
      const [px, py] = arm.pivot
      const th = (arm.angle * Math.PI) / 180
      const dirx = Math.cos(th), diry = -Math.sin(th)
      const dx = ax - px, dy = y - py
      const t = dx * dirx + dy * diry // 팔 방향 거리
      const perp = Math.abs(-dx * diry + dy * dirx)
      const r = arm.radius
      const tol = r * 2.6 + 1.0
      if (t > -r && perp < tol && ax > px - r * 0.3) {
        const w = smooth((t + r * 0.2) / (r * 1.4)) * smooth((ax - (px - r * 0.3)) / (r * 0.6))
        // 팔이 키보다 길면 땅을 뚫지 않을 만큼만 내림
        const maxT = arm.length > arm.pivot[1] - 0.5 ? (Math.asin(Math.max(0, arm.pivot[1] - 0.5) / arm.length) * 180) / Math.PI : 90
        const target = Math.max(arm.angle, Math.min(o.target, maxT))
        const delta = ((target - arm.angle) * Math.PI) / 180
        const phi = delta * w
        const c = Math.cos(phi), sn = Math.sin(phi)
        const ndx = dx * c + dy * sn
        const ndy = -dx * sn + dy * c
        const shift = w * (r * Math.sin(Math.max(0, phi)) * 1.05 + o.gap)
        x = (px + ndx + shift) * arm.sign
        y = py + ndy
      }
    }
    out[i] = x
    out[i + 1] = y
    out[i + 2] = z
  }
  return { ...mesh, positions: out }
}

export function boundsOf(mesh: MeshSource): Bounds {
  const b: Bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const v = p[i + k]
      if (v < b.min[k]) b.min[k] = v
      if (v > b.max[k]) b.max[k] = v
    }
  return b
}

/** 내린 뒤 부위 나누기 힌트: 어깨 폭 = 몸통 반폭, 팔 아래 끝 = 손 높이 */
export function splitHint(pose: PoseInfo, target: number): Partial<SplitParams> {
  if (!pose.arms.length) return {}
  // 목·가랑이는 내리기 전(팔이 떨어져 있을 때)이 더 정확
  const shoulderX = avg(pose.arms.map((a) => a.pivot[0]))
  const th = (target * Math.PI) / 180
  const low = Math.min(...pose.arms.map((a) => a.pivot[1] - a.length * Math.sin(th)))
  return {
    neckY: pose.split.neckY,
    crotchY: pose.split.crotchY,
    shoulderX: Math.round(shoulderX * 100) / 100,
    armBottomY: Math.max(0, Math.round((low - 1) * 100) / 100),
  }
}

/**
 * 마크 비율(세로): 다리 12 / 몸통 12 / 머리 8 (키 32 기준) 로 높이 다시 맞추기
 */
export function mcMapY(split: SplitParams, height: number): (y: number) => number {
  const src = [0, split.crotchY, split.neckY, height]
  const dst = [0, (height * 12) / 32, (height * 24) / 32, height]
  return (y: number) => {
    for (let k = 0; k < 3; k++) {
      if (y <= src[k + 1] || k === 2) {
        const t = (y - src[k]) / Math.max(1e-6, src[k + 1] - src[k])
        return dst[k] + t * (dst[k + 1] - dst[k])
      }
    }
    return y
  }
}

export function remapMinecraft(mesh: MeshSource, split: SplitParams, height: number, head?: { half: number; z: number }): MeshSource {
  const map = mcMapY(split, height)
  // 머리 가로·깊이도 8칸 폭에 가깝게 (넓은 머리는 줄이고 작은 머리는 키움)
  const want = (height * 4) / 32
  const k = head ? Math.max(0.7, Math.min(2.2, want / Math.max(0.5, head.half))) : 1
  const p = mesh.positions
  const out = new Float32Array(p.length)
  const band = (height * 1.5) / 32
  for (let i = 0; i < p.length; i += 3) {
    const y = p[i + 1]
    // 목 근처는 부드럽게
    const w = smoothstepRange(y, split.neckY - band, split.neckY + band)
    const kk = 1 + (k - 1) * w
    out[i] = p[i] * kk
    out[i + 1] = map(y)
    out[i + 2] = head ? head.z + (p[i + 2] - head.z) * kk : p[i + 2]
  }
  return { ...mesh, positions: out }
}
