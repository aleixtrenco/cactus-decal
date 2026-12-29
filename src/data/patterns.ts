// Patterns and textures for a design's colour zones, as SVG tiles drawn in
// the zone's colour and a darker shade of it. A pattern paint is stored as
// "pt(<id>,#rrggbb)". Add a pattern by adding an entry here.

export interface PatternDef {
  label: string
  // One tile, size × size, in the colour `c` and its shade `d`.
  tile: (c: string, d: string) => string
  size: number
}

export const PATTERNS: Record<string, PatternDef> = {
  carbon: {
    label: 'Carbon',
    size: 8,
    tile: (c, d) => `<rect width="8" height="8" fill="${d}"/><rect width="4" height="4" fill="${c}"/><rect x="4" y="4" width="4" height="4" fill="${c}"/><path d="M0 0h4v1H0zM4 4h4v1H4z" fill="#ffffff" opacity=".12"/>`,
  },
  checker: {
    label: 'Checker',
    size: 20,
    tile: (c, d) => `<rect width="20" height="20" fill="${c}"/><rect width="10" height="10" fill="${d}"/><rect x="10" y="10" width="10" height="10" fill="${d}"/>`,
  },
  dots: {
    label: 'Dots',
    size: 16,
    tile: (c, d) => `<rect width="16" height="16" fill="${c}"/><circle cx="4" cy="4" r="2.6" fill="${d}"/><circle cx="12" cy="12" r="2.6" fill="${d}"/>`,
  },
  stripes: {
    label: 'Stripes',
    size: 16,
    tile: (c, d) => `<rect width="16" height="16" fill="${c}"/><path d="M-4 4L4-4M0 16L16 0M12 20L20 12" stroke="${d}" stroke-width="4"/>`,
  },
  camo: {
    label: 'Camo',
    size: 60,
    tile: (c, d) =>
      `<rect width="60" height="60" fill="${c}"/><path d="M4 8c8-6 18 2 14 10s-12 8-16 2 0-10 2-12zM34 4c10-2 20 6 14 14s-18 2-18-4 0-8 4-10zM20 34c8-4 22 0 20 10s-16 12-22 6-4-12 2-16zM46 40c6-2 14 4 12 10s-10 8-14 4-2-12 2-14z" fill="${d}"/>`,
  },
  digital: {
    label: 'Digital camo',
    size: 24,
    tile: (c, d) => `<rect width="24" height="24" fill="${c}"/><path d="M0 0h6v6H0zM6 6h6v6H6zM12 0h6v6h-6zM18 12h6v6h-6zM0 18h6v6H0zM12 12h6v6h-6zM6 18h6v6H6z" fill="${d}"/>`,
  },
}

export const PATTERN_IDS = Object.keys(PATTERNS)

// A darker shade of a hex colour (or lighter, for very dark colours).
export function shade(hex: string, k = 0.55) {
  const n = parseInt(hex.slice(1), 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  const light = r * 0.3 + g * 0.59 + b * 0.11 < 50
  const f = (v: number) => Math.round(light ? v + (255 - v) * 0.25 : v * k)
  return `#${[f(r), f(g), f(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

export const patternPaint = (id: string, hex: string) => `pt(${id},${hex})`
export function parsePattern(p: string): { id: string; hex: string } | null {
  const m = /^pt\(([a-z]+),(#[0-9a-f]{6})\)$/i.exec(p)
  return m && PATTERNS[m[1]] ? { id: m[1], hex: m[2] } : null
}

// One tile as a standalone SVG (for swatches and CSS previews).
export function patternTileSvg(id: string, hex: string, scale = 1) {
  const d = PATTERNS[id]
  const s = d.size * scale
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${d.size} ${d.size}">${d.tile(hex, shade(hex))}</svg>`
}
