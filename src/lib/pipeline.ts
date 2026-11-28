// 전체 변환 단계 묶음
import { buildAtlas, type Atlas } from './atlas'
import { buildBoxes, type BoxModel } from './boxes'
import { type Bounds, type MeshSource } from './mesh'
import { autoSplit, classify, type SplitParams } from './split'
import { cleanColors, dropFragments, dropThin } from './colorclean'
import { cloneGrid, fillInterior, type Grid, propagateColor, simplify, voxelize } from './voxel'

export interface ConvertOptions {
  res: number
  height: number
  simplify: number
  /** 팔레트 색 수 (Lab k-means, 0 = 원본 색) */
  colors: number
  /** 자글자글한 점 없애기 0~3 */
  despeckle?: number
  /** 떨어진 작은 조각 지우기: 가장 큰 덩어리의 이 비율 미만 (0 = 끔) */
  dropFrac?: number
  /** 얇은 끈 깎기: 이 칸 수 이하 덩어리 (0 = 끔) */
  thin?: number
}

export const PROTECT_BY_LEVEL = [0, 35, 45, 60]

/** 복셀화 + 내부 채우기 + 조각 정리 + 다듬기 + 색 퍼뜨리기 + 색 정리 */
export function makeSolid(mesh: MeshSource, bounds: Bounds, o: ConvertOptions): Grid {
  const g = voxelize(mesh, bounds, o.res, o.height)
  fillInterior(g)
  const g2 = cloneGrid(g)
  if (o.dropFrac) dropFragments(g2, o.dropFrac)
  if (o.thin) {
    dropThin(g2, o.thin)
    if (o.dropFrac) dropFragments(g2, o.dropFrac)
  }
  simplify(g2, o.simplify)
  propagateColor(g2)
  const lv = o.despeckle ?? 0
  if (o.colors > 0 || lv > 0) cleanColors(g2, { palette: o.colors, despeckle: lv, protect: PROTECT_BY_LEVEL[lv] ?? 45 })
  return g2
}

export interface Converted {
  grid: Grid
  split: SplitParams
  parts: Uint8Array
  model: BoxModel
  atlas: Atlas
}

/** colors: 아틀라스에서 한 번 더 median cut (보통 0 — 색은 makeSolid 에서 이미 정리) */
export function finish(grid: Grid, split: SplitParams, colors = 0): Converted {
  const parts = classify(grid, split)
  const model = buildBoxes(grid, parts, split)
  const atlas = buildAtlas(model, colors)
  return { grid, split, parts, model, atlas }
}

export function convertAll(mesh: MeshSource, bounds: Bounds, o: ConvertOptions, split?: SplitParams): Converted {
  const grid = makeSolid(mesh, bounds, o)
  return finish(grid, split ?? autoSplit(grid, o.height))
}

export const FIGURA_LIMITS = [
  { key: 'low', label: '낮음(Low) 512', faces: 512 },
  { key: 'default', label: '기본(Default) 2048', faces: 2048 },
  { key: 'high', label: '높음(High) 4096', faces: 4096 },
] as const

/**
 * 목표 면 수 안에 들어오는 가장 높은 품질 찾기 (해상도 ↓, 다듬기 ↑)
 */
export function autoFit(mesh: MeshSource, bounds: Bounds, base: ConvertOptions, maxFaces: number, split?: Partial<SplitParams>): { opts: ConvertOptions; result: Converted } {
  const resList = [64, 48, 40, 32, 24, 20, 16, 12].filter((r) => r <= base.res)
  let last: { opts: ConvertOptions; result: Converted } | null = null
  for (const res of resList) {
    for (const simp of [0, 1, 2, 3]) {
      const opts = { ...base, res, simplify: simp }
      const grid = makeSolid(mesh, bounds, opts)
      const r = finish(grid, autoSplit(grid, opts.height, split))
      last = { opts, result: r }
      if (r.model.faceCount <= maxFaces && r.atlas.size <= 512) return last
    }
  }
  return last!
}
