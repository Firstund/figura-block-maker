// 표면 샘플링 방식 복셀화 + 내부 채우기 + 다듬기
import { type Bounds, type MeshSource, sampleTex } from './mesh'

/** 방향 번호: 0 north(-Z) 1 south(+Z) 2 west(-X) 3 east(+X) 4 up(+Y) 5 down(-Y) */
export const DIRS: [number, number, number][] = [
  [0, 0, -1],
  [0, 0, 1],
  [-1, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
]
export const DIR_NAMES = ['north', 'south', 'west', 'east', 'up', 'down'] as const

export interface Grid {
  nx: number
  ny: number
  nz: number
  /** 복셀 한 칸 = s 블록벤치 단위 */
  s: number
  /** 격자 원점 (블록벤치 좌표) */
  x0: number
  y0: number
  z0: number
  /** 1 = 채워짐 */
  solid: Uint8Array
  /** 복셀 평균색 (sRGB 0..255), 색 없음이면 hasColor=0 */
  color: Uint8Array
  hasColor: Uint8Array
  /** 방향별 색 (6 × 3) — 그 방향을 바라보는 면에서 온 색 */
  dirColor: Uint8Array
  dirHas: Uint8Array
}

export function gidx(g: { nx: number; ny: number }, x: number, y: number, z: number): number {
  return x + g.nx * (y + g.ny * z)
}

/** 복셀화: 키(height) 를 res 칸으로 */
export function voxelize(mesh: MeshSource, bounds: Bounds, res: number, height: number): Grid {
  const s = height / res
  const ix0 = Math.floor(bounds.min[0] / s) - 1
  const ix1 = Math.ceil(bounds.max[0] / s) + 1
  const iz0 = Math.floor(bounds.min[2] / s) - 1
  const iz1 = Math.ceil(bounds.max[2] / s) + 1
  const nx = ix1 - ix0
  const nz = iz1 - iz0
  const ny = res + 2
  const x0 = ix0 * s
  const z0 = iz0 * s
  const y0 = -s
  const N = nx * ny * nz
  const sum = new Float32Array(N * 4) // r g b count
  const dsum = new Float32Array(N * 6 * 4)
  // 방향별로 가장 바깥(보이는) 쪽 샘플만 모으기: 그 방향 깊이의 최댓값
  const dfront = new Float32Array(N * 6).fill(-Infinity)
  const tol = s * 0.3
  const p = mesh.positions
  const uv = mesh.uvs
  const vc = mesh.colors
  const tmp = [0, 0, 0, 1]
  const step = s * 0.3

  const add = (x: number, y: number, z: number, r: number, g: number, b: number, d: number) => {
    let i = Math.floor((x - x0) / s)
    let j = Math.floor((y - y0) / s)
    let k = Math.floor((z - z0) / s)
    if (i < 0) i = 0
    else if (i >= nx) i = nx - 1
    if (j < 1) j = 1
    else if (j > res) j = res
    if (k < 0) k = 0
    else if (k >= nz) k = nz - 1
    const id = i + nx * (j + ny * k)
    sum[id * 4] += r
    sum[id * 4 + 1] += g
    sum[id * 4 + 2] += b
    sum[id * 4 + 3] += 1
    // 이 방향으로 얼마나 바깥인지
    const depth = d === 0 ? -z : d === 1 ? z : d === 2 ? -x : d === 3 ? x : d === 4 ? y : -y
    const fi = id * 6 + d
    const di = fi * 4
    const front = dfront[fi]
    if (depth > front + tol) {
      // 더 바깥 표면 → 앞의 것(가려진 안쪽 면) 버리기
      dsum[di] = r
      dsum[di + 1] = g
      dsum[di + 2] = b
      dsum[di + 3] = 1
      dfront[fi] = depth
    } else if (depth >= front - tol) {
      dsum[di] += r
      dsum[di + 1] += g
      dsum[di + 2] += b
      dsum[di + 3] += 1
      if (depth > front) dfront[fi] = depth
    }
  }

  for (let t = 0; t < mesh.triCount; t++) {
    const o = t * 9
    const ax = p[o], ay = p[o + 1], az = p[o + 2]
    const bx = p[o + 3], by = p[o + 4], bz = p[o + 5]
    const cx = p[o + 6], cy = p[o + 7], cz = p[o + 8]
    // 법선 → 주 방향
    const ux = bx - ax, uy = by - ay, uz = bz - az
    const wx = cx - ax, wy = cy - ay, wz = cz - az
    const nxv = uy * wz - uz * wy
    const nyv = uz * wx - ux * wz
    const nzv = ux * wy - uy * wx
    const anx = Math.abs(nxv), any = Math.abs(nyv), anz = Math.abs(nzv)
    let d: number
    if (anx >= any && anx >= anz) d = nxv > 0 ? 3 : 2
    else if (any >= anz) d = nyv > 0 ? 4 : 5
    else d = nzv > 0 ? 1 : 0
    // 경계면 위의 점이 바깥 칸으로 새지 않도록 법선 반대(안쪽)로 아주 조금 밀기 (CCW = 바깥 법선)
    const nl = Math.hypot(nxv, nyv, nzv) || 1
    const ex = (-nxv / nl) * s * 0.002, ey = (-nyv / nl) * s * 0.002, ez = (-nzv / nl) * s * 0.002
    const e1 = Math.hypot(ux, uy, uz)
    const e2 = Math.hypot(wx, wy, wz)
    const e3 = Math.hypot(cx - bx, cy - by, cz - bz)
    const n = Math.max(1, Math.min(400, Math.ceil(Math.max(e1, e2, e3) / step)))
    const m = mesh.materials[mesh.mat[t]] ?? mesh.materials[0]
    // 샘플 하나가 덮는 텍스처 영역에 맞는 축소 단계 (자글자글한 색 방지)
    let level = 0
    if (m.tex && uv) {
      const u6 = t * 6
      const du1 = (uv[u6 + 2] - uv[u6]) * m.tex.w, dv1 = (uv[u6 + 3] - uv[u6 + 1]) * m.tex.h
      const du2 = (uv[u6 + 4] - uv[u6]) * m.tex.w, dv2 = (uv[u6 + 5] - uv[u6 + 1]) * m.tex.h
      const texArea = Math.abs(du1 * dv2 - du2 * dv1)
      const worldArea = nl
      if (worldArea > 1e-12 && texArea > 0) {
        const texelsPerUnit = Math.sqrt(texArea / worldArea)
        const span = Math.min(s * 0.5, Math.max(e1, e2, e3) / n) * texelsPerUnit
        level = Math.max(0, Math.min(10, Math.floor(Math.log2(Math.max(1, span)))))
      }
    }
    const sampleAt = (wa: number, wb: number, wc: number) => {
      let r = m.color[0], g = m.color[1], b = m.color[2]
      const c9 = t * 9
      r *= vc[c9] * wa + vc[c9 + 3] * wb + vc[c9 + 6] * wc
      g *= vc[c9 + 1] * wa + vc[c9 + 4] * wb + vc[c9 + 7] * wc
      b *= vc[c9 + 2] * wa + vc[c9 + 5] * wb + vc[c9 + 8] * wc
      if (m.tex && uv) {
        const u6 = t * 6
        const u = uv[u6] * wa + uv[u6 + 2] * wb + uv[u6 + 4] * wc
        const v = uv[u6 + 1] * wa + uv[u6 + 3] * wb + uv[u6 + 5] * wc
        sampleTex(m.tex, u, v, tmp, level)
        if (tmp[3] < m.alphaCut) return
        r *= tmp[0]
        g *= tmp[1]
        b *= tmp[2]
      }
      // 모서리 점도 삼각형 안쪽으로 살짝 (이웃 칸으로 새지 않게)
      const k1 = 0.998, k2 = 0.002 / 3
      const qa = wa * k1 + k2, qb = wb * k1 + k2, qc = wc * k1 + k2
      add(ax * qa + bx * qb + cx * qc + ex, ay * qa + by * qb + cy * qc + ey, az * qa + bz * qb + cz * qc + ez, r, g, b, d)
    }
    if (n === 1) {
      sampleAt(1, 0, 0)
      sampleAt(0, 1, 0)
      sampleAt(0, 0, 1)
      sampleAt(1 / 3, 1 / 3, 1 / 3)
    } else {
      for (let i = 0; i <= n; i++) {
        for (let j = 0; j <= n - i; j++) {
          const wb = i / n
          const wc = j / n
          sampleAt(1 - wb - wc, wb, wc)
        }
      }
    }
  }

  const solid = new Uint8Array(N)
  const color = new Uint8Array(N * 3)
  const hasColor = new Uint8Array(N)
  const dirColor = new Uint8Array(N * 18)
  const dirHas = new Uint8Array(N * 6)
  for (let id = 0; id < N; id++) {
    const c = sum[id * 4 + 3]
    if (c > 0) {
      solid[id] = 1
      hasColor[id] = 1
      for (let k = 0; k < 3; k++) color[id * 3 + k] = toByte(sum[id * 4 + k] / c)
      for (let d = 0; d < 6; d++) {
        const di = (id * 6 + d) * 4
        const dc = dsum[di + 3]
        if (dc > 0) {
          dirHas[id * 6 + d] = 1
          for (let k = 0; k < 3; k++) dirColor[(id * 6 + d) * 3 + k] = toByte(dsum[di + k] / dc)
        }
      }
    }
  }
  return { nx, ny, nz, s, x0, y0, z0, solid, color, hasColor, dirColor, dirHas }
}

function toByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v * 255)))
}

/** 바깥에서 닿지 않는 빈칸을 채움 (속이 꽉 찬 덩어리로) */
export function fillInterior(g: Grid): void {
  const { nx, ny, nz } = g
  const N = nx * ny * nz
  const ext = new Uint8Array(N)
  const q = new Int32Array(N)
  let qh = 0, qt = 0
  const push = (id: number) => {
    if (!ext[id] && !g.solid[id]) {
      ext[id] = 1
      q[qt++] = id
    }
  }
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++)
        if (x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) push(gidx(g, x, y, z))
  while (qh < qt) {
    const id = q[qh++]
    const x = id % nx
    const y = Math.floor(id / nx) % ny
    const z = Math.floor(id / (nx * ny))
    if (x > 0) push(id - 1)
    if (x < nx - 1) push(id + 1)
    if (y > 0) push(id - nx)
    if (y < ny - 1) push(id + nx)
    if (z > 0) push(id - nx * ny)
    if (z < nz - 1) push(id + nx * ny)
  }
  for (let id = 0; id < N; id++) if (!ext[id]) g.solid[id] = 1
}

function neighborCount(g: Grid, x: number, y: number, z: number): number {
  let c = 0
  for (const [dx, dy, dz] of DIRS) {
    const a = x + dx, b = y + dy, cc = z + dz
    if (a < 0 || b < 0 || cc < 0 || a >= g.nx || b >= g.ny || cc >= g.nz) continue
    c += g.solid[gidx(g, a, b, cc)]
  }
  return c
}

/** 다듬기: level 번 반복 — 삐죽한 칸 제거, 움푹한 칸 메우기 */
export function simplify(g: Grid, level: number): void {
  for (let it = 0; it < level; it++) {
    const rm: number[] = []
    const fill: number[] = []
    for (let z = 1; z < g.nz - 1; z++)
      for (let y = 1; y < g.ny - 1; y++)
        for (let x = 1; x < g.nx - 1; x++) {
          const id = gidx(g, x, y, z)
          const n = neighborCount(g, x, y, z)
          if (g.solid[id] && n <= 1) rm.push(id)
          else if (!g.solid[id] && n >= 4) fill.push(id)
        }
    for (const id of rm) g.solid[id] = 0
    for (const id of fill) g.solid[id] = 1
  }
}

/** 색 없는 채워진 칸에 가장 가까운 색을 퍼뜨림 */
export function propagateColor(g: Grid): void {
  const { nx, ny, nz } = g
  const N = nx * ny * nz
  const q = new Int32Array(N)
  let qh = 0, qt = 0
  const seen = new Uint8Array(N)
  for (let id = 0; id < N; id++)
    if (g.solid[id] && g.hasColor[id]) {
      q[qt++] = id
      seen[id] = 1
    }
  if (qt === 0) {
    for (let id = 0; id < N; id++) {
      g.color[id * 3] = g.color[id * 3 + 1] = g.color[id * 3 + 2] = 200
      g.hasColor[id] = 1
    }
    return
  }
  while (qh < qt) {
    const id = q[qh++]
    const x = id % nx
    const y = Math.floor(id / nx) % ny
    const z = Math.floor(id / (nx * ny))
    const nb = [x > 0 ? id - 1 : -1, x < nx - 1 ? id + 1 : -1, y > 0 ? id - nx : -1, y < ny - 1 ? id + nx : -1, z > 0 ? id - nx * ny : -1, z < nz - 1 ? id + nx * ny : -1]
    for (const n of nb) {
      if (n < 0 || seen[n] || !g.solid[n]) continue
      seen[n] = 1
      g.color[n * 3] = g.color[id * 3]
      g.color[n * 3 + 1] = g.color[id * 3 + 1]
      g.color[n * 3 + 2] = g.color[id * 3 + 2]
      g.hasColor[n] = 1
      q[qt++] = n
    }
  }
}

export function cloneGrid(g: Grid): Grid {
  return { ...g, solid: g.solid.slice(), color: g.color.slice(), hasColor: g.hasColor.slice() }
}

/** 이 칸의 d 방향 면 색 */
export function faceColor(g: Grid, id: number, d: number, out: number[]): void {
  if (g.dirHas[id * 6 + d]) {
    const o = (id * 6 + d) * 3
    out[0] = g.dirColor[o]
    out[1] = g.dirColor[o + 1]
    out[2] = g.dirColor[o + 2]
  } else {
    out[0] = g.color[id * 3]
    out[1] = g.color[id * 3 + 1]
    out[2] = g.color[id * 3 + 2]
  }
}
