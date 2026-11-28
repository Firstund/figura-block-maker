// 색 줄이기 (median cut)
export function medianCut(flat: number[], k: number): number[][] {
  const n = flat.length / 3
  if (n === 0) return [[200, 200, 200]]
  // 많으면 표본만
  const stepN = Math.max(1, Math.floor(n / 20000))
  const pts: number[][] = []
  for (let i = 0; i < n; i += stepN) pts.push([flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]])
  let boxes: number[][][] = [pts]
  while (boxes.length < k) {
    // 범위가 가장 큰 상자 쪼개기
    let bi = -1, bestRange = -1, bestAx = 0
    boxes.forEach((b, i) => {
      if (b.length < 2) return
      for (let ax = 0; ax < 3; ax++) {
        let mn = 255, mx = 0
        for (const p of b) { if (p[ax] < mn) mn = p[ax]; if (p[ax] > mx) mx = p[ax] }
        if (mx - mn > bestRange) { bestRange = mx - mn; bi = i; bestAx = ax }
      }
    })
    if (bi < 0 || bestRange <= 0) break
    const b = boxes[bi].sort((p, q) => p[bestAx] - q[bestAx])
    const mid = b.length >> 1
    boxes = [...boxes.slice(0, bi), b.slice(0, mid), b.slice(mid), ...boxes.slice(bi + 1)]
  }
  return boxes.filter((b) => b.length).map((b) => {
    const s = [0, 0, 0]
    for (const p of b) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2] }
    return s.map((v) => Math.round(v / b.length))
  })
}

export function nearest(pal: number[][], c: number[]): number[] {
  let best = pal[0], bd = Infinity
  for (const p of pal) {
    const d = (p[0] - c[0]) ** 2 * 0.3 + (p[1] - c[1]) ** 2 * 0.59 + (p[2] - c[2]) ** 2 * 0.11
    if (d < bd) { bd = d; best = p }
  }
  return best
}
