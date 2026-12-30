// Base designs: each is an SVG drawn on one bike's cut-file template, with
// its colour zones (base, accents) marked by the exact colours they use.
// Designs are listed in public/designs/index.json, so new ones are added
// without code changes.
//
// For a customer's kit, the design's SVG is recoloured with their zone
// colours (solid, gradient or pattern), rendered once, and cut piece by piece
// along the template's cut lines. On the same bike the pieces line up
// exactly; on another model each piece of the design is fitted into the
// matching piece of that model's template (same part, same side).

import { create } from 'zustand'
import { parsePaint, type Paint } from './paint'
import { PATTERNS, parsePattern, shade } from '../data/patterns'
import { match } from './pieceMatch'
import { loadTemplates, panelKey, useTemplates, type BikeTemplate, type TemplatePiece } from './templates'
import type { KitConfig } from '../store/config'

export interface ZoneDef {
  id: string
  label: string
  // The colour the SVG uses for this zone (also its default).
  color: string
}

export interface KitDesign {
  id: string
  name: string
  blurb?: string
  // Colours and themes, for the gallery filters (e.g. "red", "camo").
  tags: string[]
  // Added to the kit price, AED.
  price?: number
  // Higher shows first under "Popular".
  popularity?: number
  bestseller?: boolean
  // The bike whose template the SVG is drawn on (bike id).
  template: string
  // Site-relative path of the SVG.
  svg: string
  zones: ZoneDef[]
  // Lettering colours that suit the design.
  rider?: { numberColor?: string; nameColor?: string }
  // Only in this browser tab (Admin preview).
  local?: boolean
}

// The design a kit uses and the customer's zone colours: for the whole kit,
// and per part ("<panel>|<zone>") where a part differs.
export interface KitDesignChoice {
  id: string
  zones: Record<string, Paint>
  parts?: Record<string, Paint>
}

interface DesignStore {
  designs: KitDesign[]
  loaded: boolean
  // Bumped whenever new artwork is ready, so painters redraw.
  version: number
}
export const useKitDesigns = create<DesignStore>(() => ({ designs: [], loaded: false, version: 0 }))

let catalogue: Promise<KitDesign[]> | null = null
// The designs in public/designs, then the ones uploaded in Admin (an
// uploaded design replaces a built-in one with the same id).
export function loadKitDesigns() {
  const json = (url: string) =>
    fetch(url)
      .then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : null))
      .catch(() => null)
  catalogue ??= Promise.all([json(`${import.meta.env.BASE_URL}designs/index.json`), json('/api/library?kind=designs')]).then(([built, uploaded]) => {
    const up: KitDesign[] = Array.isArray(uploaded?.designs) ? uploaded.designs : []
    const base: KitDesign[] = (Array.isArray(built) ? built : []).filter((d: KitDesign) => !up.some((u) => u.id === d.id))
    // Designs added in this browser tab (Admin preview without a server).
    const local = useKitDesigns.getState().designs.filter((d) => d.local)
    const designs = [...base, ...up.filter((u) => !local.some((l) => l.id === u.id)), ...local]
    useKitDesigns.setState({ designs, loaded: true })
    return designs
  })
  return catalogue
}

// Adds (or replaces) a design in this tab only, e.g. before it is saved, or
// in the Admin preview where there is no server.
export function putLocalDesign(d: KitDesign, svgText: string) {
  svgs.set(d.svg, Promise.resolve(svgText))
  forgetArt(d.id)
  useKitDesigns.setState((s) => ({ designs: [...s.designs.filter((x) => x.id !== d.id), d], version: s.version + 1 }))
}
// Rendered pieces of a design are cached; a new version of it starts over.
function forgetArt(id: string) {
  for (const k of [...arts.keys()]) if (k.split('|')[1] === id) arts.delete(k)
  for (const k of [...latest.keys()]) if (k.split('|')[1] === id) latest.delete(k)
}
export function dropDesign(id: string) {
  forgetArt(id)
  useKitDesigns.setState((s) => ({ designs: s.designs.filter((x) => x.id !== id) }))
}

export const kitDesignById = (id: string | undefined) => useKitDesigns.getState().designs.find((d) => d.id === id)
export const defaultZones = (d: KitDesign) => Object.fromEntries(d.zones.map((z) => [z.id, z.color]))

// The zone colours a part uses: the kit's, with the part's own on top.
export function zonesForPanel(choice: KitDesignChoice, panel: string) {
  const out = { ...choice.zones }
  for (const [k, v] of Object.entries(choice.parts ?? {})) {
    const [p, z] = k.split('|')
    if (p === panel) out[z] = v
  }
  return out
}

// ---------- SVG recolouring ----------

const svgs = new Map<string, Promise<string>>()
const fetchSvg = (path: string) => {
  let p = svgs.get(path)
  if (!p) {
    p = fetch(/^(blob:|data:|https?:)/.test(path) ? path : import.meta.env.BASE_URL + path.replace(/^\//, '')).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`Design ${path}: ${r.status}`))))
    svgs.set(path, p)
    p.catch(() => svgs.delete(path))
  }
  return p
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The design's SVG with each zone colour replaced by the customer's paint.
export function recolour(svg: string, design: KitDesign, colours: Record<string, Paint>, unit: number) {
  const defs: string[] = []
  const fill = new Map<string, string>()
  for (const z of design.zones) {
    const paint = colours[z.id] ?? z.color
    const pt = parsePattern(paint)
    const q = parsePaint(paint)
    const id = `cdlz-${z.id}`
    if (pt) {
      const P = PATTERNS[pt.id]
      // Tiles sized to the template, so a pattern looks the same on any file.
      const k = unit / P.size
      defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="${P.size * k}" height="${P.size * k}"><g transform="scale(${k})">${P.tile(pt.hex, shade(pt.hex))}</g></pattern>`)
      fill.set(z.color.toLowerCase(), `url(#${id})`)
    } else if (q.kind === 'linear') {
      const a = (q.angle * Math.PI) / 180
      const dx = Math.cos(a) / 2
      const dy = -Math.sin(a) / 2
      defs.push(`<linearGradient id="${id}" x1="${0.5 - dx}" y1="${0.5 - dy}" x2="${0.5 + dx}" y2="${0.5 + dy}"><stop offset="0" stop-color="${q.a}"/><stop offset="1" stop-color="${q.b}"/></linearGradient>`)
      fill.set(z.color.toLowerCase(), `url(#${id})`)
    } else fill.set(z.color.toLowerCase(), q.hex)
  }
  const re = new RegExp(design.zones.map((z) => esc(z.color)).join('|'), 'gi')
  let out = svg.replace(re, (m) => fill.get(m.toLowerCase()) ?? m)
  if (defs.length) out = out.replace(/<\/svg>\s*$/i, `<defs>${defs.join('')}</defs></svg>`)
  return out
}

const RENDER_W = 3000

async function render(svg: string, vb: [number, number, number, number]) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const k = RENDER_W / vb[2]
    const c = Object.assign(document.createElement('canvas'), { width: RENDER_W, height: Math.max(1, Math.round(vb[3] * k)) })
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    return { canvas: c, k, vb }
  } finally {
    URL.revokeObjectURL(url)
  }
}

// One source piece cut out of the rendered design (transparent around it).
function cut(r: { canvas: HTMLCanvasElement; k: number; vb: [number, number, number, number] }, s: TemplatePiece) {
  const { k, vb } = r
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(s.bbox.w * k)), height: Math.max(1, Math.round(s.bbox.h * k)) })
  const ctx = c.getContext('2d')!
  ctx.setTransform(k, 0, 0, k, -s.bbox.x * k, -s.bbox.y * k)
  ctx.beginPath()
  s.outline.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
  ctx.closePath()
  ctx.fill()
  // A hair wider than the outline, so no gap shows along the cut line.
  ctx.lineWidth = 4 / k
  ctx.stroke()
  ctx.globalCompositeOperation = 'source-in'
  ctx.setTransform(1, 0, 0, 1, -(s.bbox.x - vb[0]) * k, -(s.bbox.y - vb[1]) * k)
  ctx.drawImage(r.canvas, 0, 0)
  return c
}

// ---------- Artwork per kit ----------

const top = (t: BikeTemplate) => t.pieces.filter((p) => p.parent === undefined && p.role !== 'ignore')

export const artKey = (cfg: Pick<KitConfig, 'bikeId' | 'kitDesign'>) =>
  cfg.kitDesign ? `${cfg.bikeId}|${cfg.kitDesign.id}|${JSON.stringify(cfg.kitDesign.zones)}|${JSON.stringify(cfg.kitDesign.parts ?? {})}` : null

const arts = new Map<string, Map<number, HTMLCanvasElement>>()

// The recoloured design SVGs by zone colours, with the template they are
// drawn on, for vector print files.
const vectors = new Map<string, { svg: string; template: BikeTemplate }>()
export interface DesignVectorRef {
  key: string
  // The design's piece this artwork comes from (in the design template's units).
  piece: TemplatePiece
}
export const designVector = (key: string) => vectors.get(key)
export const vectorRefOf = (c: unknown) => (c as { cdlVector?: DesignVectorRef }).cdlVector
const pending = new Map<string, Promise<void>>()

// The design's artwork for each piece of the customer's template, once ready.
// While new colours are being rendered, the last artwork of the same design
// stays on the bike, so it never flashes blank.
const latest = new Map<string, Map<number, HTMLCanvasElement>>()
export const designArtFor = (cfg: Pick<KitConfig, 'bikeId' | 'kitDesign'>) => {
  const key = artKey(cfg)
  if (!key) return undefined
  return arts.get(key) ?? latest.get(`${cfg.bikeId}|${cfg.kitDesign!.id}`)
}

if (import.meta.env.DEV && typeof window !== 'undefined') Object.assign(window, { __cdlDesignArt: (cfg: Pick<KitConfig, 'bikeId' | 'kitDesign'>) => ensureDesignArt(cfg) })

export function ensureDesignArt(cfg: Pick<KitConfig, 'bikeId' | 'kitDesign'>): Promise<void> {
  const key = artKey(cfg)
  if (!key || arts.has(key)) return Promise.resolve()
  let p = pending.get(key)
  if (p) return p
  const choice = cfg.kitDesign!
  p = (async () => {
    await Promise.all([loadKitDesigns(), loadTemplates()])
    const design = kitDesignById(choice.id)
    const ts = useTemplates.getState().templates
    const target = ts[cfg.bikeId]
    const source = design && ts[design.template]
    if (!design || !target || !source) return
    const svg = await fetchSvg(design.svg)
    const src = top(source)
    const tgt = top(target)
    // The same bike: piece for piece. Another model: matched by part and place.
    const pairs = design.template === cfg.bikeId ? tgt.flatMap((t) => (src.find((s) => s.id === t.id) ? [{ t, s: src.find((s) => s.id === t.id)! }] : [])) : match(src, tgt)
    // One render per set of zone colours in use (parts can differ from the kit).
    const unit = source.viewBox[2] / 180
    const renders = new Map<string, Promise<Awaited<ReturnType<typeof render>>>>()
    const out = new Map<number, HTMLCanvasElement>()
    for (const { t, s } of pairs) {
      const colours = zonesForPanel(choice, panelKey(t, target.pieces))
      const ck = JSON.stringify(colours)
      if (!renders.has(ck)) {
        const coloured = recolour(svg, design, colours, unit)
        vectors.set(ck, { svg: coloured, template: source })
        renders.set(ck, render(coloured, source.viewBox))
      }
      // The print file uses the vector design itself; see designVector.
      out.set(t.id, Object.assign(cut(await renders.get(ck)!, s), { cdlVector: { key: ck, piece: s } }))
    }
    arts.set(key, out)
    latest.set(`${cfg.bikeId}|${choice.id}`, out)
    // Keep the last few, so undo and switching back are instant.
    while (arts.size > 8) arts.delete(arts.keys().next().value!)
    useKitDesigns.setState((st) => ({ version: st.version + 1 }))
  })().finally(() => pending.delete(key))
  pending.set(key, p)
  return p
}
