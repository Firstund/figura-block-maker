// 복셀 → 최소한의 박스(큐브)로 합치기 + 보이는 면 계산 + 부위별 피벗
import { type Grid, gidx } from './voxel'
import { PARTS, type PartName, type SplitParams } from './split'

export interface Box {
  part: number
  /** 복셀 인덱스 [x0,y0,z0) ~ [x1,y1,z1) */
  a: [number, number, number]
  b: [number, number, number]
  /** 6방향 면이 보이는지 (DIRS 순서: north south west east up down) */
  faces: boolean[]
}

type Axis = 0 | 1 | 2
const ORDERS: [Axis, Axis, Axis][] = [
  [0, 2, 1],
  [2, 0, 1],
  [0, 1, 2],
  [1, 0, 2],
  [1, 2, 0],
  [2, 1, 0],
]

/** 한 부위의 복셀을 그리디하게 박스로 (첫 축→둘째 축→셋째 축 순서로 늘림) */
function greedy(g: Grid, parts: Uint8Array, part: number, order: [Axis, Axis, Axis], bbox: [number[], number[]]): Box[] {
  const dims = [g.nx, g.ny, g.nz]
  const used = new Uint8Array(g.nx * g.ny * g.nz)
  const boxes: Box[] = []
  const ok = (x: number, y: number, z: number) => {
    const id = gidx(g, x, y, z)
    return parts[id] === part && !used[id]
  }
  const [lo, hi] = bbox
  // 바깥 루프는 셋째 축 → 둘째 → 첫째 순 (첫 축 방향 줄부터 채워짐)
  const [A, B, C] = order
  const p = [0, 0, 0]
  for (p[C] = lo[C]; p[C] <= hi[C]; p[C]++)
    for (p[B] = lo[B]; p[B] <= hi[B]; p[B]++)
      for (p[A] = lo[A]; p[A] <= hi[A]; p[A]++) {
        if (!ok(p[0], p[1], p[2])) continue
        const a = [p[0], p[1], p[2]]
        const b = [p[0] + 1, p[1] + 1, p[2] + 1]
        // 축 A로 늘리기
        while (b[A] < dims[A]) {
          const q = [a[0], a[1], a[2]]
          q[A] = b[A]
          if (!ok(q[0], q[1], q[2])) break
          b[A]++
        }
        // 축 B, C로 면 전체가 가능할 때 늘리기
        for (const ax of [B, C]) {
          for (;;) {
            if (b[ax] >= dims[ax]) break
            let full = true
            const q = [0, 0, 0]
            const o1 = ([0, 1, 2] as Axis[]).filter((k) => k !== ax)
            for (q[o1[0]] = a[o1[0]]; q[o1[0]] < b[o1[0]] && full; q[o1[0]]++)
              for (q[o1[1]] = a[o1[1]]; q[o1[1]] < b[o1[1]]; q[o1[1]]++) {
                q[ax] = b[ax]
                if (!ok(q[0], q[1], q[2])) {
                  full = false
                  break
                }
              }
            if (!full) break
            b[ax]++
          }
        }
        for (let z = a[2]; z < b[2]; z++)
          for (let y = a[1]; y < b[1]; y++) for (let x = a[0]; x < b[0]; x++) used[gidx(g, x, y, z)] = 1
        boxes.push({ part, a: a as [number, number, number], b: b as [number, number, number], faces: [] })
      }
  return boxes
}

/** 면이 같은 부위 복셀로 완전히 덮였으면 안 보임 */
function computeFaces(g: Grid, parts: Uint8Array, box: Box): boolean[] {
  const { a, b, part } = box
  const solidSame = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= g.nx || y >= g.ny || z >= g.nz) return false
    return parts[gidx(g, x, y, z)] === part
  }
  const covered = (fix: number, val: number): boolean => {
    const q = [0, 0, 0]
    const o = [0, 1, 2].filter((k) => k !== fix)
    q[fix] = val
    for (q[o[0]] = a[o[0]]; q[o[0]] < b[o[0]]; q[o[0]]++)
      for (q[o[1]] = a[o[1]]; q[o[1]] < b[o[1]]; q[o[1]]++) if (!solidSame(q[0], q[1], q[2])) return false
    return true
  }
  return [
    !covered(2, a[2] - 1), // north -Z
    !covered(2, b[2]), // south +Z
    !covered(0, a[0] - 1), // west -X
    !covered(0, b[0]), // east +X
    !covered(1, b[1]), // up +Y
    !covered(1, a[1] - 1), // down -Y
  ]
}

export interface PartInfo {
  name: PartName
  pivot: [number, number, number]
  boxes: Box[]
  voxels: number
}

export interface BoxModel {
  grid: Grid
  parts: PartInfo[]
  boxCount: number
  /** Figura 복잡도 = 렌더되는 면 수 */
  faceCount: number
}

export function buildBoxes(g: Grid, parts: Uint8Array, split: SplitParams): BoxModel {
  const infos: PartInfo[] = []
  let boxCount = 0
  let faceCount = 0
  for (let pi = 0; pi < PARTS.length; pi++) {
    // 부위 bbox, 통계
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    let n = 0
    let sz = 0
    let sxAbs = 0
    let topY = -Infinity
    for (let z = 0; z < g.nz; z++)
      for (let y = 0; y < g.ny; y++)
        for (let x = 0; x < g.nx; x++) {
          if (parts[gidx(g, x, y, z)] !== pi) continue
          n++
          lo[0] = Math.min(lo[0], x); hi[0] = Math.max(hi[0], x)
          lo[1] = Math.min(lo[1], y); hi[1] = Math.max(hi[1], y)
          lo[2] = Math.min(lo[2], z); hi[2] = Math.max(hi[2], z)
          sz += g.z0 + (z + 0.5) * g.s
          sxAbs += Math.abs(g.x0 + (x + 0.5) * g.s - split.centerX)
          topY = Math.max(topY, g.y0 + (y + 1) * g.s)
        }
    const name = PARTS[pi]
    let boxes: Box[] = []
    if (n > 0) {
      let best: Box[] | null = null
      for (const o of ORDERS) {
        const r = greedy(g, parts, pi, o, [lo, hi])
        if (!best || r.length < best.length) best = r
      }
      boxes = best!
      for (const bx of boxes) {
        bx.faces = computeFaces(g, parts, bx)
        faceCount += bx.faces.filter(Boolean).length
      }
      boxCount += boxes.length
    }
    const zc = n ? round(sz / n) : 0
    let pivot: [number, number, number]
    if (name === 'Head' || name === 'Body') pivot = [split.centerX, round(split.neckY), zc]
    else if (name === 'RightArm' || name === 'LeftArm') {
      const sign = name === 'RightArm' ? 1 : -1
      const armH = n ? topY - (g.y0 + lo[1] * g.s) : 12
      const py = n ? topY - Math.min(2, armH * 0.2) : split.neckY - 2
      pivot = [round(split.centerX + sign * (split.shoulderX + Math.min(1, (n ? (hi[0] - lo[0] + 1) * g.s : 4) * 0.25))), round(py), zc]
    } else {
      const sign = name === 'RightLeg' ? 1 : -1
      const ax = n ? sxAbs / n : 2
      pivot = [round(split.centerX + sign * ax), round(split.crotchY), zc]
    }
    infos.push({ name, pivot, boxes, voxels: n })
  }
  return { grid: g, parts: infos, boxCount, faceCount }
}

function round(v: number) {
  return Math.round(v * 1000) / 1000
}

/** 박스 → 블록벤치 좌표 from/to */
export function boxCoords(g: Grid, b: Box): { from: [number, number, number]; to: [number, number, number] } {
  const r = (v: number) => Math.round(v * 10000) / 10000
  return {
    from: [r(g.x0 + b.a[0] * g.s), r(g.y0 + b.a[1] * g.s), r(g.z0 + b.a[2] * g.s)],
    to: [r(g.x0 + b.b[0] * g.s), r(g.y0 + b.b[1] * g.s), r(g.z0 + b.b[2] * g.s)],
  }
}
