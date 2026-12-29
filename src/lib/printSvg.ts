// Builds a vector print file (SVG, opens directly in Adobe Illustrator) for
// an order. The kit artwork is re-drawn as vectors by running the same
// painters as the preview against an SVG-recording "canvas", then masked to
// the exact panel outlines from the uploaded template, with bleed.
//
// Layers: PRINT (artwork), CUT (magenta cut lines), INFO (order details).
// Lettering on the kit is converted to vector outlines, so the file prints
// the same on any machine without the fonts installed.

import opentype from 'opentype.js'
import s7Url from '@fontsource/saira/files/saira-latin-700-normal.woff?url'
import s8Url from '@fontsource/saira/files/saira-latin-800-normal.woff?url'
import { FONTS, fontById, isBuiltinFont } from '../data/fonts'
import { bikeById, typeLabel } from '../data/bikes'
import { designById } from '../data/designs'
import { FILMS, FINISHES, MATERIALS } from '../data/pricing'
import { pieceIdOf, platesOnly, type KitConfig, type LayerPanel } from '../store/config'
import { drawFitArt, drawPieceLayer, drawUpright, fillPieceSolid, paintFrontPlate, paintSheet, pieceFill, riderId, riderLayers, WORLD, type Side } from './graphics'
import { drawZones } from './zones'
import { seenFor } from './seen'
import { paintStyle } from './paint'
import { builtInTemplate, invert, mount, panelKey, pieceElements, pieceToWorld, panelsFor, toRoot, type BikeTemplate, type M6, type Role, type TemplatePiece } from './templates'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const n = (v: number) => (Math.abs(v) < 1e-9 ? '0' : +v.toFixed(3) + '')


// Loaded font files by "family|weight", for outlining lettering.
type Fonts = Map<string, opentype.Font>
const fontFiles = new Map<string, string>([
  ...Object.values(FONTS).map((f) => [`${f.family}|${f.weight}`, f.file] as [string, string]),
  ['Saira|700', s7Url],
  ['Saira|800', s8Url],
])
const fontCache = new Map<string, Promise<opentype.Font | null>>()
async function loadFonts(cfg: KitConfig): Promise<Fonts> {
  const out: Fonts = new Map()
  // Library fonts the customer picked, as well as the bundled ones.
  const files = new Map(fontFiles)
  for (const id of [cfg.rider.font, ...cfg.layers.map((l) => l.font)])
    if (id && !isBuiltinFont(id)) {
      const d = fontById(id)
      files.set(`${d.family}|${d.weight}`, d.file)
    }
  await Promise.all(
    [...files].map(async ([key, url]) => {
      if (!fontCache.has(key))
        fontCache.set(
          key,
          fetch(url)
            .then((r) => r.arrayBuffer())
            .then((b) => opentype.parse(b))
            .catch(() => null),
        )
      const f = await fontCache.get(key)!
      if (f) out.set(key, f)
    }),
  )
  return out
}
// Matches the browser's synthetic italic closely enough for lettering.
const ITALIC_SKEW = Math.tan((12 * Math.PI) / 180)
const mul = (p: M6, q: M6): M6 => [
  p[0] * q[0] + p[2] * q[1],
  p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3],
  p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4],
  p[1] * q[4] + p[3] * q[5] + p[5],
]
const mstr = (m: M6) => `matrix(${m.map(n).join(' ')})`

interface State {
  m: M6
  fillStyle: Style
  strokeStyle: Style
  lineWidth: number
  globalAlpha: number
  font: string
  textAlign: CanvasTextAlign
  textBaseline: CanvasTextBaseline
  lineJoin: CanvasLineJoin
  lineCap: CanvasLineCap
  // Clip groups opened since the matching save().
  clips: number
}

// A linear gradient as the painters create it (in their own coordinates).
class RecGradient {
  stops: [number, string][] = []
  x0: number
  y0: number
  x1: number
  y1: number
  constructor(x0: number, y0: number, x1: number, y1: number) {
    this.x0 = x0
    this.y0 = y0
    this.x1 = x1
    this.y1 = y1
  }
  addColorStop(o: number, c: string) {
    this.stops.push([o, c])
  }
}
type Style = string | RecGradient
let gradientIds = 0

// Records the subset of CanvasRenderingContext2D our painters use.
class SvgRecorder {
  defs: string[] = []
  out: string[] = []
  private s: State = { m: [1, 0, 0, 1, 0, 0], fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1, font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', lineJoin: 'miter', lineCap: 'butt', clips: 0 }
  private stack: State[] = []
  get depth() { return this.stack.length }
  private d = ''
  private circle: { cx: number; cy: number; r: number } | null = null
  private measurer = document.createElement('canvas').getContext('2d')!
  private fonts: Fonts | null
  constructor(fonts: Fonts | null) {
    this.fonts = fonts
  }

  get fillStyle(): Style { return this.s.fillStyle }
  set fillStyle(v: Style) { this.s.fillStyle = v }
  get strokeStyle(): Style { return this.s.strokeStyle }
  set strokeStyle(v: Style) { this.s.strokeStyle = v }
  createLinearGradient(x0: number, y0: number, x1: number, y1: number) { return new RecGradient(x0, y0, x1, y1) }
  // SVG paint for a style. Gradients are defined in the painter's current
  // coordinates: `m` maps them to the element's own coordinates.
  private paint(v: Style, m: M6 = this.s.m): string {
    if (typeof v === 'string') return v
    const id = `cdlg${++gradientIds}`
    const p0 = [m[0] * v.x0 + m[2] * v.y0 + m[4], m[1] * v.x0 + m[3] * v.y0 + m[5]]
    const p1 = [m[0] * v.x1 + m[2] * v.y1 + m[4], m[1] * v.x1 + m[3] * v.y1 + m[5]]
    this.defs.push(
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(p0[0])}" y1="${n(p0[1])}" x2="${n(p1[0])}" y2="${n(p1[1])}">${v.stops.map(([o, c]) => `<stop offset="${n(o)}" stop-color="${c}"/>`).join('')}</linearGradient>`,
    )
    return `url(#${id})`
  }
  translate(x: number, y: number) { this.s.m = mul(this.s.m, [1, 0, 0, 1, x, y]) }
  rotate(a: number) { this.s.m = mul(this.s.m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]) }
  scale(x: number, y: number) { this.s.m = mul(this.s.m, [x, 0, 0, y, 0, 0]) }
  get lineWidth() { return this.s.lineWidth }
  set lineWidth(v: number) { this.s.lineWidth = v }
  get globalAlpha() { return this.s.globalAlpha }
  set globalAlpha(v: number) { this.s.globalAlpha = v }
  get font() { return this.s.font }
  set font(v: string) { this.s.font = v }
  get textAlign() { return this.s.textAlign }
  set textAlign(v: CanvasTextAlign) { this.s.textAlign = v }
  get textBaseline() { return this.s.textBaseline }
  set textBaseline(v: CanvasTextBaseline) { this.s.textBaseline = v }
  get lineJoin() { return this.s.lineJoin }
  set lineJoin(v: CanvasLineJoin) { this.s.lineJoin = v }
  get lineCap() { return this.s.lineCap }
  set lineCap(v: CanvasLineCap) { this.s.lineCap = v }

  save() { this.stack.push({ ...this.s, m: [...this.s.m] as M6 }); this.s.clips = 0 }
  restore() {
    this.close()
    if (this.stack.length) this.s = this.stack.pop()!
  }
  // Ends the clip groups opened at this save level.
  close() {
    for (; this.s.clips > 0; this.s.clips--) this.out.push('</g>')
  }
  // Clips what follows to the current path (an SVG clipPath group).
  clip() {
    if (!this.d) return
    const id = `cdlc${++gradientIds}`
    this.defs.push(`<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><path d="${this.d}"/></clipPath>`)
    this.out.push(`<g clip-path="url(#${id})">`)
    this.s.clips++
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) { this.s.m = [a, b, c, d, e, f] }

  private tp(x: number, y: number) {
    const [a, b, c, d, e, f] = this.s.m
    return `${n(a * x + c * y + e)} ${n(b * x + d * y + f)}`
  }
  private unit() {
    const [a, b, c, d] = this.s.m
    return Math.sqrt(Math.abs(a * d - b * c))
  }
  private alpha() { return this.s.globalAlpha < 1 ? ` opacity="${n(this.s.globalAlpha)}"` : '' }

  beginPath() { this.d = ''; this.circle = null }
  moveTo(x: number, y: number) { this.d += `M${this.tp(x, y)}`; this.circle = null }
  lineTo(x: number, y: number) { this.d += `${this.d ? 'L' : 'M'}${this.tp(x, y)}`; this.circle = null }
  quadraticCurveTo(cx: number, cy: number, x: number, y: number) { this.d += `Q${this.tp(cx, cy)} ${this.tp(x, y)}` }
  closePath() { this.d += 'Z' }
  arc(x: number, y: number, r: number, a0: number, a1: number) {
    if (!this.d && a1 - a0 >= Math.PI * 2 - 1e-6) {
      const [a, b, c, d, e, f] = this.s.m
      this.circle = { cx: a * x + c * y + e, cy: b * x + d * y + f, r: r * this.unit() }
      return
    }
    for (let i = 0; i <= 24; i++) {
      const t = a0 + ((a1 - a0) * i) / 24
      this.lineTo(x + Math.cos(t) * r, y + Math.sin(t) * r)
    }
  }
  fill() {
    if (this.circle) {
      const { cx, cy, r } = this.circle
      this.out.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${this.paint(this.s.fillStyle)}"${this.alpha()}/>`)
    } else if (this.d) this.out.push(`<path d="${this.d}" fill="${this.paint(this.s.fillStyle)}"${this.alpha()}/>`)
  }
  stroke() {
    if (!this.d) return
    this.out.push(`<path d="${this.d}" fill="none" stroke="${this.paint(this.s.strokeStyle)}" stroke-width="${n(this.s.lineWidth * this.unit())}" stroke-linejoin="${this.s.lineJoin}" stroke-linecap="${this.s.lineCap}"${this.alpha()}/>`)
  }
  fillRect(x: number, y: number, w: number, h: number) {
    this.out.push(`<path d="M${this.tp(x, y)}L${this.tp(x + w, y)}L${this.tp(x + w, y + h)}L${this.tp(x, y + h)}Z" fill="${this.paint(this.s.fillStyle)}"${this.alpha()}/>`)
  }
  measureText(t: string) {
    this.measurer.font = this.s.font
    return this.measurer.measureText(t)
  }
  private text(t: string, x: number, y: number, style: Style, extra: string) {
    const m = /^(italic\s+)?(\d+)\s+([\d.]+)px\s+(.+)$/.exec(this.s.font.trim())
    const italic = !!m?.[1]
    const weight = m?.[2] ?? '400'
    const size = parseFloat(m?.[3] ?? '10')
    const family = (m?.[4] ?? 'sans-serif').replace(/"/g, '')
    const met = this.measureText(t)
    const font = this.fonts?.get(`${family}|${weight}`) ?? null
    const width = font ? font.getAdvanceWidth(t, size) : met.width
    let bx = x
    if (this.s.textAlign === 'center') bx = x - width / 2
    else if (this.s.textAlign === 'right' || this.s.textAlign === 'end') bx = x - width
    // Illustrator ignores dominant-baseline, so place the baseline ourselves.
    let by = y
    if (this.s.textBaseline === 'middle') by = y + (met.actualBoundingBoxAscent - met.actualBoundingBoxDescent) / 2
    else if (this.s.textBaseline === 'top') by = y + met.actualBoundingBoxAscent
    const at = mul(this.s.m, [1, 0, 0, 1, bx, by])
    // Gradients were made in the painter's space; the element's own space is
    // shifted by the baseline origin.
    const paint = `${style === 'none' ? 'fill="none"' : `fill="${this.paint(style, [1, 0, 0, 1, -bx, -by])}"`} ${extra}`
    if (font) {
      // Outlined lettering: no font needed on the print machine.
      const d = font.getPath(t, 0, 0, size).toPathData(3)
      // Slanted only when the font file itself is upright.
      const tm = italic && !font.tables.post?.italicAngle ? mul(at, [1, 0, -ITALIC_SKEW, 1, 0, 0]) : at
      this.out.push(`<path d="${d}" transform="${mstr(tm)}" ${paint}${this.alpha()}/>`)
      return
    }
    this.out.push(
      `<text transform="${mstr(at)}" font-family="'${esc(family)}'" font-weight="${weight}"${italic ? ' font-style="italic"' : ''} font-size="${n(size)}" ${paint}${this.alpha()}>${esc(t)}</text>`,
    )
  }
  fillText(t: string, x: number, y: number) { this.text(t, x, y, this.s.fillStyle, '') }
  strokeText(t: string, x: number, y: number) {
    const stroke = typeof this.s.strokeStyle === 'string' ? this.s.strokeStyle : this.paint(this.s.strokeStyle)
    this.text(t, x, y, 'none', `stroke="${stroke}" stroke-width="${n(this.s.lineWidth)}" stroke-linejoin="${this.s.lineJoin}"`)
  }
  drawImage(img: HTMLImageElement | HTMLCanvasElement, x: number, y: number, w: number, h: number) {
    // Canvases (a base design's pieces) are embedded as PNG.
    const src = 'src' in img ? img.src : img.toDataURL('image/png')
    this.out.push(`<image href="${esc(src)}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="none" transform="${mstr(this.s.m)}"${this.alpha()}/>`)
  }
}

function record(f: Fonts, width: number, height: number, paint: (c: HTMLCanvasElement) => void) {
  const rec = new SvgRecorder(f)
  const fake = { width, height, getContext: () => rec }
  paint(fake as unknown as HTMLCanvasElement)
  while (rec.depth) rec.restore()
  rec.close()
  return (rec.defs.length ? `<defs>${rec.defs.join('')}</defs>\n` : '') + rec.out.join('\n')
}

const SHEET_W = 2048

// Sheet pixel → world, for each side (inverse of the painter transform).
function sheetToWorld(side: Side): M6 {
  const k = (WORLD.x1 - WORLD.x0) / SHEET_W
  return side === 'right' ? [k, 0, 0, -k, WORLD.x0, WORLD.y1] : [-k, 0, 0, -k, WORLD.x1, WORLD.y1]
}

export interface PrintFile {
  svg: string
  fileName: string
  // False when built from the public outlines (no original SVG available).
  exact: boolean
}

const polyD = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join('') + 'Z'

// Builds the print file on the template's own artboard: every piece keeps
// its exact position and cut line, and is filled with its part of the design.
// `info: false` leaves out the order details under the pieces (for showing
// the design to the customer).
export async function buildPrintSvg(cfg: KitConfig, template?: BikeTemplate, { info: withInfo = true } = {}): Promise<PrintFile> {
  const f = await loadFonts(cfg)
  const bike = bikeById(cfg.bikeId)
  const t = template ?? builtInTemplate(cfg)
  const hostRole = (p: TemplatePiece) => (p.parent !== undefined ? (t.pieces.find((q) => q.id === p.parent) ?? p) : p).role
  // A plates-only order prints the front plate and the side plates (with
  // anything layered on them), nothing else.
  const PLATES: Role[] = ['frontPlate', 'sidePlate']
  const pieces = t.pieces.filter((p) => p.role !== 'ignore' && (!platesOnly(cfg) || PLATES.includes(hostRole(p))))

  // Exact piece shapes from the original file when we have it.
  const shapes = new Map<number, string>()
  if (t.svgText) {
    const { svg, done } = mount(t.svgText)
    try {
      pieceElements(svg).forEach((el, id) => {
        const clone = el.cloneNode(false) as Element
        for (const a of ['style', 'class', 'fill', 'stroke', 'stroke-width', 'id', 'data-name', 'opacity', 'clip-path', 'mask', 'filter', 'transform']) clone.removeAttribute(a)
        const m = toRoot(el, svg)
        clone.setAttribute('transform', `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map(n).join(' ')})`)
        const rule = getComputedStyle(el).fillRule
        if (rule === 'evenodd') clone.setAttribute('fill-rule', 'evenodd')
        shapes.set(id, new XMLSerializer().serializeToString(clone).replace(/ xmlns="[^"]*"/, ''))
      })
    } finally {
      done()
    }
  }
  const shapeOf = (p: TemplatePiece) => shapes.get(p.id) ?? `<path d="${polyD(p.outline)}"/>`
  const paint = (markup: string, attrs: string) => markup.replace(/^<(\w+)/, `<$1 ${attrs}`)

  const [vx, vy, vw, vh] = t.viewBox
  const bleed = vw * 0.002
  // Lettering and customer layers only on the main pieces, not on trim.
  const panels = panelsFor(cfg)
  // Same lettering spots as the 3D preview, when it has measured the model.
  const seen = seenFor(cfg.bikeId)
  const lettering = { right: riderLayers(cfg, panels, 'right', seen), left: riderLayers(cfg, panels, 'left', seen) }
  // Part colours, plate backgrounds, panel layers and lettering are added
  // piece by piece below, so each shows only on its own pieces.
  const art = (side: Side) => record(f, SHEET_W, SHEET_W / 2, (c) => paintSheet(c, cfg, side, panels, { lettering: false, pieces: true }))
  const over = (side: Side, what: 'text' | Role) =>
    record(f, SHEET_W, SHEET_W / 2, (c) =>
      paintSheet(c, cfg, side, panels, what === 'text' ? { art: false, pieces: true, layers: 'none', seen } : { art: false, pieces: true, layers: what as LayerPanel, text: false }),
    )
  const LETTERED: Role[] = ['shroud', 'sidePlate', 'rearFender', 'frontFender']
  const big = `x="${n(vx - vw)}" y="${n(vy - vh)}" width="${n(vw * 3)}" height="${n(vh * 3)}"`

  const defs: string[] = []
  for (const side of ['right', 'left'] as const) defs.push(`<g id="art-${side}">${art(side)}</g>`, `<g id="text-${side}">${over(side, 'text')}</g>`)
  // A main panel's own layers (and whole-kit layers), when there are any.
  const panelDefs = new Set<string>()
  const panelLayers = (side: Side, role: Role) => {
    if (!cfg.layers.some((l) => (l.panel === role || l.panel === 'kit') && !l.cover)) return ''
    const id = `layers-${role}-${side}`
    if (!panelDefs.has(id)) {
      panelDefs.add(id)
      defs.push(`<g id="${id}">${over(side, role)}</g>`)
    }
    return `#${id}`
  }
  const printed: string[] = []
  // Anything the customer designed on a piece itself, in template units.
  const own = (p: TemplatePiece) => {
    const host = p.parent !== undefined ? (t.pieces.find((q) => q.id === p.parent) ?? p) : p
    const key = panelKey(host, t.pieces)
    const ls = cfg.layers.filter((l) => l.panel === key && pieceIdOf(l.panel) !== null && !l.cover && !l.fit)
    return ls.length ? record(f, vw, vh, (c) => ls.forEach((l) => drawPieceLayer(c.getContext('2d')!, l, host.bbox, [1, 0, 0, 1, 0, 0], key !== `p${host.id}`))) : ''
  }
  for (const p of pieces) {
    const mask = `<mask id="m${p.id}" maskUnits="userSpaceOnUse" ${big}>${paint(shapeOf(p), `fill="#fff" stroke="#fff" stroke-width="${n(bleed * 2)}" stroke-linejoin="round"`)}</mask>`
    defs.push(mask)
    if (p.role === 'frontPlate') {
      const S = 512
      const k = Math.min(p.bbox.w, p.bbox.h * 1.1) / (S * 0.82)
      const mx = p.bbox.x + p.bbox.w / 2 - (S / 2) * k
      const my = p.bbox.y + p.bbox.h / 2 - (S / 2) * k
      const areas = record(f, vw, vh, (c) => {
        drawFitArt(c.getContext('2d')!, cfg, p, [1, 0, 0, 1, 0, 0])
        drawZones(c.getContext('2d')!, cfg, p, panelKey(p, t.pieces), [1, 0, 0, 1, 0, 0], pieceToWorld(p, t.pieces))
      })
      printed.push(`<g id="piece-${p.id}-front-plate" mask="url(#m${p.id})"><g transform="${mstr([k, 0, 0, k, mx, my])}">${record(f, S, S, (c) => paintFrontPlate(c, cfg))}</g>${areas}${own(p)}</g>`)
      continue
    }
    const side: Side = p.side === 'left' ? 'left' : 'right'
    const m = mul(invert(pieceToWorld(p, t.pieces)), sheetToWorld(side))
    const host = p.parent !== undefined ? (t.pieces.find((q) => q.id === p.parent) ?? p) : p
    const lettered = LETTERED.includes(host.role)
    // A part with its own colour (and every side plate) is filled with it
    // completely, out into the bleed; only lettering and layers go on top.
    const solid = pieceFill(cfg, host, panelKey(host, t.pieces))
    const fill = solid
      ? record(f, vw, vh, (c) => {
          const ctx = c.getContext('2d')!
          const { x, y, w, h } = p.bbox
          ctx.fillStyle = paintStyle(ctx, solid, p.bbox)
          ctx.fillRect(x - bleed * 2, y - bleed * 2, w + bleed * 4, h + bleed * 4)
          fillPieceSolid(ctx, cfg, p, solid, [1, 0, 0, 1, 0, 0])
        })
      : ''
    const refs = (lettered ? [panelLayers(side, host.role), `#text-${side}`] : []).filter(Boolean)
    const useRef = (ref: string) => `<use href="${ref}" xlink:href="${ref}" transform="${mstr(m)}"/>`
    // Ready-made coloured areas, between the design and the layers/lettering.
    const num = lettering[side].find((l) => l.id === riderId('number', side))
    const areas =
      p === host
        ? record(f, vw, vh, (c) => {
            drawFitArt(c.getContext('2d')!, cfg, p, [1, 0, 0, 1, 0, 0])
            drawZones(c.getContext('2d')!, cfg, p, panelKey(host, t.pieces), [1, 0, 0, 1, 0, 0], pieceToWorld(p, t.pieces), num && { layer: num, panels, side })
          })
        : ''
    // The number and lettering, upright on the piece in template units.
    const mine = lettered ? lettering[side].filter((l) => l.panel === host.role) : []
    const letters = mine.length ? record(f, vw, vh, (c) => mine.forEach((l) => drawUpright(c.getContext('2d')!, l, panels, pieceToWorld(p, t.pieces), [1, 0, 0, 1, 0, 0], side))) : ''
    const use = (solid ? '' : useRef(`#art-${side}`)) + areas + refs.map(useRef).join('') + letters
    printed.push(`<g id="piece-${p.id}-${p.role}" mask="url(#m${p.id})">${fill}${use}${own(p)}</g>`)
  }
  const cut = pieces.map((p) => paint(shapeOf(p), `fill="none" stroke="#ec008c" stroke-width="${n(vw * 0.0004)}"`)).join('\n')

  const info = [
    `CACTUS DECAL LAB · ${bike.make} ${bike.model} (${bike.years}) · ${platesOnly(cfg) ? 'NUMBER PLATES ONLY (front + sides)' : `${typeLabel(bike.type)} kit`}`,
    `Design ${cfg.kitDesign?.id ?? designById(cfg.designId).name} · ${FILMS[cfg.film ?? 'white'].label} · ${FINISHES[cfg.finish].label} laminate · ${MATERIALS[cfg.material].label}`,
    `Rider ${cfg.rider.name || '-'} #${cfg.rider.number || '-'} · Colours ${Object.values(cfg.colors).join(' ')}`,
    template ? `Template ${t.fileName}${t.svgText ? '' : ' (outline copy: upload the original SVG in /admin for exact cut lines)'}` : 'No template for this model: built-in outlines, NOT for production.',
  ]
  const fs = vw * 0.011
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${n(vx)} ${n(vy)} ${n(vw)} ${n(vh + (withInfo ? fs * 6 : 0))}">
<defs>
${defs.join('\n')}
</defs>
<g id="PRINT">
${printed.join('\n')}
</g>
<g id="CUT">
${cut}
</g>
${withInfo ? `<g id="INFO" font-family="'Saira', Arial, sans-serif" font-size="${n(fs)}" fill="#111">\n${info.map((s, i) => `<text x="${n(vx)}" y="${n(vy + vh + fs * (1.6 + i * 1.3))}">${esc(s)}</text>`).join('\n')}\n</g>` : ''}
</svg>`

  const slug = `${bike.make}-${cfg.rider.number || 'kit'}-${cfg.designId}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-')
  return { svg, fileName: `cdl-print-${slug}.svg`, exact: !!t.svgText }
}


export function downloadText(text: string, fileName: string, type = 'image/svg+xml') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
