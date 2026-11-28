// 전체 변환 단계 묶음
import { buildAtlas, type Atlas } from './atlas'
import { buildBoxes, type BoxModel } from './boxes'
import { type Bounds, type MeshSource } from './mesh'
import { autoSplit, classify, type SplitParams } from './split'
import { cloneGrid, fillInterior, type Grid, propagateColor, simplify, voxelize } from './voxel'

export interface ConvertOptions {
  res: number
  height: number
  simplify: number
  colors: number
}

/** 복셀화 + 내부 채우기 + 다듬기 + 색 퍼뜨리기 */
export function makeSolid(mesh: MeshSource, bounds: Bounds, o: ConvertOptions): Grid {
  const g = voxelize(mesh, bounds, o.res, o.height)
  fillInterior(g)
  const g2 = cloneGrid(g)
  simplify(g2, o.simplify)
  propagateColor(g2)
  return g2
}

export interface Converted {
  grid: Grid
  split: SplitParams
  parts: Uint8Array
  model: BoxModel
  atlas: Atlas
}

export function finish(grid: Grid, split: SplitParams, colors: number): Converted {
  const parts = classify(grid, split)
  const model = buildBoxes(grid, parts, split)
  const atlas = buildAtlas(model, colors)
  return { grid, split, parts, model, atlas }
}

export function convertAll(mesh: MeshSource, bounds: Bounds, o: ConvertOptions, split?: SplitParams): Converted {
  const grid = makeSolid(mesh, bounds, o)
  return finish(grid, split ?? autoSplit(grid, o.height), o.colors)
}

export const FIGURA_LIMITS = [
  { key: 'low', label: '낮음(Low) 512', faces: 512 },
  { key: 'default', label: '기본(Default) 2048', faces: 2048 },
  { key: 'high', label: '높음(High) 4096', faces: 4096 },
] as const

/**
 * 목표 면 수 안에 들어오는 가장 높은 품질 찾기 (해상도 ↓, 다듬기 ↑)
 */
export function autoFit(mesh: MeshSource, bounds: Bounds, base: ConvertOptions, maxFaces: number, split?: SplitParams): { opts: ConvertOptions; result: Converted } {
  const resList = [64, 48, 40, 32, 24, 20, 16, 12].filter((r) => r <= base.res)
  let last: { opts: ConvertOptions; result: Converted } | null = null
  for (const res of resList) {
    for (const simp of [0, 1, 2, 3]) {
      const opts = { ...base, res, simplify: simp }
      const grid = makeSolid(mesh, bounds, opts)
      const r = finish(grid, split ?? autoSplit(grid, opts.height), opts.colors)
      last = { opts, result: r }
      if (r.model.faceCount <= maxFaces && r.atlas.size <= 512) return last
    }
  }
  return last!
}
