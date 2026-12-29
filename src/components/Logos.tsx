import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { assetUrl, imageDpi, logoSpots, LOW_DPI, OK_DPI, placeOnSpot, printedHeightMm, type SpotMap } from '../lib/placement'
import { useTemplates } from '../lib/templates'
import { useConfig, type Layer } from '../store/config'

// ---------- Logo library (public/logos/index.json) ----------

export interface LibraryLogo {
  id: string
  name: string
  src: string
}
interface Category {
  id: string
  label: string
  logos: LibraryLogo[]
}

const useLibrary = create<{ cats: Category[] }>(() => ({ cats: [] }))
let loading: Promise<void> | null = null
const loadLibrary = () =>
  (loading ??= fetch(`${import.meta.env.BASE_URL}logos/index.json`)
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => [])
    .then((cats: Category[]) => useLibrary.setState({ cats: Array.isArray(cats) ? cats : [] })))


export function LogoLibrary({ onPick }: { onPick: (logo: LibraryLogo) => void }) {
  const cats = useLibrary((s) => s.cats)
  const [cat, setCat] = useState<string | null>(null)
  useEffect(() => {
    loadLibrary()
  }, [])
  const filled = cats.filter((c) => c.logos.length)
  const current = filled.find((c) => c.id === cat) ?? filled[0]
  const soon = cats.filter((c) => !c.logos.length)
  return (
    <div className="logo-library">
      <div className="chips lib-cats" role="tablist" aria-label="Logo categories">
        {filled.map((c) => (
          <button key={c.id} role="tab" className="chip chip-sm" aria-selected={current?.id === c.id} aria-pressed={current?.id === c.id} onClick={() => setCat(c.id)}>
            {c.label} <span className="count">{c.logos.length}</span>
          </button>
        ))}
      </div>
      <div className="logo-grid">
        {current?.logos.map((l) => (
          <button key={l.id} className="logo-pick" onClick={() => onPick(l)} title={l.name}>
            <img src={assetUrl(l.src)} alt="" loading="lazy" />
            <span>{l.name}</span>
          </button>
        ))}
      </div>
      {soon.length > 0 && <p className="hint">Coming soon: {soon.map((c) => c.label).join(', ')}. Need one now? Upload it, or ask us.</p>}
    </div>
  )
}

// ---------- Numbered positions on a part ----------

function SpotThumb({ map, n }: { map: SpotMap; n: number }) {
  const W = 56
  const H = Math.max(24, Math.min(56, W / map.aspect))
  const s = map.spots[n]
  const sx = (x: number) => 3 + x * (W - 6)
  const sy = (y: number) => H - 3 - y * (H - 6)
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {map.polys.map((p, i) => (
        <path key={i} d={`M${p.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join('L')}Z`} fill="rgba(242,240,232,0.14)" stroke="rgba(242,240,232,0.5)" strokeWidth={1} />
      ))}
      <circle cx={sx(s.x)} cy={sy(s.y)} r={4.5} fill="var(--cactus)" stroke="#0b0c09" strokeWidth={1.5} />
    </svg>
  )
}

// Buttons that move a layer onto one of its part's ready-made positions.
export function LogoPositions({ layer }: { layer: Layer }) {
  const config = useConfig((s) => s.config)
  const updateLayer = useConfig((s) => s.updateLayer)
  const template = useTemplates((s) => s.templates[config.bikeId])
  const map = logoSpots(layer.panel, template, config)
  if (!map.spots.length) return null
  const near = (i: number) => Math.hypot(layer.x - map.spots[i].x, layer.y - map.spots[i].y) < 0.02
  return (
    <>
      <div className="group-label" style={{ marginTop: 16 }}>
        Logo positions <span>Fitted inside the cut line</span>
      </div>
      <div className="spot-row" role="group" aria-label="Logo positions">
        {map.spots.map((_, i) => (
          <button key={i} className="spot" aria-pressed={near(i)} onClick={() => updateLayer(layer.id, placeOnSpot(layer, map.spots[i]))} aria-label={`Position ${i + 1}`}>
            <SpotThumb map={map} n={i} />
            <span>{i + 1}</span>
          </button>
        ))}
      </div>
    </>
  )
}

// ---------- Print resolution ----------

export function ResolutionNote({ layer }: { layer: Layer }) {
  const config = useConfig((s) => s.config)
  const template = useTemplates((s) => s.templates[config.bikeId])
  if (layer.kind !== 'image') return null
  if (layer.src?.startsWith('data:image/svg') || /\.svg$/i.test(layer.src ?? '')) return <p className="res ok">Vector file: sharp at any size.</p>
  const dpi = imageDpi(layer, template, config)
  if (dpi === null) return null
  const mm = Math.round(printedHeightMm(layer, template, config) ?? 0)
  const cls = dpi < LOW_DPI ? 'bad' : dpi < OK_DPI ? 'warn' : 'ok'
  const text =
    cls === 'ok'
      ? `Sharp: ${dpi} dpi at about ${mm} mm tall.`
      : cls === 'warn'
        ? `May print slightly soft: ${dpi} dpi at about ${mm} mm tall. A bigger file, or making it smaller, helps.`
        : `Low resolution: ${dpi} dpi at about ${mm} mm tall. It will look blurry or pixelated. Upload a larger file or an SVG.`
  return (
    <p className={`res ${cls}`} role={cls === 'ok' ? undefined : 'alert'}>
      {text}
    </p>
  )
}
