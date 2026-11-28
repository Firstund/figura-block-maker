// 색 정리: Lab k-means 팔레트 + 자글자글한 점 없애기 + 떨어진 작은 조각 없애기
import { DIRS, type Grid, gidx } from './voxel'
import { medianCut } from './quantize'

// ---------- Lab ----------
function lin(c: number) {
  c /= 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const R = lin(r), G = lin(g), B = lin(b)
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047
  const y = 0.2126 * R + 0.7152 * G + 0.0722 * B
  const z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const fx = f(x), fy = f(y), fz = f(z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}
export function deltaE(a: number[], b: number[]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export interface CleanOptions {
  /** 팔레트 색 수 (0 = 안 줄임) */
  palette: number
  /** 점 없애기 반복 (0 = 끔) */
  despeckle: number
  /** 이 색차(ΔE) 이상 튀는 점은 눈·입 같은 특징으로 보고 남김 */
  protect: number
}

/** 바깥으로 드러난 면 목록 (id*6+d) */
function exposedFaces(g: Grid): Int32Array {
  const out: number[] = []
  for (let z = 0; z < g.nz; z++)
    for (let y = 0; y < g.ny; y++)
      for (let x = 0; x < g.nx; x++) {
        const id = gidx(g, x, y, z)
        if (!g.solid[id]) continue
        for (let d = 0; d < 6; d++) {
          const [dx, dy, dz] = DIRS[d]
          const a = x + dx, b = y + dy, c = z + dz
          if (a < 0 || b < 0 || c < 0 || a >= g.nx || b >= g.ny || c >= g.nz || !g.solid[gidx(g, a, b, c)]) out.push(id * 6 + d)
        }
      }
  return Int32Array.from(out)
}

function faceRGB(g: Grid, f: number): [number, number, number] {
  const id = (f / 6) | 0, d = f % 6
  if (g.dirHas[f]) return [g.dirColor[f * 3], g.dirColor[f * 3 + 1], g.dirColor[f * 3 + 2]]
  void d
  return [g.color[id * 3], g.color[id * 3 + 1], g.color[id * 3 + 2]]
}

/** Lab k-means (median cut 로 시작) — 작은 튀는 색(눈 등)은 따로 몇 개 더 남김 */
export function kmeansLab(rgbs: number[][], k: number, iters = 8): number[][] {
  if (!rgbs.length) return [[200, 200, 200]]
  const flat: number[] = []
  for (const c of rgbs) flat.push(c[0], c[1], c[2])
  const labs = rgbs.map((c) => rgbToLab(c[0], c[1], c[2]))
  let cent: number[][] = medianCut(flat, k).map((c) => rgbToLab(c[0], c[1], c[2]))
  const step = Math.max(1, Math.floor(labs.length / 30000))
  const assign = new Int32Array(labs.length)
  for (let it = 0; it < iters; it++) {
    const sum = cent.map(() => [0, 0, 0, 0])
    for (let i = 0; i < labs.length; i += step) {
      let best = 0, bd = Infinity
      for (let c = 0; c < cent.length; c++) {
        const d = (labs[i][0] - cent[c][0]) ** 2 + (labs[i][1] - cent[c][1]) ** 2 + (labs[i][2] - cent[c][2]) ** 2
        if (d < bd) { bd = d; best = c }
      }
      assign[i] = best
      const sm = sum[best]
      sm[0] += labs[i][0]; sm[1] += labs[i][1]; sm[2] += labs[i][2]; sm[3]++
    }
    cent = cent.map((c, i) => (sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : c))
  }
  // 팔레트로 표현이 잘 안 되는 튀는 색 (눈, 입 등) → 최대 4개 더
  const out: number[][] = []
  for (let i = 0; i < labs.length; i += step) {
    let bd = Infinity
    for (const c of cent) bd = Math.min(bd, deltaE(labs[i], c))
    if (bd > 22) out.push(labs[i])
  }
  if (out.length >= 3) {
    const extra: number[][] = []
    for (const o of out) {
      if (extra.length >= 4) break
      if (extra.every((e) => deltaE(e, o) > 22)) extra.push(o)
    }
    cent.push(...extra)
  }
  // Lab → 가장 가까운 실제 색(평균 RGB) 으로 팔레트 만들기
  const sums = cent.map(() => [0, 0, 0, 0])
  for (let i = 0; i < labs.length; i++) {
    const c = nearestIdx(cent, labs[i])
    sums[c][0] += rgbs[i][0]; sums[c][1] += rgbs[i][1]; sums[c][2] += rgbs[i][2]; sums[c][3]++
  }
  // 거의 같은 색(ΔE<10)은 합치기 → 평평한 스킨 느낌
  const items = sums.filter((s) => s[3]).map((s) => ({ rgb: [s[0] / s[3], s[1] / s[3], s[2] / s[3]], n: s[3] }))
  for (;;) {
    let bi = -1, bj = -1, bd = 10
    const L = items.map((it) => rgbToLab(it.rgb[0], it.rgb[1], it.rgb[2]))
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const d = deltaE(L[i], L[j])
        if (d < bd) { bd = d; bi = i; bj = j }
      }
    if (bi < 0) break
    const a = items[bi], b = items[bj], n = a.n + b.n
    a.rgb = [0, 1, 2].map((k) => (a.rgb[k] * a.n + b.rgb[k] * b.n) / n)
    a.n = n
    items.splice(bj, 1)
  }
  return items.map((it) => it.rgb.map((v) => Math.round(v)))
}

function nearestIdx(cent: number[][], lab: number[]) {
  let best = 0, bd = Infinity
  for (let c = 0; c < cent.length; c++) {
    const d = (lab[0] - cent[c][0]) ** 2 + (lab[1] - cent[c][1]) ** 2 + (lab[2] - cent[c][2]) ** 2
    if (d < bd) { bd = d; best = c }
  }
  return best
}

/** 면 f 의 같은 방향 이웃 면들 (표면을 따라 8방향) */
function faceNeighbors(g: Grid, f: number, faceIdx: Map<number, number>): number[] {
  const id = (f / 6) | 0, d = f % 6
  const x = id % g.nx, y = Math.floor(id / g.nx) % g.ny, z = Math.floor(id / (g.nx * g.ny))
  const n = DIRS[d]
  // 면과 나란한 두 축
  const axes = [0, 1, 2].filter((k) => n[k] === 0)
  const out: number[] = []
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      if (!a && !b) continue
      const p = [x, y, z]
      p[axes[0]] += a
      p[axes[1]] += b
      // 같은 층 → 한 칸 바깥(덮인 경우) → 한 칸 안쪽(파인 경우)
      for (const off of [0, 1, -1]) {
        const q = [p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off]
        if (q[0] < 0 || q[1] < 0 || q[2] < 0 || q[0] >= g.nx || q[1] >= g.ny || q[2] >= g.nz) continue
        const fid = gidx(g, q[0], q[1], q[2]) * 6 + d
        if (faceIdx.has(fid)) {
          out.push(fid)
          break
        }
      }
    }
  return out
}

/** 팔레트로 줄이고 자글자글한 점을 주변 색으로. grid 를 직접 바꿈. 팔레트 반환 */
export function cleanColors(g: Grid, o: CleanOptions): number[][] {
  const faces = exposedFaces(g)
  if (!faces.length) return []
  const rgbs = Array.from(faces, (f) => faceRGB(g, f))
  const faceIdx = new Map<number, number>()
  faces.forEach((f, i) => faceIdx.set(f, i))
  let pal: number[][]
  let idx: Int32Array
  if (o.palette > 0) {
    pal = kmeansLab(rgbs, o.palette)
    const palLab = pal.map((c) => rgbToLab(c[0], c[1], c[2]))
    idx = Int32Array.from(rgbs, (c) => nearestIdx(palLab, rgbToLab(c[0], c[1], c[2])))
  } else {
    // 팔레트 없이: 색 자체를 키로
    const keyMap = new Map<number, number>()
    pal = []
    idx = Int32Array.from(rgbs, (c) => {
      const k = (c[0] << 16) | (c[1] << 8) | c[2]
      if (!keyMap.has(k)) {
        keyMap.set(k, pal.length)
        pal.push(c)
      }
      return keyMap.get(k)!
    })
  }
  const palLab = pal.map((c) => rgbToLab(c[0], c[1], c[2]))
  // 점 없애기: 이웃 다수결
  const nb = Array.from(faces, (f) => faceNeighbors(g, f, faceIdx).map((x) => faceIdx.get(x)!))
  const SIM = 12 // 이 색차 안이면 "같은 색"으로 셈
  const simCache = new Map<number, boolean>()
  const similar = (a: number, b: number) => {
    if (a === b) return true
    const k = a < b ? a * 65536 + b : b * 65536 + a
    let v = simCache.get(k)
    if (v === undefined) {
      v = deltaE(palLab[a], palLab[b]) < SIM
      simCache.set(k, v)
    }
    return v
  }
  for (let it = 0; it < o.despeckle; it++) {
    // 색마다: 몇 번 나오고 그중 몇 개가 외톨이인지 → 여기저기 흩뿌려진 색은 '노이즈'라 보호 안 함
    const total = new Map<number, number>(), alone = new Map<number, number>()
    for (let i = 0; i < faces.length; i++) {
      const me = idx[i]
      total.set(me, (total.get(me) ?? 0) + 1)
      let own = 0
      for (const j of nb[i]) if (similar(idx[j], me)) own++
      if (own <= 1) alone.set(me, (alone.get(me) ?? 0) + 1)
    }
    const rare = Math.max(6, faces.length * 0.004)
    const isNoise = (c: number) => (total.get(c) ?? 0) > rare && (alone.get(c) ?? 0) / (total.get(c) ?? 1) > 0.3
    const next = idx.slice()
    for (let i = 0; i < faces.length; i++) {
      const ns = nb[i]
      if (ns.length < 3) continue
      const me = idx[i]
      // 비슷한 색끼리 묶어서 센 지지 수
      let own = 0
      for (const j of ns) if (similar(idx[j], me)) own++
      let maj = -1, mc = 0
      const tried = new Set<number>()
      for (const j of ns) {
        const c = idx[j]
        if (tried.has(c)) continue
        tried.add(c)
        let n = 0
        for (const k of ns) if (similar(idx[k], c)) n++
        // 같은 지지면 정확히 같은 색이 많은 쪽
        if (n > mc) { mc = n; maj = c }
      }
      if (maj < 0 || maj === me) continue
      const lonely = own <= 1 && mc >= Math.max(3, ns.length * 0.45)
      const thin = own <= 2 && mc >= Math.max(4, ns.length * 0.55)
      // 거의 같은 색 얼룩(음영 차이)은 다수 색으로 평평하게
      const flat = similar(me, maj) && mc > own
      if (!lonely && !thin && !flat) continue
      // 눈·입처럼 확 튀는 색은 남김
      if (!flat && !isNoise(me) && deltaE(palLab[me], palLab[maj]) >= o.protect) continue
      next[i] = maj
    }
    idx = next
  }
  // 결과 쓰기
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i]
    const c = pal[idx[i]]
    g.dirColor[f * 3] = c[0]
    g.dirColor[f * 3 + 1] = c[1]
    g.dirColor[f * 3 + 2] = c[2]
    g.dirHas[f] = 1
  }
  if (o.palette > 0) {
    for (let id = 0; id < g.solid.length; id++) {
      if (!g.solid[id]) continue
      const lab = rgbToLab(g.color[id * 3], g.color[id * 3 + 1], g.color[id * 3 + 2])
      const c = pal[nearestIdx(palLab, lab)]
      g.color[id * 3] = c[0]
      g.color[id * 3 + 1] = c[1]
      g.color[id * 3 + 2] = c[2]
    }
  }
  return pal
}

/** 표면 색 얼룩 정도: 이웃 다수와 다른 면 비율 (테스트/표시용) */
export function speckleRatio(g: Grid): number {
  const faces = exposedFaces(g)
  const faceIdx = new Map<number, number>()
  faces.forEach((f, i) => faceIdx.set(f, i))
  let bad = 0, n = 0
  for (let i = 0; i < faces.length; i++) {
    const ns = faceNeighbors(g, faces[i], faceIdx)
    if (ns.length < 4) continue
    n++
    const me = rgbToLab(...faceRGB(g, faces[i]))
    let same = 0
    for (const j of ns) if (deltaE(me, rgbToLab(...faceRGB(g, j))) < 8) same++
    if (same <= 1) bad++
  }
  return n ? bad / n : 0
}

/** 6방향으로 이어진 덩어리 중 가장 큰 것의 frac 보다 작은 떨어진 조각 지우기. 지운 칸 수 반환 */
export function dropFragments(g: Grid, frac: number): number {
  const N = g.solid.length
  const comp = new Int32Array(N).fill(-1)
  const sizes: number[] = []
  const q = new Int32Array(N)
  for (let s0 = 0; s0 < N; s0++) {
    if (!g.solid[s0] || comp[s0] >= 0) continue
    const c = sizes.length
    let qh = 0, qt = 0
    q[qt++] = s0
    comp[s0] = c
    while (qh < qt) {
      const id = q[qh++]
      const x = id % g.nx, y = Math.floor(id / g.nx) % g.ny, z = Math.floor(id / (g.nx * g.ny))
      const nbs = [x > 0 ? id - 1 : -1, x < g.nx - 1 ? id + 1 : -1, y > 0 ? id - g.nx : -1, y < g.ny - 1 ? id + g.nx : -1, z > 0 ? id - g.nx * g.ny : -1, z < g.nz - 1 ? id + g.nx * g.ny : -1]
      for (const n of nbs)
        if (n >= 0 && g.solid[n] && comp[n] < 0) {
          comp[n] = c
          q[qt++] = n
        }
    }
    sizes.push(qt)
  }
  if (sizes.length <= 1) return 0
  const big = Math.max(...sizes)
  let removed = 0
  for (let id = 0; id < N; id++)
    if (g.solid[id] && sizes[comp[id]] < big * frac) {
      g.solid[id] = 0
      removed++
    }
  return removed
}

/**
 * 얇은 끈·줄 깎기: 가로(x,z)로 1칸 두께인 돌출부 중 작은 덩어리 지우기.
 * (열림 연산: 가로 3×3 침식 → 팽창, 사라진 부분 중 maxVoxels 이하 덩어리만 지움)
 */
export function dropThin(g: Grid, maxVoxels: number): number {
  const { nx, ny, nz } = g
  const N = nx * ny * nz
  const at = (x: number, y: number, z: number) => x >= 0 && z >= 0 && x < nx && z < nz && g.solid[gidx(g, x, y, z)] === 1
  const er = new Uint8Array(N)
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++)
        {
          let all = true
          for (let a = -1; a <= 1 && all; a++) for (let c = -1; c <= 1 && all; c++) if (!at(x + a, y, z + c)) all = false
          if (all) er[gidx(g, x, y, z)] = 1
        }
  const op = new Uint8Array(N)
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const id = gidx(g, x, y, z)
        if (!g.solid[id]) continue
        let hit = false
        for (let a = -1; a <= 1 && !hit; a++)
          for (let c = -1; c <= 1 && !hit; c++) {
            const xa = x + a, zc = z + c
            if (xa >= 0 && zc >= 0 && xa < nx && zc < nz && er[gidx(g, xa, y, zc)]) hit = true
          }
        if (hit) op[id] = 1
      }
  // 사라진 칸들 덩어리
  const seen = new Uint8Array(N)
  const q = new Int32Array(N)
  let removed = 0
  for (let s0 = 0; s0 < N; s0++) {
    if (!g.solid[s0] || op[s0] || seen[s0]) continue
    let qh = 0, qt = 0
    q[qt++] = s0
    seen[s0] = 1
    while (qh < qt) {
      const id = q[qh++]
      const x = id % nx, y = Math.floor(id / nx) % ny, z = Math.floor(id / (nx * ny))
      const nbs = [x > 0 ? id - 1 : -1, x < nx - 1 ? id + 1 : -1, y > 0 ? id - nx : -1, y < ny - 1 ? id + nx : -1, z > 0 ? id - nx * ny : -1, z < nz - 1 ? id + nx * ny : -1]
      for (const n of nbs)
        if (n >= 0 && g.solid[n] && !op[n] && !seen[n]) {
          seen[n] = 1
          q[qt++] = n
        }
    }
    if (qt <= maxVoxels) {
      for (let k = 0; k < qt; k++) g.solid[q[k]] = 0
      removed += qt
    }
  }
  return removed
}
