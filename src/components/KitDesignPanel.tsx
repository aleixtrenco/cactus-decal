import { useEffect, useMemo, useState } from 'react'
import { NEON_HEXES, SWATCHES, swatchName } from '../data/designs'
import { BIKE_PART_COLOURS, BIKE_PARTS, loadModelParts, partsOfModel, useModelParts } from '../data/bikeParts'
import { PATTERN_IDS, PATTERNS, parsePattern, patternPaint } from '../data/patterns'
import { kitDesignById, loadKitDesigns, useKitDesigns, zonesForPanel, type KitDesign } from '../lib/kitDesigns'
import { firstColor, paintCss, type Paint } from '../lib/paint'
import { useTemplates } from '../lib/templates'
import { formatAED } from '../data/pricing'
import { useConfig, type LayerPanel } from '../store/config'
import ColorField from './ColorField'
import Icon from './Icon'

// ---------- Base design gallery ----------

type Sort = 'popular' | 'price-low' | 'price-high'

export function DesignGallery({ onDone }: { onDone?: () => void }) {
  const { designs, loaded } = useKitDesigns()
  const current = useConfig((s) => s.config.kitDesign?.id)
  const choose = useConfig((s) => s.chooseKitDesign)
  const [tags, setTags] = useState<string[]>([])
  const [sort, setSort] = useState<Sort>('popular')
  useEffect(() => {
    loadKitDesigns()
  }, [])
  const allTags = useMemo(() => [...new Set(designs.flatMap((d) => d.tags))].sort(), [designs])
  const shown = useMemo(() => {
    const list = designs.filter((d) => tags.every((t) => d.tags.includes(t)))
    const by: Record<Sort, (a: KitDesign, b: KitDesign) => number> = {
      popular: (a, b) => (b.popularity ?? 0) - (a.popularity ?? 0),
      'price-low': (a, b) => (a.price ?? 0) - (b.price ?? 0),
      'price-high': (a, b) => (b.price ?? 0) - (a.price ?? 0),
    }
    return [...list].sort(by[sort])
  }, [designs, tags, sort])
  const pick = (id: string | null) => {
    choose(id)
    onDone?.()
  }

  return (
    <div className="gallery">
      <div className="gallery-tools">
        <div className="chips" role="group" aria-label="Filter by colour or theme">
          {allTags.map((t) => (
            <button key={t} className="chip chip-sm" aria-pressed={tags.includes(t)} onClick={() => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])}>
              {t}
            </button>
          ))}
        </div>
        <label className="gallery-sort">
          <span className="sr-only">Sort designs</span>
          <select className="input" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="popular">Most popular</option>
            <option value="price-low">Price: low to high</option>
            <option value="price-high">Price: high to low</option>
          </select>
        </label>
      </div>
      <div className="gallery-grid">
        <button className="design-tile" aria-pressed={!current} onClick={() => pick(null)}>
          <span className="design-thumb blank" aria-hidden="true">
            <Icon name="plus" size={28} />
          </span>
          <span className="design-meta">
            <b>Blank kit</b>
            <small>Start from nothing</small>
          </span>
        </button>
        {shown.map((d) => (
          <button key={d.id} className="design-tile" aria-pressed={current === d.id} onClick={() => pick(d.id)}>
            <span className="design-thumb">
              <img src={import.meta.env.BASE_URL + d.svg.replace(/^\//, '')} alt="" loading="lazy" />
              {d.bestseller && <em className="badge">Bestseller</em>}
            </span>
            <span className="design-meta">
              <b>{d.name}</b>
              <small>{d.price ? `+ ${formatAED(d.price)}` : 'Included'}</small>
            </span>
            <span className="swatch-dots" aria-hidden="true">
              {d.zones.map((z) => (
                <i key={z.id} style={{ background: z.color }} />
              ))}
            </span>
          </button>
        ))}
        {loaded && !shown.length && <p className="muted">No designs match those filters.</p>}
      </div>
    </div>
  )
}

// The chosen base design, with a button to change it.
export function BaseDesign() {
  const id = useConfig((s) => s.config.kitDesign?.id)
  useKitDesigns((s) => s.designs)
  const d = kitDesignById(id)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    loadKitDesigns()
  }, [])
  return (
    <div className="group">
      <div className="group-label">Base design</div>
      <div className="base-design">
        {d ? <img src={import.meta.env.BASE_URL + d.svg.replace(/^\//, '')} alt="" /> : <span className="design-thumb blank" aria-hidden="true" />}
        <div>
          <b>{d?.name ?? 'Blank kit'}</b>
          <small>{d?.blurb ?? 'Colour the parts and add your own shapes, text and logos.'}</small>
        </div>
        <button className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Close' : d ? 'Change' : 'Choose a design'}
        </button>
      </div>
      {open && <DesignGallery onDone={() => setOpen(false)} />}
    </div>
  )
}

// ---------- Colour zones ----------

type Tab = 'basic' | 'neon' | 'pattern' | 'custom'
const BASIC = SWATCHES.filter((s) => !s.neon)
const NEON = SWATCHES.filter((s) => s.neon)

function ZonePicker({ value, onChange }: { value: Paint; onChange: (p: Paint) => void }) {
  const pt = parsePattern(value)
  const hex = firstColor(value)
  const [tab, setTab] = useState<Tab>(pt ? 'pattern' : NEON_HEXES.has(hex) ? 'neon' : 'basic')
  const swatches = (list: typeof SWATCHES) => (
    <div className="swatch-row">
      {list.map((s) => (
        <button key={s.hex} className="swatch" style={{ background: s.hex, color: s.hex }} aria-pressed={!pt && value.toLowerCase() === s.hex.toLowerCase()} aria-label={s.name} title={s.name} onClick={() => onChange(s.hex)}>
          {s.neon && <span className="neon" aria-hidden="true" />}
        </button>
      ))}
    </div>
  )
  return (
    <div className="zone-picker">
      <div className="tabs" role="tablist" aria-label="Colour type">
        {(
          [
            ['basic', 'Basic'],
            ['neon', 'Neon'],
            ['pattern', 'Patterns'],
            ['custom', 'Custom'],
          ] as [Tab, string][]
        ).map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'basic' && swatches(BASIC)}
      {tab === 'neon' && (
        <>
          {swatches(NEON)}
          <p className="hint">Neon inks are printed with an extra fluorescent layer and cost a little more.</p>
        </>
      )}
      {tab === 'pattern' && (
        <>
          <div className="pattern-row">
            {PATTERN_IDS.map((id) => (
              <button key={id} className="pattern" aria-pressed={pt?.id === id} onClick={() => onChange(patternPaint(id, hex))} title={PATTERNS[id].label}>
                <i style={{ background: paintCss(patternPaint(id, hex)) }} />
                <span>{PATTERNS[id].label}</span>
              </button>
            ))}
            {pt && (
              <button className="pattern" onClick={() => onChange(hex)}>
                <i style={{ background: hex }} />
                <span>Plain</span>
              </button>
            )}
          </div>
          <p className="hint">Patterns use this zone&rsquo;s colour; pick the colour under Basic or Custom.</p>
        </>
      )}
      {tab === 'custom' && <ColorField label="Custom colour" value={pt ? pt.hex : value} onChange={(p) => onChange(pt ? patternPaint(pt.id, firstColor(p)) : p)} />}
    </div>
  )
}

// The design's colour zones for the whole kit or for the part being edited.
export function ZoneColours({ panel, partName }: { panel: LayerPanel; partName: string }) {
  const choice = useConfig((s) => s.config.kitDesign)
  const setZone = useConfig((s) => s.setZone)
  const clearPartZones = useConfig((s) => s.clearPartZones)
  useKitDesigns((s) => s.designs)
  const d = kitDesignById(choice?.id)
  const [open, setOpen] = useState<string | null>('base')
  const [scope, setScope] = useState<'kit' | 'part'>('kit')
  if (!d || !choice) return null
  const isPart = panel !== 'kit' && scope === 'part'
  const colours = isPart ? zonesForPanel(choice, panel) : choice.zones
  const own = Object.keys(choice.parts ?? {}).filter((k) => k.startsWith(`${panel}|`))
  return (
    <div className="group">
      <div className="group-label">
        Design colours <span>{d.name}</span>
      </div>
      {panel !== 'kit' && (
        <div className="chips" role="group" aria-label="Where the colours apply" style={{ marginBottom: 10 }}>
          <button className="chip chip-sm" aria-pressed={scope === 'kit'} onClick={() => setScope('kit')}>
            Whole kit
          </button>
          <button className="chip chip-sm" aria-pressed={scope === 'part'} onClick={() => setScope('part')}>
            {partName} only
          </button>
          {own.length > 0 && (
            <button className="chip chip-sm" onClick={() => clearPartZones(panel)}>
              Match the kit again
            </button>
          )}
        </div>
      )}
      <ul className="zones">
        {d.zones.map((z) => {
          const v = colours[z.id] ?? z.color
          const on = open === z.id
          return (
            <li key={z.id} className={on ? 'open' : ''}>
              <button className="zone-head" aria-expanded={on} onClick={() => setOpen(on ? null : z.id)}>
                <i className="zone-chip" style={{ background: paintCss(v) }} />
                <span>
                  <b>{z.label}</b>
                  <small>{swatchName(v)}</small>
                </span>
                <Icon name={on ? 'up' : 'down'} size={16} />
              </button>
              {on && <ZonePicker value={v} onChange={(p) => setZone(z.id, p, isPart ? panel : undefined)} />}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ---------- Bike colours (preview only) ----------

export function BikeColours() {
  const bikeId = useConfig((s) => s.config.bikeId)
  const colours = useConfig((s) => s.config.bikeColors)
  const setBikeColor = useConfig((s) => s.setBikeColor)
  const model = useTemplates((s) => s.templates[bikeId]?.model?.url)
  const map = useModelParts((s) => s.map)
  useEffect(() => {
    loadModelParts()
  }, [])
  const parts = partsOfModel(map, model)
  const list = BIKE_PARTS.filter((p) => parts[p.id])
  if (!list.length) return null
  return (
    <details className="group bike-colours">
      <summary className="group-label">
        Bike colours <span>Preview only, not printed</span>
      </summary>
      {list.map((p) => (
        <div key={p.id} className="bike-part">
          <span>{p.label}</span>
          <div className="swatch-row">
            {BIKE_PART_COLOURS.map((c) => (
              <button
                key={c.name}
                className={`swatch swatch-sm${c.hex ? '' : ' stock'}`}
                style={c.hex ? { background: c.hex } : undefined}
                aria-pressed={(colours?.[p.id] ?? '') === c.hex}
                aria-label={`${p.label}: ${c.name}`}
                title={c.name}
                onClick={() => setBikeColor(p.id, c.hex || null)}
              />
            ))}
          </div>
        </div>
      ))}
    </details>
  )
}
