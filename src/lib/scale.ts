// The real size of a template: millimetres per template unit.
//
// Read from the original SVG's width/height (with units). Files without units
// are Illustrator (72 px per inch) or browser/Inkscape (96 px per inch)
// pixels: whichever is closer to the size estimated from the bike. Without
// the original file, only that estimate is available (not for production).

import { MM_PER_WORLD } from './placement'
import { pieceToWorld, type BikeTemplate } from './templates'

export interface TemplateScale {
  mmPerUnit: number
  source: 'template' | 'file' | 'estimate'
  // How it was read, for the job sheet.
  note: string
  // The size estimated from the bike, to catch wrong files.
  estimate: number | null
  warning?: string
}

const UNITS: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6 }

export function estimateMmPerUnit(t: BikeTemplate) {
  const ks = t.pieces
    .filter((p) => p.parent === undefined && p.side === 'right' && ['shroud', 'sidePlate', 'rearFender'].includes(p.role))
    .map((p) => {
      const m = pieceToWorld(p, t.pieces)
      return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * MM_PER_WORLD
    })
    .sort((a, b) => a - b)
  return ks.length ? ks[Math.floor(ks.length / 2)] : null
}

export function templateScale(t: BikeTemplate & { mmPerUnit?: number }): TemplateScale {
  const estimate = estimateMmPerUnit(t)
  const check = (mm: number, s: TemplateScale): TemplateScale => {
    if (estimate && (mm / estimate > 1.35 || estimate / mm > 1.35))
      s.warning = `The file's size is ${Math.round((mm / estimate) * 100)}% of the size expected from the bike. Check the template's size before printing.`
    return s
  }
  if (t.mmPerUnit) return check(t.mmPerUnit, { mmPerUnit: t.mmPerUnit, source: 'template', note: `Set on the template: ${t.mmPerUnit} mm per unit`, estimate })
  const tag = t.svgText ? /<svg\b[^>]*>/i.exec(t.svgText)?.[0] : undefined
  const w = tag && /\swidth\s*=\s*["']\s*([\d.]+)\s*([a-z%]*)\s*["']/i.exec(tag)
  const vw = t.viewBox[2]
  if (w && w[2] !== '%' && +w[1] > 0) {
    const unit = w[2].toLowerCase()
    if (UNITS[unit]) {
      const mm = (+w[1] * UNITS[unit]) / vw
      return check(mm, { mmPerUnit: mm, source: 'file', note: `From the file: ${w[1]}${unit} wide`, estimate })
    }
    // Pixels: 72 per inch (Illustrator) or 96 (browsers, Inkscape).
    const at72 = (+w[1] * 25.4) / 72 / vw
    const at96 = (+w[1] * 25.4) / 96 / vw
    const use96 = estimate ? Math.abs(Math.log(at96 / estimate)) < Math.abs(Math.log(at72 / estimate)) : false
    const mm = use96 ? at96 : at72
    return check(mm, { mmPerUnit: mm, source: 'file', note: `From the file: ${w[1]} px wide, read at ${use96 ? 96 : 72} px per inch`, estimate })
  }
  if (t.svgText) {
    // No width: viewBox units are pixels (72 per inch for Illustrator).
    const mm = 25.4 / 72
    return check(mm, { mmPerUnit: mm, source: 'file', note: 'No size in the file: viewBox read as 72 px per inch', estimate })
  }
  return {
    mmPerUnit: estimate ?? 25.4 / 72,
    source: 'estimate',
    note: 'Estimated from the bike (no original template file)',
    estimate,
    warning: 'No original template file: the size is estimated. Upload the original SVG in Admin before printing.',
  }
}
