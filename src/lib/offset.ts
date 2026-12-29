// Grows a piece outline outwards (for the bleed line and the artwork clip).

import ClipperLib from 'clipper-lib'

type Pt = [number, number]
const K = 1000

export function offsetOutline(outline: Pt[], by: number): Pt[][] {
  const path = outline.map(([x, y]) => ({ X: Math.round(x * K), Y: Math.round(y * K) }))
  const co = new ClipperLib.ClipperOffset(2, 0.25 * K * Math.max(by, 1e-6) * 0.02)
  co.AddPath(path, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon)
  const out: { X: number; Y: number }[][] = []
  co.Execute(out, by * K)
  return out.map((p) => p.map((q): Pt => [q.X / K, q.Y / K]))
}

export const polyPath = (polys: Pt[][], n: (v: number) => string) => polys.map((p) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join('') + 'Z').join('')
