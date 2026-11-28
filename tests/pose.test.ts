import { describe, expect, it } from 'vitest'
import { normalizeMesh, buildMips, type MeshSource, type TexInfo } from '../src/lib/mesh'
import { boundsOf, detectPose, lowerArms, remapMinecraft, splitHint } from '../src/lib/pose'
import { autoSplit } from '../src/lib/split'
import { finish, makeSolid } from '../src/lib/pipeline'
import { cleanColors, dropFragments, dropThin, speckleRatio, rgbToLab, deltaE } from '../src/lib/colorclean'
import { gidx, type Grid } from '../src/lib/voxel'

function boxTris(min: number[], max: number[]): number[] {
  const [x0, y0, z0] = min
  const [x1, y1, z1] = max
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]
  const q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [3, 7, 6, 2], [0, 1, 5, 4]]
  const out: number[] = []
  for (const [a, b, c, d] of q) out.push(...v[a], ...v[b], ...v[c], ...v[a], ...v[c], ...v[d])
  return out
}
/** 어깨 (sx, 22) 중심으로 arm 을 수평 아래 deg 도로 */
function rotArm(t: number[], sign: number, deg: number): number[] {
  const a = (deg * Math.PI) / 180
  const out = t.slice()
  for (let i = 0; i < t.length; i += 3) {
    const dx = (t[i] - 4 * sign) * sign, dy = t[i + 1] - 22
    const nx = dx * Math.cos(a) + dy * Math.sin(a)
    const ny = -dx * Math.sin(a) + dy * Math.cos(a)
    out[i] = 4 * sign + nx * sign
    out[i + 1] = 22 + ny
  }
  return out
}
/** 팔이 수평에서 deg 도 아래인 사람 (deg 0 = T포즈). 키 32 */
function person(deg: number): MeshSource {
  const pos: number[] = [], col: number[] = []
  const add = (t: number[], c: number[]) => {
    pos.push(...t)
    for (let i = 0; i < t.length / 3; i++) col.push(...c)
  }
  add(boxTris([-4, 24, -4], [4, 32, 4]), [1, 0.8, 0.6])
  add(boxTris([-4, 12, -2], [4, 24, 2]), [0.4, 0.2, 0.6])
  for (const sign of [1, -1]) {
    const arm = sign > 0 ? boxTris([4, 20, -2], [16, 24, 2]) : boxTris([-16, 20, -2], [-4, 24, 2])
    add(rotArm(arm, sign, deg), [1, 0.4, 0.7])
  }
  add(boxTris([-4, 0, -2], [-0.6, 12, 2]), [0.2, 0.2, 0.3])
  add(boxTris([0.6, 0, -2], [4, 12, 2]), [0.2, 0.2, 0.3])
  const p = new Float32Array(pos)
  return { triCount: p.length / 9, positions: p, uvs: null, colors: new Float32Array(col), mat: new Uint16Array(p.length / 9), materials: [{ color: [1, 1, 1], tex: null, alphaCut: 0.5 }] }
}

describe('팔 자세', () => {
  it('T포즈 / A포즈 / 차렷 알아내기', () => {
    const t = normalizeMesh(person(0), { up: 'y', yaw: 0, height: 32 })
    const pt = detectPose(t.mesh, t.bounds, 32)
    expect(pt.kind).toBe('T')
    expect(pt.arms.length).toBe(2)
    for (const a of pt.arms) {
      expect(a.angle).toBeLessThan(12)
      expect(a.pivot[0]).toBeGreaterThan(3)
      expect(a.pivot[0]).toBeLessThan(5.5)
      expect(a.pivot[1]).toBeGreaterThan(20.5)
      expect(a.pivot[1]).toBeLessThan(23.5)
      expect(a.length).toBeGreaterThan(10)
    }
    const a = normalizeMesh(person(45), { up: 'y', yaw: 0, height: 32 })
    expect(detectPose(a.mesh, a.bounds, 32).kind).toBe('A')
    const d = normalizeMesh(person(90), { up: 'y', yaw: 0, height: 32 })
    expect(detectPose(d.mesh, d.bounds, 32).kind).toBe('down')
  })

  it('T포즈 팔 내리기 → 몸 옆에 붙은 팔, 어깨 피벗, 걷기 가능한 부위', () => {
    const t = normalizeMesh(person(0), { up: 'y', yaw: 0, height: 32 })
    const pose = detectPose(t.mesh, t.bounds, 32)
    const m = lowerArms(t.mesh, pose, { target: 90, gap: 0.5 })
    const b = boundsOf(m)
    expect(b.max[0]).toBeLessThan(10) // 원래 16 까지 뻗음
    expect(b.min[0]).toBeGreaterThan(-10)
    expect(b.min[1]).toBeGreaterThan(-0.01)
    // 다시 알아내면 차렷
    expect(detectPose(m, b, 32).kind).toBe('down')
    const g = makeSolid(m, b, { res: 32, height: 32, simplify: 0, colors: 0 })
    const split = autoSplit(g, 32, splitHint(pose, 90))
    expect(split.shoulderX).toBeGreaterThan(3)
    expect(split.shoulderX).toBeLessThan(5.5)
    const r = finish(g, split)
    const arm = r.model.parts.find((p) => p.name === 'RightArm')!
    const body = r.model.parts.find((p) => p.name === 'Body')!
    expect(arm.voxels).toBeGreaterThan(80)
    // 팔 피벗 = 어깨 위쪽
    expect(arm.pivot[1]).toBeGreaterThan(19)
    expect(arm.pivot[0]).toBeGreaterThan(4)
    // 팔 박스들은 세로로 길쭉 (아래로 늘어짐)
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity
    for (const bx of arm.boxes) {
      y0 = Math.min(y0, bx.a[1]); y1 = Math.max(y1, bx.b[1]); x0 = Math.min(x0, bx.a[0]); x1 = Math.max(x1, bx.b[0])
    }
    expect((y1 - y0) / (x1 - x0)).toBeGreaterThan(2)
    expect(body.voxels).toBeGreaterThan(200)
  })

  it('마크 비율: 가랑이 12, 목 24', () => {
    const t = normalizeMesh(person(90), { up: 'y', yaw: 0, height: 32 })
    const pose = detectPose(t.mesh, t.bounds, 32)
    const split = { ...pose.split, crotchY: 10, neckY: 26 }
    const m = remapMinecraft(t.mesh, split, 32)
    const b = boundsOf(m)
    expect(b.max[1]).toBeCloseTo(32)
    expect(b.min[1]).toBeCloseTo(0)
  })
})

function boxGrid(nx: number, ny: number, nz: number): Grid {
  const N = nx * ny * nz
  return { nx, ny, nz, s: 1, x0: 0, y0: 0, z0: 0, solid: new Uint8Array(N), color: new Uint8Array(N * 3), hasColor: new Uint8Array(N), dirColor: new Uint8Array(N * 18), dirHas: new Uint8Array(N * 6) }
}

describe('색 정리', () => {
  it('자글자글한 점은 없애고 눈(확 튀는 색)은 남김', () => {
    const g = boxGrid(14, 14, 14)
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const purple = [120, 60, 160], pink = [200, 110, 180], grey = [130, 120, 135]
    for (let z = 2; z < 12; z++)
      for (let y = 2; y < 12; y++)
        for (let x = 2; x < 12; x++) {
          const id = gidx(g, x, y, z)
          g.solid[id] = 1
          g.hasColor[id] = 1
          const r = rnd()
          const c = r < 0.12 ? pink : r < 0.24 ? grey : purple.map((v) => v + Math.round((rnd() - 0.5) * 20))
          g.color.set(c, id * 3)
        }
    // 앞면(north, z=2)에 노란 눈 1칸
    const eye = gidx(g, 6, 8, 2)
    g.color.set([250, 220, 40], eye * 3)
    const before = speckleRatio(g)
    cleanColors(g, { palette: 12, despeckle: 2, protect: 45 })
    const after = speckleRatio(g)
    expect(before).toBeGreaterThan(0.15)
    expect(after).toBeLessThan(0.03)
    const eyeCol = [g.dirColor[(eye * 6 + 0) * 3], g.dirColor[(eye * 6 + 0) * 3 + 1], g.dirColor[(eye * 6 + 0) * 3 + 2]]
    expect(deltaE(rgbToLab(eyeCol[0], eyeCol[1], eyeCol[2]), rgbToLab(250, 220, 40))).toBeLessThan(15)
  })

  it('떨어진 작은 조각 / 얇은 끈 없애기', () => {
    const g = boxGrid(16, 16, 16)
    for (let z = 3; z < 10; z++) for (let y = 3; y < 13; y++) for (let x = 3; x < 10; x++) g.solid[gidx(g, x, y, z)] = 1
    g.solid[gidx(g, 13, 5, 5)] = 1 // 떨어진 1칸
    g.solid[gidx(g, 13, 6, 5)] = 1
    expect(dropFragments(g, 0.03)).toBe(2)
    // 허리에 매달린 1칸 두께 끈 (x=10..12, y=6)
    for (let x = 10; x < 13; x++) g.solid[gidx(g, x, 6, 6)] = 1
    for (let y = 3; y < 6; y++) g.solid[gidx(g, 12, y, 6)] = 1
    const total = g.solid.reduce((a, b) => a + b, 0)
    const removed = dropThin(g, 32)
    expect(removed).toBe(6)
    expect(g.solid.reduce((a, b) => a + b, 0)).toBe(total - 6)
    // 본체 모서리는 그대로
    expect(g.solid[gidx(g, 3, 3, 3)]).toBe(1)
    expect(g.solid[gidx(g, 9, 12, 9)]).toBe(1)
  })

  it('텍스처 축소(밉): 체크무늬 → 평균색', () => {
    const data = new Uint8ClampedArray(4 * 4 * 4)
    for (let i = 0; i < 16; i++) {
      const on = ((i % 4) + Math.floor(i / 4)) % 2
      data.set(on ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4)
    }
    const t: TexInfo = { w: 4, h: 4, data, flipY: false, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] }
    const m = buildMips(t)
    expect(m[1].w).toBe(2)
    expect(m[1].data[0]).toBeGreaterThan(120)
    expect(m[1].data[0]).toBeLessThan(135)
  })
})

describe('어깨가 높은/팔이 긴 캐릭터', () => {
  it('큰 머리 옆에 붙은 팔도 T포즈로 알아내고, 땅을 뚫지 않게 내림', () => {
    // 큰 머리(14~32) 옆 높이 16~20 에 팔이 붙고 팔 길이가 키만큼 긴 로봇형
    const pos: number[] = []
    const add = (t: number[]) => pos.push(...t)
    add(boxTris([-9, 15, -5], [9, 32, 5]))
    add(boxTris([-5, 9, -3], [5, 15, 3]))
    add(boxTris([-24, 16, -2], [-5, 20, 2]))
    add(boxTris([5, 16, -2], [24, 20, 2]))
    add(boxTris([-4, 0, -2], [-1, 9, 2]))
    add(boxTris([1, 0, -2], [4, 9, 2]))
    const p = new Float32Array(pos)
    const m: MeshSource = { triCount: p.length / 9, positions: p, uvs: null, colors: new Float32Array(p.length).fill(0.8), mat: new Uint16Array(p.length / 9), materials: [{ color: [0.8, 0.8, 0.8], tex: null, alphaCut: 0.5 }] }
    const n = normalizeMesh(m, { up: 'y', yaw: 0, height: 32 })
    const pose = detectPose(n.mesh, n.bounds, 32)
    expect(pose.kind).toBe('T')
    for (const a of pose.arms) expect(Math.abs(a.angle)).toBeLessThan(10)
    const low = lowerArms(n.mesh, pose, { target: 84, gap: 0.5 })
    const b = boundsOf(low)
    expect(b.min[1]).toBeGreaterThan(-0.6)
    expect(b.max[0] - b.min[0]).toBeLessThan(n.bounds.max[0] - n.bounds.min[0] - 8)
  })
})
