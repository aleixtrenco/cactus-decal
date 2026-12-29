// Pairs the pieces of one cut-file layout with the pieces of another
// (a design drawn for one bike, or an uploaded kit, onto the customer's
// model): same side, same part where the part is known, then the closest in
// place and size within that side of the layout.

import type { PieceSide, TemplatePiece } from './templates'

type Pt = [number, number]
interface Box {
  x: number
  y: number
  w: number
  h: number
}

const boxOf = (p: Pt[]): Box => {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const [x, y] of p) {
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x)
    y1 = Math.max(y1, y)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

// Each side's area of a layout (the bike's right side, left side, centre).
export function sideBoxes(pieces: TemplatePiece[]) {
  const groups = new Map<PieceSide, Box>()
  for (const side of ['right', 'left', 'center'] as PieceSide[]) {
    const ps = pieces.filter((p) => p.side === side)
    if (ps.length) groups.set(side, boxOf(ps.flatMap((p) => [[p.bbox.x, p.bbox.y], [p.bbox.x + p.bbox.w, p.bbox.y + p.bbox.h]] as Pt[])))
  }
  return groups
}

// Where a piece sits within its side of the layout (0–1), and its size.
export function layoutOf(pieces: TemplatePiece[]) {
  const groups = sideBoxes(pieces)
  return (p: TemplatePiece) => {
    const g = groups.get(p.side)!
    return { cx: (p.bbox.x + p.bbox.w / 2 - g.x) / (g.w || 1), cy: (p.bbox.y + p.bbox.h / 2 - g.y) / (g.h || 1), w: p.bbox.w / (g.w || 1), h: p.bbox.h / (g.h || 1) }
  }
}

const MAIN = ['shroud', 'sidePlate', 'rearFender', 'frontFender', 'frontPlate']

// Pairs pieces of the customer's template with pieces of the picture, on the
// same side: the main parts with the same part first, then the rest by place
// and size. A picture piece far bigger than its partner is several pieces
// touching each other, so it isn't used as one.
export function match(source: TemplatePiece[], target: TemplatePiece[]) {
  const ls = layoutOf(source)
  const lt = layoutOf(target)
  const usedT = new Set<number>()
  const usedS = new Set<number>()
  const out: { t: TemplatePiece; s: TemplatePiece }[] = []
  const run = (ok: (t: TemplatePiece, s: TemplatePiece) => boolean, limit: number) => {
    const pairs: { t: TemplatePiece; s: TemplatePiece; score: number }[] = []
    for (const t of target)
      for (const s of source) {
        if (usedT.has(t.id) || usedS.has(s.id) || s.side !== t.side || !ok(t, s)) continue
        const a = lt(t)
        const b = ls(s)
        if (b.w > a.w * 2 + 0.08 || b.h > a.h * 2 + 0.08) continue
        pairs.push({ t, s, score: 2.5 * Math.hypot(a.cx - b.cx, a.cy - b.cy) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) })
      }
    pairs.sort((a, b) => a.score - b.score)
    for (const p of pairs) {
      if (p.score > limit || usedT.has(p.t.id) || usedS.has(p.s.id)) continue
      usedT.add(p.t.id)
      usedS.add(p.s.id)
      out.push(p)
    }
  }
  run((t, s) => MAIN.includes(t.role) && t.role === s.role, 2.5)
  run((t, s) => !MAIN.includes(t.role) && !MAIN.includes(s.role), 1.2)
  run(() => true, 0.9)
  return out
}
