// Ready-made logo positions on each part, and how big an item prints.
//
// Positions are found from the part's real cut outline: the roomiest spots
// inside it, spread apart, numbered from the biggest. A logo placed on one
// is sized to fit inside the outline there.
//
// Print size is estimated from the bike: the template pieces are placed on
// a side view of the bike, which is about BIKE_MM long. Good enough to warn
// about blurry photos; the production file uses the template's exact size.

import { anchorBox, layerAspect } from './graphics'
import { apply, panelKey, panelsFor, pieceToWorld, type BikeTemplate, type TemplatePiece } from './templates'
import { pieceIdOf, type KitConfig, type Layer, type LayerPanel } from '../store/config'

type Pt = [number, number]
// A spot in the layer's own coordinates (x, y as on the layer) with the
// radius of free room around it in the layer's size units.
export interface Spot {
  x: number
  y: number
  r: number
}

// World units (side view) per bike length: the 3D fit spans -1.2..1.17.
const WORLD_LENGTH = 2.37
const BIKE_MM = 2180
export const MM_PER_WORLD = BIKE_MM / WORLD_LENGTH

function inside(p: Pt, poly: Pt[]) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}
function edgeDist(p: Pt, poly: Pt[]) {
  let d = Infinity
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j]
    const [bx, by] = poly[i]
    const dx = bx - ax
    const dy = by - ay
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1)))
    d = Math.min(d, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy))
  }
  return d
}

// Up to `n` roomy, spread-out spots inside the polygons (same units).
function spotsIn(polys: Pt[][], n: number): { p: Pt; r: number }[] {
  const all = polys.flat()
  if (!all.length) return []
  const xs = all.map((p) => p[0])
  const ys = all.map((p) => p[1])
  const x0 = Math.min(...xs)
  const y0 = Math.min(...ys)
  const w = Math.max(...xs) - x0
  const h = Math.max(...ys) - y0
  const G = 36
  const cand: { p: Pt; r: number }[] = []
  for (let i = 0; i < G; i++)
    for (let j = 0; j < G; j++) {
      const p: Pt = [x0 + ((i + 0.5) / G) * w, y0 + ((j + 0.5) / G) * h]
      const poly = polys.find((q) => inside(p, q))
      if (poly) cand.push({ p, r: edgeDist(p, poly) })
    }
  const max = Math.max(0, ...cand.map((c) => c.r))
  const chosen: { p: Pt; r: number }[] = []
  while (chosen.length < n) {
    let best: { p: Pt; r: number } | null = null
    let score = 0
    for (const c of cand) {
      if (c.r < max * 0.35) continue
      // Room around the spot, but never on top of a spot already chosen.
      const apart = Math.min(...chosen.map((q) => Math.hypot(c.p[0] - q.p[0], c.p[1] - q.p[1]) - q.r), Infinity)
      if (apart < c.r * 0.9) continue
      const s = Math.min(c.r, apart * 0.75)
      if (s > score) {
        score = s
        best = c
      }
    }
    if (!best) break
    chosen.push(best)
  }
  return chosen
}

export interface SpotMap {
  spots: Spot[]
  // The part's outline(s) in the same coordinates (x right, y up), for
  // drawing a small picture of where each spot is.
  polys: Pt[][]
  // Layer size units per coordinate unit across (x) and up (y).
  aspect: number
}

const cache = new Map<string, SpotMap>()

// The numbered logo positions of a part (whole-kit layers have none).
export function logoSpots(panel: LayerPanel, template: BikeTemplate | undefined, cfg: Pick<KitConfig, 'bikeId'>): SpotMap {
  const none: SpotMap = { spots: [], polys: [], aspect: 1 }
  if (!template || panel === 'kit') return none
  const key = `${template.bikeId}|${template.pieces.length}|${panel}`
  const hit = cache.get(key)
  if (hit) return hit
  let out = none
  const pid = pieceIdOf(panel)
  if (pid !== null) {
    // A single piece: x, y across its bounding box (y up), size relative to
    // its smaller side.
    const p = template.pieces.find((q) => q.id === pid)
    if (p) {
      const { x, y, w, h } = p.bbox
      const m = Math.min(w, h)
      out = {
        spots: spotsIn([p.outline as Pt[]], 6).map((s) => ({ x: (s.p[0] - x) / w, y: 1 - (s.p[1] - y) / h, r: s.r / m })),
        polys: [(p.outline as Pt[]).map(([px, py]): Pt => [(px - x) / w, 1 - (py - y) / h])],
        aspect: w / h,
      }
    }
  } else {
    // A main panel: its right-side pieces on the side view (world, y up),
    // relative to the panel's box as layers are.
    const pieces = template.pieces.filter((p: TemplatePiece) => p.side !== 'left' && p.parent === undefined && p.role !== 'ignore' && panelKey(p, template.pieces) === panel)
    const world = pieces.map((p) => {
      const m = pieceToWorld(p, template.pieces)
      return (p.outline as Pt[]).map((q) => apply(m, q))
    })
    const b = anchorBox(panelsFor(cfg)[panel as 'shroud'])
    const w = b.x1 - b.x0 || 1
    const h = b.y1 - b.y0 || 1
    out = {
      spots: spotsIn(world, 6).map((s) => ({ x: (s.p[0] - b.x0) / w, y: (s.p[1] - b.y0) / h, r: s.r / h })),
      polys: world.map((poly) => poly.map(([px, py]): Pt => [(px - b.x0) / w, (py - b.y0) / h])),
      aspect: w / h,
    }
  }
  if (out.spots.length) cache.set(key, out)
  return out
}

// A layer moved onto a spot, sized to fit inside the room there.
export function placeOnSpot(l: Layer, s: Spot): Partial<Layer> {
  const a = layerAspect(l)
  // Height of a box with this aspect that fits in a circle of radius r.
  const size = (2 * s.r * 0.85) / Math.sqrt(1 + a * a)
  return { x: s.x, y: s.y, size, rotation: 0 }
}

// How tall a layer prints, in millimetres (estimated).
export function printedHeightMm(l: Layer, template: BikeTemplate | undefined, cfg: Pick<KitConfig, 'bikeId'>) {
  const pid = pieceIdOf(l.panel)
  if (pid !== null) {
    const p = template?.pieces.find((q) => q.id === pid)
    if (!p || !template) return null
    const m = pieceToWorld(p, template.pieces)
    // Template units to world units (the piece's scale on the bike).
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))
    return l.size * Math.min(p.bbox.w, p.bbox.h) * k * MM_PER_WORLD
  }
  const b = l.panel === 'kit' ? { y0: 0.6, y1: 1.2 } : anchorBox(panelsFor(cfg)[l.panel as 'shroud'])
  return l.size * (b.y1 - b.y0) * MM_PER_WORLD
}

// Print resolution of an image layer in dots per inch, or null when it does
// not apply (vector files, shapes, text).
export function imageDpi(l: Layer, template: BikeTemplate | undefined, cfg: Pick<KitConfig, 'bikeId'>) {
  if (l.kind !== 'image' || !l.px || l.cover || l.src?.startsWith('data:image/svg')) return null
  const mm = printedHeightMm(l, template, cfg)
  if (!mm) return null
  return Math.round(l.px[1] / (mm / 25.4))
}

// Below this a print looks soft; below LOW_DPI it looks pixelated.
export const OK_DPI = 150
export const LOW_DPI = 100

// The first position on a part that no other layer is using.
export function freeSpot(layers: Layer[], l: Layer, map: SpotMap) {
  const used = layers.filter((o) => o.panel === l.panel && o.id !== l.id)
  return map.spots.find((s) => !used.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < s.r * 0.8)) ?? map.spots[0]
}

// Images on the kit that will print blurry (for the review step).
export function lowResLayers(layers: Layer[], template: BikeTemplate | undefined, cfg: Pick<KitConfig, 'bikeId'>) {
  return layers.filter((l) => {
    const d = imageDpi(l, template, cfg)
    return d !== null && d < LOW_DPI
  })
}

// A site file (logo library, designs) as a URL that also works under a
// sub-path; data: and full URLs stay as they are.
export const assetUrl = (src: string) => (/^(data:|blob:|https?:)/.test(src) ? src : import.meta.env.BASE_URL + src.replace(/^\//, ''))
