// 보이는 면마다 픽셀 영역을 잡아 텍스처 한 장(아틀라스)으로 굽기
import type { Box, BoxModel } from './boxes'
import { faceColor, gidx } from './voxel'
import { medianCut, nearest } from './quantize'

export interface FaceUV {
  /** 픽셀 좌표 [x1,y1,x2,y2] */
  uv: [number, number, number, number]
}

export interface Atlas {
  size: number
  /** RGBA */
  data: Uint8ClampedArray
  /** box → 6면 uv (보이지 않는 면은 null) */
  uvs: Map<Box, (FaceUV | null)[]>
  palette: number
}

/** 면 d 의 크기(픽셀): [가로(u), 세로(v)] */
export function faceSize(b: Box, d: number): [number, number] {
  const w = b.b[0] - b.a[0]
  const h = b.b[1] - b.a[1]
  const dz = b.b[2] - b.a[2]
  switch (d) {
    case 0:
    case 1:
      return [w, h]
    case 2:
    case 3:
      return [dz, h]
    default:
      return [w, dz]
  }
}

/**
 * 면의 픽셀 (pu,pv) → 복셀 좌표. Blockbench(마크) 규칙:
 * north: u→-X, south: u→+X, west: u→+Z, east: u→-Z (옆면 v→-Y)
 * up: u→+X, v→+Z / down: u→+X, v→-Z
 */
export function facePixelVoxel(b: Box, d: number, pu: number, pv: number): [number, number, number] {
  const [x0, y0, z0] = b.a
  const [x1, y1, z1] = b.b
  switch (d) {
    case 0:
      return [x1 - 1 - pu, y1 - 1 - pv, z0]
    case 1:
      return [x0 + pu, y1 - 1 - pv, z1 - 1]
    case 2:
      return [x0, y1 - 1 - pv, z0 + pu]
    case 3:
      return [x1 - 1, y1 - 1 - pv, z1 - 1 - pu]
    case 4:
      return [x0 + pu, y1 - 1, z0 + pv]
    default:
      return [x0 + pu, y0, z1 - 1 - pv]
  }
}

export function buildAtlas(model: BoxModel, colors: number): Atlas {
  const g = model.grid
  type R = { box: Box; d: number; w: number; h: number; x: number; y: number }
  const rects: R[] = []
  for (const p of model.parts)
    for (const box of p.boxes)
      for (let d = 0; d < 6; d++) {
        if (!box.faces[d]) continue
        const [w, h] = faceSize(box, d)
        rects.push({ box, d, w, h, x: 0, y: 0 })
      }
  rects.sort((a, b) => b.h - a.h || b.w - a.w)
  // 가장 작은 2의 거듭제곱 정사각형에 선반(shelf) 방식으로 채우기
  let size = 16
  for (;;) {
    let x = 0, y = 0, rowH = 0, fits = true
    for (const r of rects) {
      if (r.w > size) { fits = false; break }
      if (x + r.w > size) { x = 0; y += rowH; rowH = 0 }
      r.x = x
      r.y = y
      x += r.w
      rowH = Math.max(rowH, r.h)
      if (y + r.h > size) { fits = false; break }
    }
    if (fits) break
    size *= 2
    if (size > 8192) throw new Error('텍스처가 너무 커요. 해상도를 낮춰 주세요.')
  }
  // 면 색 모으기
  const tmp = [0, 0, 0]
  const pix: { r: R; cols: Uint8Array }[] = []
  const all: number[] = []
  for (const r of rects) {
    const cols = new Uint8Array(r.w * r.h * 3)
    for (let pv = 0; pv < r.h; pv++)
      for (let pu = 0; pu < r.w; pu++) {
        const [vx, vy, vz] = facePixelVoxel(r.box, r.d, pu, pv)
        faceColor(g, gidx(g, vx, vy, vz), r.d, tmp)
        const o = (pv * r.w + pu) * 3
        cols[o] = tmp[0]
        cols[o + 1] = tmp[1]
        cols[o + 2] = tmp[2]
        all.push(tmp[0], tmp[1], tmp[2])
      }
    pix.push({ r, cols })
  }
  let palette: number[][] | null = null
  if (colors > 0) palette = medianCut(all, colors)
  const data = new Uint8ClampedArray(size * size * 4)
  const uvs = new Map<Box, (FaceUV | null)[]>()
  for (const { r, cols } of pix) {
    for (let pv = 0; pv < r.h; pv++)
      for (let pu = 0; pu < r.w; pu++) {
        const o = (pv * r.w + pu) * 3
        let c = [cols[o], cols[o + 1], cols[o + 2]]
        if (palette) c = nearest(palette, c)
        const t = ((r.y + pv) * size + r.x + pu) * 4
        data[t] = c[0]
        data[t + 1] = c[1]
        data[t + 2] = c[2]
        data[t + 3] = 255
      }
    let arr = uvs.get(r.box)
    if (!arr) {
      arr = [null, null, null, null, null, null]
      uvs.set(r.box, arr)
    }
    arr[r.d] = { uv: [r.x, r.y, r.x + r.w, r.y + r.h] }
  }
  return { size, data, uvs, palette: palette ? palette.length : 0 }
}
