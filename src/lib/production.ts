// Production files for one order, as a ZIP:
//   <order>_print.svg      full-size vector sheet, layers Artwork / Bleed / CutContour
//   <order>_print.pdf      the same as PDF, with PDF layers and the cut lines
//                          in the CutContour spot colour (read by cutters)
//   pieces/NN-part-side.svg every piece on its own, full size, same layers
//   logos/...              the customer's original uploaded files and the
//                          library files used
//   <order>_job_sheet.pdf  every option, colour, font and logo, with a preview
//   <order>_job.json       the same, for software
//
// Loaded only by the admin page (the PDF and ZIP libraries are large).

import { jsPDF } from 'jspdf'
import 'svg2pdf.js'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from 'pdf-lib'
import { zipSync, strToU8 } from 'fflate'
import { bikeById } from '../data/bikes'
import { swatchName } from '../data/designs'
import { fontById } from '../data/fonts'
import { BIKE_PARTS } from '../data/bikeParts'
import { EXTRAS, FILMS, FINISHES, formatAED, formatDay, MATERIALS, priceLines, shipEstimate } from '../data/pricing'
import PROD from '../data/production.json'
import { kitDesignById, loadKitDesigns } from './kitDesigns'
import { panelName } from './layers'
import { imageDpi, printedHeightMm } from './placement'
import { buildPrintSvg, defsFor, svgDocument, type PrintFile } from './printSvg'
import type { BikeTemplate } from './templates'
import { platesOnly, priceInput, type KitConfig, type Layer } from '../store/config'

export interface Asset {
  name: string
  data: Uint8Array
}

const PT_PER_MM = 72 / 25.4
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// ---------- PDF with layers and a cut spot colour ----------

// The layers of the print file, each as its own SVG on the same artboard.
function layerDocs(file: PrintFile, layers: [string, string][]) {
  return layers.map(([name, body]) => [name, svgDocument(file.box, file.scale.mmPerUnit, file.defs, [[name, body]])] as [string, string])
}

async function svgElement(text: string) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const el = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement
  // svg2pdf reads computed geometry, so the element has to be in the page.
  const host = document.createElement('div')
  host.style.cssText = 'position:absolute;left:-99999px;top:0;width:10px;height:10px;overflow:hidden'
  host.appendChild(el)
  document.body.appendChild(host)
  return { el, done: () => host.remove() }
}

// A vector PDF of the layers, full size. Each layer is marked as optional
// content (a PDF layer, shown as a layer in Illustrator and Acrobat); the cut
// layer's lines are painted in the cut spot colour.
export async function layeredPdf(file: PrintFile, layers: [string, string][]): Promise<Uint8Array> {
  const [, , w, h] = file.box
  const W = w * file.scale.mmPerUnit * PT_PER_MM
  const H = h * file.scale.mmPerUnit * PT_PER_MM
  const pdf = new jsPDF({ unit: 'pt', format: [W, H], orientation: W > H ? 'landscape' : 'portrait', compress: false })
  const docs = layerDocs(file, layers)
  // jsPDF's raw content writer (not in its type definitions).
  const internal = pdf.internal as unknown as { write: (s: string) => void }
  const write = (s: string) => internal.write(s)
  for (let i = 0; i < docs.length; i++) {
    const { el, done } = await svgElement(docs[i][1])
    try {
      write(`/OC /CDL${i} BDC`)
      await pdf.svg(el, { x: 0, y: 0, width: W, height: H })
      write('EMC')
    } finally {
      done()
    }
  }
  const raw = new Uint8Array(pdf.output('arraybuffer'))

  const doc = await PDFDocument.load(raw)
  const ctx = doc.context
  // jsPDF writes empty drawings (empty groups) without a content stream,
  // which PDF readers reject: give them an empty one.
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && !(obj instanceof PDFRawStream) && obj.get(PDFName.of('Subtype'))?.toString() === '/Form') {
      const dict: Record<string, unknown> = {}
      for (const [k, v] of obj.entries()) if (k.toString() !== '/Length') dict[k.toString().slice(1)] = v
      ctx.assign(ref, ctx.stream(new Uint8Array(0), dict as never))
    }
  }
  const refs = layers.map(([name]) => ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of(name) })))
  const arr = () => {
    const a = ctx.obj([]) as PDFArray
    refs.forEach((r) => a.push(r))
    return a
  }
  doc.catalog.set(PDFName.of('OCProperties'), ctx.obj({ OCGs: arr(), D: ctx.obj({ Order: arr(), ON: arr(), Name: PDFString.of('Layers') }) }))

  const page = doc.getPage(0)
  const res = page.node.Resources() ?? (ctx.obj({}) as PDFDict)
  page.node.set(PDFName.of('Resources'), res)
  const props = ctx.obj({}) as PDFDict
  refs.forEach((r, i) => props.set(PDFName.of(`CDL${i}`), r))
  res.set(PDFName.of('Properties'), props)
  // CutContour: a spot colour (100% magenta when shown on screen).
  const tint = ctx.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 1, 0, 0], N: 1 })
  const cs = ctx.obj([PDFName.of('Separation'), PDFName.of(PROD.cutSpot), PDFName.of('DeviceCMYK'), tint])
  const csDict = (res.lookup(PDFName.of('ColorSpace')) as PDFDict | undefined) ?? (ctx.obj({}) as PDFDict)
  csDict.set(PDFName.of('CSCut'), cs)
  res.set(PDFName.of('ColorSpace'), csDict)

  // Repaint the cut layer's strokes in the spot colour.
  const cutIndex = layers.findIndex(([name]) => name === PROD.cutSpot)
  const contents = page.node.Contents()
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => ctx.lookup(r)) : [contents]
  for (const s of streams) {
    if (!(s instanceof PDFRawStream)) continue
    let text = new TextDecoder('latin1').decode(decodePDFRawStream(s).decode())
    const open = `/OC /CDL${cutIndex} BDC`
    const at = text.indexOf(open)
    if (at < 0) continue
    const end = text.indexOf('EMC', at)
    const seg = text.slice(at, end).replace(/(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+RG/g, '/CSCut CS 1 SCN')
    text = text.slice(0, at) + seg + text.slice(end)
    const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0) & 255)
    const ref = ctx.register(ctx.flateStream(bytes))
    page.node.set(PDFName.of('Contents'), ref)
  }
  doc.setTitle('Cactus Decal Lab print file')
  doc.setProducer('Cactus Decal Lab')
  return await doc.save()
}

// ---------- Job sheet ----------

const hexOf = (paint: string) => /#[0-9a-f]{6}/i.exec(paint)?.[0] ?? '#000000'
// A colour as "Name #hex" (or just the hex when it has no name).
const colourText = (paint: string) => {
  const name = swatchName(paint)
  const hex = hexOf(paint)
  return name.toLowerCase().includes(hex.toLowerCase()) ? name : `${name} ${hex}`
}

async function rasterPreview(svg: string, width: number) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const h = Math.round((img.naturalHeight / img.naturalWidth) * width) || Math.round(width / 2)
    const c = Object.assign(document.createElement('canvas'), { width, height: h })
    const g = c.getContext('2d')!
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, width, h)
    g.drawImage(img, 0, 0, width, h)
    return { url: c.toDataURL('image/jpeg', 0.86), w: width, h }
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

export interface JobInfo {
  orderId: string
  created: string
  bike: string
  kit: string
  template: string
  scale: string
  warnings: string[]
  printSizeMm: [number, number]
  pieces: number
  film: string
  laminate: string
  thickness: string
  extras: string[]
  designerProof: boolean
  design: string
  zones: { zone: string; colour: string; hex: string }[]
  partColours: { part: string; zone: string; colour: string }[]
  rider: { number: string; name: string; numberFont: string; nameFont: string; numberColour: string; numberOutline: string; nameColour: string; nameOutline: string }
  items: { kind: string; name: string; part: string; heightMm: number | null; dpi: number | null; file: string | null; mirrored: boolean }[]
  bikeColours: { part: string; hex: string }[]
  price: { label: string; amount: number }[]
  total: number
  shipsBy: string
  notes: string
}

export function jobInfo(cfg: KitConfig, template: BikeTemplate | undefined, file: PrintFile, orderId: string, assets: Map<string, string>): JobInfo {
  const bike = bikeById(cfg.bikeId)
  const d = kitDesignById(cfg.kitDesign?.id)
  const r = cfg.rider
  const mmU = file.scale.mmPerUnit
  // Placement sizes are estimated from the bike; the template's real scale
  // corrects them.
  const k = file.scale.estimate ? mmU / file.scale.estimate : 1
  const outline = (v: string | undefined) => (v === 'none' ? 'None' : v ? colourText(v) : 'Automatic')
  const lines = priceLines(priceInput(cfg))
  const shown = (l: Layer) => (l.kind === 'text' ? `“${l.text}” (${fontById(l.font).label})` : l.kind === 'shape' ? (l.shape ?? 'shape') : (l.name ?? 'image'))
  return {
    orderId,
    created: new Date().toISOString(),
    bike: `${bike.make} ${bike.model} (${bike.years}) [${bike.id}]`,
    kit: platesOnly(cfg) ? 'Number plates only (front + sides)' : 'Full kit',
    template: template ? `${template.fileName}${template.svgText ? '' : ' (outline copy only)'}` : 'Built-in outlines (not for production)',
    scale: `${mmU.toFixed(4)} mm per unit · ${file.scale.note}`,
    warnings: [
      file.scale.warning,
      !file.exact ? 'Cut lines come from the outline copy, not the original template file.' : undefined,
      Math.max(file.box[2], file.box[3]) * mmU > 5080 ? 'The sheet is over 5 m: PDF readers may not open it at full size. Use the SVG or the piece files.' : undefined,
    ].filter((x): x is string => !!x),
    printSizeMm: [Math.round(file.box[2] * mmU), Math.round(file.box[3] * mmU)],
    pieces: file.pieces.length,
    film: FILMS[cfg.film ?? 'white'].label,
    laminate: FINISHES[cfg.finish].label,
    thickness: MATERIALS[cfg.material].label,
    extras: cfg.extras.map((x) => EXTRAS[x]?.label ?? x),
    designerProof: cfg.extras.includes('proof'),
    design: d ? `${d.name} [${d.id}]` : 'Blank kit (customer design)',
    zones: d && cfg.kitDesign ? d.zones.map((z) => ({ zone: z.label, colour: swatchName(cfg.kitDesign!.zones[z.id] ?? z.color), hex: hexOf(cfg.kitDesign!.zones[z.id] ?? z.color) })) : [],
    partColours: d && cfg.kitDesign?.parts
      ? Object.entries(cfg.kitDesign.parts).map(([key, v]) => {
          const [panel, zone] = key.split('|')
          return { part: panelName(panel as Layer['panel'], template), zone: d.zones.find((z) => z.id === zone)?.label ?? zone, colour: colourText(v ?? '') }
        })
      : Object.entries(cfg.partColors ?? {}).map(([panel, v]) => ({ part: panelName(panel as Layer['panel'], template), zone: 'Base', colour: colourText(v ?? '') })),
    rider: {
      number: r.number || '-',
      name: r.name || '-',
      numberFont: fontById(r.numberFont ?? r.font).label,
      nameFont: fontById(r.font).label,
      numberColour: colourText(r.numberColor),
      numberOutline: outline(r.numberOutline),
      nameColour: colourText(r.nameColor),
      nameOutline: outline(r.nameOutline),
    },
    items: cfg.layers
      .filter((l) => !l.fit)
      .map((l) => {
        const mm = printedHeightMm(l, template, cfg)
        const dpi = imageDpi(l, template, cfg)
        return {
          kind: l.kind === 'image' ? (l.logo ? (l.libraryId ? 'Library logo' : 'Uploaded logo') : l.cover ? 'Photo (whole kit)' : 'Photo') : l.kind === 'text' ? 'Text' : 'Shape',
          name: shown(l),
          part: panelName(l.panel, template),
          heightMm: mm ? Math.round(mm * k) : null,
          dpi: dpi ? Math.round(dpi / k) : null,
          file: assets.get(l.id) ?? null,
          mirrored: !!l.flip,
        }
      }),
    bikeColours: Object.entries(cfg.bikeColors ?? {}).map(([p, hex]) => ({ part: BIKE_PARTS.find((b) => b.id === p)?.label ?? p, hex: hex ?? '' })),
    price: lines,
    total: lines.reduce((s, l) => s + l.amount, 0),
    shipsBy: formatDay(shipEstimate({ finish: cfg.finish, film: cfg.film, material: cfg.material, extras: cfg.extras }).ships),
    notes: cfg.notes ?? '',
  }
}

async function jobSheetPdf(job: JobInfo, previewSvg: string) {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' })
  const L = 14
  const R = 196
  let y = 16
  const need = (h: number) => {
    if (y + h > 285) {
      pdf.addPage()
      y = 16
    }
  }
  const head = (t: string) => {
    need(12)
    y += 4
    pdf.setFont('helvetica', 'bold').setFontSize(10).setTextColor(79, 143, 31)
    pdf.text(t.toUpperCase(), L, y)
    pdf.setDrawColor(220).line(L, y + 1.5, R, y + 1.5)
    y += 6
  }
  const row = (k: string, v: string, swatch?: string) => {
    const lines = pdf.setFont('helvetica', 'normal').setFontSize(9).splitTextToSize(v, R - L - 52 - (swatch ? 6 : 0)) as string[]
    need(lines.length * 4.2 + 1)
    pdf.setFont('helvetica', 'bold').setTextColor(90).text(k, L, y)
    let x = L + 52
    if (swatch) {
      pdf.setFillColor(swatch).setDrawColor(160).rect(x, y - 3, 4, 4, 'FD')
      x += 6
    }
    pdf.setFont('helvetica', 'normal').setTextColor(20).text(lines, x, y)
    y += lines.length * 4.2 + 1
  }

  pdf.setFont('helvetica', 'bold').setFontSize(18).setTextColor(20).text('JOB SHEET', L, y)
  pdf.setFontSize(11).text(job.orderId, R, y, { align: 'right' })
  y += 6
  pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90).text(`Cactus Decal Lab · ${new Date(job.created).toLocaleString('en-GB')} · ships by ${job.shipsBy}`, L, y)
  y += 6
  if (job.designerProof) {
    pdf.setFillColor(255, 122, 26).rect(L, y - 4, R - L, 7, 'F')
    pdf.setFont('helvetica', 'bold').setTextColor(255).text('DESIGNER PROOF REQUESTED: send a proof and wait for approval before printing', L + 2, y + 0.8)
    y += 8
  }
  for (const w of job.warnings) {
    pdf.setFillColor(255, 235, 235).rect(L, y - 4, R - L, 7, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor(180, 20, 20).text(`CHECK: ${w}`, L + 2, y + 0.8)
    y += 8
  }

  const pv = await rasterPreview(previewSvg, 1600)
  if (pv) {
    const ph = Math.min(90, ((R - L) * pv.h) / pv.w)
    const pw = (ph * pv.w) / pv.h
    pdf.addImage(pv.url, 'JPEG', L + (R - L - pw) / 2, y, pw, ph)
    y += ph + 4
  }

  head('Bike and print')
  row('Bike', job.bike)
  row('Kit', job.kit)
  row('Template', job.template)
  row('Print size', `${job.printSizeMm[0]} × ${job.printSizeMm[1]} mm (with ${PROD.marginMm} mm margin) · ${job.pieces} pieces · ${PROD.bleedMm} mm bleed`)
  row('Scale', job.scale)
  head('Materials')
  row('Film', job.film)
  row('Laminate', job.laminate)
  row('Thickness', job.thickness)
  row('Extras', job.extras.join(', ') || 'None')
  head('Design')
  row('Base design', job.design)
  for (const z of job.zones) row(z.zone, `${z.colour}`, z.hex)
  for (const p of job.partColours) row(`${p.part} · ${p.zone}`, p.colour, hexOf(p.colour))
  head('Number and name')
  row('Number', `${job.rider.number} · ${job.rider.numberFont}`)
  row('Number colour', `${job.rider.numberColour} · outline ${job.rider.numberOutline}`, hexOf(job.rider.numberColour))
  row('Name', `${job.rider.name} · ${job.rider.nameFont}`)
  row('Name colour', `${job.rider.nameColour} · outline ${job.rider.nameOutline}`, hexOf(job.rider.nameColour))
  head('Logos, photos, text and shapes')
  if (!job.items.length) row('-', 'None')
  for (const it of job.items)
    row(
      it.kind,
      `${it.name} · ${it.part}${it.heightMm ? ` · ${it.heightMm} mm tall` : ''}${it.dpi ? ` · ${it.dpi} dpi${it.dpi < 100 ? ' (LOW)' : ''}` : ''}${it.mirrored ? ' · mirrored' : ''}${it.file ? ` · file: ${it.file}` : ''}`,
    )
  if (job.bikeColours.length) {
    head('Bike colours (preview only, not printed)')
    for (const b of job.bikeColours) row(b.part, b.hex, b.hex)
  }
  head('Price')
  for (const p of job.price) row(p.label, formatAED(p.amount))
  row('Total', formatAED(job.total))
  if (job.notes) {
    head('Customer notes')
    row('Notes', job.notes)
  }
  return new Uint8Array(pdf.output('arraybuffer'))
}

// ---------- The pack ----------

export interface ProductionOptions {
  orderId: string
  // Original files by layer id (uploads and library logos).
  assets?: Map<string, Asset>
}

export async function buildProductionPack(cfg: KitConfig, template: BikeTemplate | undefined, opts: ProductionOptions) {
  await loadKitDesigns()
  const file = await buildPrintSvg(cfg, template, { info: false })
  const id = slug(opts.orderId) || 'order'
  const files: Record<string, Uint8Array> = {}
  const add = (name: string, data: Uint8Array | string) => (files[`${id}/${name}`] = typeof data === 'string' ? strToU8(data) : data)

  // Full sheet.
  add(`${id}_print.svg`, file.svg)
  const layers: [string, string][] = [
    ['Artwork', file.pieces.map((p) => p.art).join('\n')],
    ['Bleed', file.pieces.map((p) => p.bleed).join('\n')],
    [PROD.cutSpot, file.pieces.map((p) => p.cut).join('\n')],
  ]
  add(`${id}_print.pdf`, await layeredPdf(file, layers))

  // Each piece on its own artboard.
  const mmU = file.scale.mmPerUnit
  const pad = (PROD.bleedMm + PROD.marginMm) / mmU
  file.pieces.forEach(({ piece, art, bleed, cut }, i) => {
    const b = piece.bbox
    const box: [number, number, number, number] = [b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2]
    const name = `${String(i + 1).padStart(2, '0')}-${slug(piece.role)}-${piece.side}`
    add(
      `pieces/${name}.svg`,
      svgDocument(box, mmU, defsFor(art, file.defsList), [
        ['Artwork', art],
        ['Bleed', bleed],
        [PROD.cutSpot, cut],
      ]),
    )
  })

  // Original files.
  const names = new Map<string, string>()
  const used = new Set<string>()
  for (const [layerId, a] of opts.assets ?? []) {
    let name = a.name.replace(/[^\w.-]+/g, '_') || 'file'
    for (let n = 2; used.has(name); n++) name = name.replace(/(\.[^.]*)?$/, `-${n}$1`)
    used.add(name)
    names.set(layerId, `logos/${name}`)
    add(`logos/${name}`, a.data)
  }

  const job = jobInfo(cfg, template, file, opts.orderId, names)
  add(`${id}_job.json`, JSON.stringify(job, null, 2))
  add(`${id}_job_sheet.pdf`, await jobSheetPdf(job, file.svg))

  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: /\.(png|jpe?g)$/i.test(k) ? 0 : 6 }]])))
  return { zip: new Blob([zip], { type: 'application/zip' }), fileName: `${id}_production.zip`, files: Object.keys(files), job, print: file }
}
