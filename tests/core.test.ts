import { describe, expect, it } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { normalizeMesh, type MeshSource } from '../src/lib/mesh'
import { convertAll } from '../src/lib/pipeline'
import { buildBBModel } from '../src/lib/bbmodel'
import { buildZip } from '../src/lib/figura'
import { facePixelVoxel } from '../src/lib/atlas'

// 박스 하나를 삼각형 12개로
function boxTris(min: number[], max: number[]): number[] {
  const [x0, y0, z0] = min
  const [x1, y1, z1] = max
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ]
  // 바깥에서 볼 때 반시계(CCW)
  const q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [3, 7, 6, 2], [0, 1, 5, 4]]
  const out: number[] = []
  for (const [a, b, c, d] of q) out.push(...v[a], ...v[b], ...v[c], ...v[a], ...v[c], ...v[d])
  return out
}

/** glTF 방향(얼굴 +Z, 오른팔 -X)의 바닐라 비율 사람 — 부위별 색 다르게 */
function humanoid(): MeshSource {
  const parts: [number[], number[], [number, number, number]][] = [
    [[-4, 24, -4], [4, 32, 4], [1, 0.8, 0.6]], // head
    [[-4, 12, -2], [4, 24, 2], [0, 0, 1]], // body
    [[-8, 12, -2], [-4, 24, 2], [1, 0, 0]], // right arm (glTF -X)
    [[4, 12, -2], [8, 24, 2], [1, 0.5, 0]], // left arm
    [[-4, 0, -2], [-0.6, 12, 2], [0, 1, 0]], // right leg
    [[0.6, 0, -2], [4, 12, 2], [0.6, 0, 1]], // left leg
  ]
  const pos: number[] = []
  const col: number[] = []
  for (const [a, b, c] of parts) {
    const t = boxTris(a, b)
    pos.push(...t)
    for (let i = 0; i < t.length / 3; i++) col.push(...c)
  }
  const p = new Float32Array(pos)
  return { triCount: p.length / 9, positions: p, uvs: null, colors: new Float32Array(col), mat: new Uint16Array(p.length / 9), materials: [{ color: [1, 1, 1], tex: null, alphaCut: 0.5 }] }
}

describe('변환 파이프라인', () => {
  const { mesh, bounds } = normalizeMesh(humanoid(), { up: 'y', yaw: 0, height: 32 })
  const r = convertAll(mesh, bounds, { res: 32, height: 32, simplify: 0, colors: 0 })

  it('정규화: 키 32, 발 0', () => {
    expect(bounds.min[1]).toBeCloseTo(0)
    expect(bounds.max[1]).toBeCloseTo(32)
  })
  it('자동 나누기: 목 ~24, 가랑이 ~12, 몸통 반폭 ~4', () => {
    expect(r.split.neckY).toBeGreaterThan(22)
    expect(r.split.neckY).toBeLessThan(26)
    expect(r.split.crotchY).toBeGreaterThan(10)
    expect(r.split.crotchY).toBeLessThan(14)
    expect(r.split.shoulderX).toBeGreaterThan(3)
    expect(r.split.shoulderX).toBeLessThan(5.5)
  })
  it('부위마다 큐브가 생기고 오른팔은 +X (Blockbench 규칙)', () => {
    const by = Object.fromEntries(r.model.parts.map((p) => [p.name, p]))
    for (const n of ['Head', 'Body', 'RightArm', 'LeftArm', 'RightLeg', 'LeftLeg']) expect(by[n].boxes.length).toBeGreaterThan(0)
    expect(by.RightArm.pivot[0]).toBeGreaterThan(0)
    expect(by.LeftArm.pivot[0]).toBeLessThan(0)
    expect(by.RightLeg.pivot[0]).toBeGreaterThan(0)
    expect(r.model.boxCount).toBeLessThan(20)
  })
  it('오른팔(빨강) 색이 +X 쪽 팔에 들어감', () => {
    const arm = r.model.parts.find((p) => p.name === 'RightArm')!
    const box = arm.boxes[0]
    const uv = r.atlas.uvs.get(box)![3]! // east face
    const t = ((uv.uv[1] + 1) * r.atlas.size + uv.uv[0] + 1) * 4
    expect(r.atlas.data[t]).toBeGreaterThan(200)
    expect(r.atlas.data[t + 1]).toBeLessThan(60)
  })
  it('bbmodel: Figura 파서 조건 충족', () => {
    const bb = buildBBModel(r.model, r.atlas, 'test')
    const j = JSON.parse(bb.text)
    expect(j.meta.format_version.startsWith('4.')).toBe(true)
    expect(j.meta.model_format).toBe('free')
    expect(j.resolution.width).toBe(r.atlas.size)
    const ids = new Set(j.elements.map((e: any) => e.uuid))
    for (const g of j.outliner) for (const c of g.children) expect(ids.has(c)).toBe(true)
    expect(j.outliner.map((g: any) => g.name).sort()).toEqual(['Body', 'Head', 'LeftArm', 'LeftLeg', 'RightArm', 'RightLeg'])
    for (const e of j.elements) {
      expect(e.name.startsWith('blk_')).toBe(true)
      for (const f of Object.values(e.faces) as any[]) {
        if (f.texture === null) continue
        expect(f.texture).toBe(0)
        expect(f.uv[2]).toBeGreaterThan(f.uv[0])
        expect(f.uv[3]).toBeGreaterThan(f.uv[1])
        expect(f.uv[2]).toBeLessThanOrEqual(r.atlas.size)
      }
    }
    expect(j.textures[0].source.startsWith('data:image/png;base64,')).toBe(true)
    const zip = unzipSync(buildZip({ name: 'T', authors: 'a, b', description: '', hideArmor: true, hideCape: true, breathing: true }, bb.text, bb.png))
    expect(Object.keys(zip).sort()).toEqual(['avatar.json', 'model.bbmodel', 'script.lua', 'texture.png'])
    expect(JSON.parse(strFromU8(zip['avatar.json'])).authors).toEqual(['a', 'b'])
    expect(strFromU8(zip['script.lua'])).toContain('vanilla_model.PLAYER:setVisible(false)')
  })
  it('면 픽셀 → 복셀 매핑이 박스 안', () => {
    const b = { part: 0, a: [0, 0, 0] as [number, number, number], b: [3, 4, 5] as [number, number, number], faces: [] }
    for (let d = 0; d < 6; d++) {
      const v = facePixelVoxel(b, d, 0, 0)
      for (let k = 0; k < 3; k++) {
        expect(v[k]).toBeGreaterThanOrEqual(b.a[k])
        expect(v[k]).toBeLessThan(b.b[k])
      }
    }
  })
})

import { faceQuad } from '../src/components/view3d'
describe('면 텍스처 방향 = 3D 면 방향', () => {
  it('픽셀 중심의 3D 위치가 facePixelVoxel 이 고른 칸 안', () => {
    const b = { part: 0, a: [1, 2, 3] as [number, number, number], b: [4, 6, 8] as [number, number, number], faces: [] }
    const N = [[0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0]]
    for (let d = 0; d < 6; d++) {
      const q = faceQuad(b.a, b.b, d)
      const w = d < 2 ? 3 : d < 4 ? 5 : 3
      const h = d < 4 ? 4 : 5
      for (let pv = 0; pv < h; pv++)
        for (let pu = 0; pu < w; pu++) {
          const p = [0, 1, 2].map((k) => q[0][k] + ((pu + 0.5) / w) * (q[1][k] - q[0][k]) + ((pv + 0.5) / h) * (q[3][k] - q[0][k]) - N[d][k] * 0.5)
          const v = facePixelVoxel(b, d, pu, pv)
          expect(v).toEqual(p.map((x) => Math.floor(x)))
        }
    }
  })
})
