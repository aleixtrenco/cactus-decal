// Admin tabs for the base designs and the logo library customers see.
// Uploads go to the server (api/library.ts) and show in the configurator
// right away; without a server (preview) they last for this browser tab.

import { useEffect, useMemo, useState } from 'react'
import { bikeById } from '../data/bikes'
import { dropDesign, loadKitDesigns, putLocalDesign, recolour, useKitDesigns, type KitDesign, type ZoneDef } from '../lib/kitDesigns'
import { dropLogo, loadLogoLibrary, putLocalLogo, useLogoLibrary, type LibraryLogo } from '../lib/logoLibrary'
import { assetUrl } from '../lib/placement'
import { encodeConfig } from '../lib/share'
import { useAvailableBikes, useTemplates } from '../lib/templates'
import { defaultConfig } from '../store/config'
import AppLink from './AppLink'
import Icon from './Icon'

type Mode = 'online' | 'offline'

async function adminFetch(path: string, pw: string, init: RequestInit = {}) {
  const res = await fetch(path, { ...init, headers: { ...(init.headers ?? {}), 'x-admin-password': pw, 'Content-Type': 'application/json' } })
  if (!res.headers.get('content-type')?.includes('json')) throw new Error('offline')
  const j = await res.json()
  if (!res.ok) throw new Error(j.error ?? 'The server refused that')
  return j
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
const readText = (f: File) => f.text()
const readDataUrl = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(r.result as string)
    r.onerror = rej
    r.readAsDataURL(f)
  })

// ---------- Designs ----------

// Colours in the SVG (6-digit hex; 3-digit ones are expanded) with the share
// of the drawing each one covers, biggest first.
async function findColours(svg: string): Promise<{ text: string; colours: { hex: string; share: number }[] }> {
  // Only colour settings (fill, stroke, stop-color, color; attributes or
  // CSS), never references such as url(#c12).
  const COLOUR = /((?:fill|stroke|stop-color|color)\s*[:=]\s*["']?\s*)#([0-9a-f]{3}|[0-9a-f]{6})(?![0-9a-f])/gi
  const text = svg.replace(COLOUR, (_, pre, h: string) => `${pre}#${h.length === 3 ? h.replace(/./g, (c) => c + c) : h}`)
  const found = [...new Set([...text.matchAll(COLOUR)].map((m) => `#${m[2]}`.toLowerCase()))]
  if (!found.length) return { text, colours: [] }
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }))
  const counts = new Map(found.map((h) => [h, 0]))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const W = 400
    const H = Math.max(1, Math.round((img.naturalHeight / (img.naturalWidth || 1)) * W)) || 200
    const c = Object.assign(document.createElement('canvas'), { width: W, height: H })
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.drawImage(img, 0, 0, W, H)
    const px = g.getImageData(0, 0, W, H).data
    const rgb = found.map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)])
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 200) continue
      let best = -1
      let bd = 40 * 40 * 3
      for (let k = 0; k < rgb.length; k++) {
        const d = (px[i] - rgb[k][0]) ** 2 + (px[i + 1] - rgb[k][1]) ** 2 + (px[i + 2] - rgb[k][2]) ** 2
        if (d < bd) [bd, best] = [d, k]
      }
      if (best >= 0) counts.set(found[best], counts.get(found[best])! + 1)
    }
  } catch {
    /* counts stay 0: order as written */
  } finally {
    URL.revokeObjectURL(url)
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0) || 1
  return { text, colours: found.map((hex) => ({ hex, share: counts.get(hex)! / total })).sort((a, b) => b.share - a.share) }
}

const TEST = ['#ff1744', '#2979ff', '#00e676', '#ffea00', '#d500f9', '#ff9100', '#00e5ff', '#76ff03']
const zoneLabel = (n: number) => (n === 0 ? 'Base colour' : `Accent colour ${n}`)

function DesignForm({ pw, mode, onSaved }: { pw: string; mode: Mode; onSaved: (d: KitDesign) => void }) {
  const bikes = useAvailableBikes()
  const templates = useTemplates((s) => s.templates)
  const [svg, setSvg] = useState<string | null>(null)
  const [fileName, setFileName] = useState('')
  const [colours, setColours] = useState<{ hex: string; share: number; use: boolean; label: string }[]>([])
  const [name, setName] = useState('')
  const [blurb, setBlurb] = useState('')
  const [tags, setTags] = useState('')
  const [price, setPrice] = useState(0)
  const [popularity, setPopularity] = useState(50)
  const [bestseller, setBestseller] = useState(false)
  const [template, setTemplate] = useState('')
  const [test, setTest] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const existing = useKitDesigns((s) => s.designs)

  const zones: ZoneDef[] = colours.filter((c) => c.use).map((c, i) => ({ id: i === 0 ? 'base' : `a${i}`, label: c.label || zoneLabel(i), color: c.hex }))
  const t = templates[template]
  const vbText = svg ? /viewBox\s*=\s*["']([^"']+)["']/i.exec(svg)?.[1] : undefined
  const vb: number[] | null = vbText ? vbText.trim().split(/[\s,]+/).map(Number) : null
  const vbWarning =
    t && vb && vb.length === 4 && (Math.abs(vb[2] - t.viewBox[2]) / t.viewBox[2] > 0.01 || Math.abs(vb[3] - t.viewBox[3]) / t.viewBox[3] > 0.01)
      ? `The file's artboard (${Math.round(vb[2])} × ${Math.round(vb[3])}) is not the ${bikeById(template).make} template's (${Math.round(t.viewBox[2])} × ${Math.round(t.viewBox[3])}). Draw the design on the template's own artboard, or the pieces will not line up.`
      : null
  // The drawing as drawn, or with every zone in a loud test colour.
  const preview = useMemo(() => {
    if (!svg) return null
    const d = { zones } as KitDesign
    const text = test ? recolour(svg, d, Object.fromEntries(zones.map((z, i) => [z.id, TEST[i % TEST.length]])), (vb?.[2] ?? 1000) / 180) : svg
    return URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svg, test, JSON.stringify(zones)])
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview])

  const pick = async (f: File | undefined) => {
    setMsg(null)
    if (!f) return
    if (!/svg/i.test(f.type) && !/\.svg$/i.test(f.name)) return setMsg({ ok: false, text: 'Choose an SVG file (File › Export › SVG in Illustrator).' })
    const raw = await readText(f)
    if (!raw.includes('<svg')) return setMsg({ ok: false, text: 'That file is not an SVG.' })
    const { text, colours: cs } = await findColours(raw)
    setSvg(text)
    setFileName(f.name)
    setColours(cs.map((c, i) => ({ ...c, use: i < 4 && c.share > 0.01, label: '' })))
    if (!name) setName(f.name.replace(/\.svg$/i, '').replace(/[-_]+/g, ' '))
  }

  const save = async () => {
    if (!svg) return
    const id = slug(name)
    if (!id) return setMsg({ ok: false, text: 'Give the design a name.' })
    if (!template) return setMsg({ ok: false, text: 'Choose the bike template the design is drawn on.' })
    if (!zones.length) return setMsg({ ok: false, text: 'Tick at least one colour customers can change.' })
    const meta = { id, name, blurb, tags: tags.split(',').map((x) => x.trim()).filter(Boolean), price, popularity, bestseller, template, zones }
    setBusy(true)
    setMsg(null)
    try {
      let design: KitDesign
      try {
        if (mode !== 'online') throw new Error('offline')
        design = (await adminFetch('/api/library', pw, { method: 'POST', body: JSON.stringify({ op: 'design', design: meta, svgText: svg }) })).design
        setMsg({ ok: true, text: `“${name}” is live in the configurator.` })
      } catch (e) {
        if ((e as Error).message !== 'offline') throw e
        design = { ...meta, svg: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), local: true }
        setMsg({ ok: true, text: `“${name}” added for this browser tab only (preview: no server to save it to).` })
      }
      putLocalDesign(design, svg)
      onSaved(design)
      setSvg(null)
      setColours([])
      setName('')
      setBlurb('')
      setTags('')
      setBestseller(false)
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Save failed' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="lib-form">
      <h2>Add a base design</h2>
      <p className="lead">
        Draw it in Illustrator on one bike&rsquo;s template, using one exact colour per area customers may change (base, accents). Export it as SVG on the template&rsquo;s artboard. The design fits every
        other bike piece by piece.
      </p>
      <div className="lib-grid">
        <div>
          <label className="btn btn-primary btn-sm" style={{ cursor: 'pointer' }}>
            <Icon name="upload" size={16} /> {svg ? 'Choose another SVG' : 'Choose design SVG'}
            <input type="file" accept=".svg,image/svg+xml" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
          </label>
          {fileName && <small className="muted"> {fileName}</small>}
          <div className="field">
            <label htmlFor="d-template">Drawn on the template of</label>
            <select id="d-template" className="select" value={template} onChange={(e) => setTemplate(e.target.value)}>
              <option value="">Choose a bike…</option>
              {bikes.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.make} {b.model} ({b.years})
                </option>
              ))}
            </select>
          </div>
          {vbWarning && <p className="res warn">{vbWarning}</p>}
          <div className="field">
            <label htmlFor="d-name">Name</label>
            <input id="d-name" className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            {existing.some((d) => d.id === slug(name)) && <small className="muted">Replaces the design with this name.</small>}
          </div>
          <div className="field">
            <label htmlFor="d-blurb">Short description</label>
            <input id="d-blurb" className="input" value={blurb} maxLength={200} onChange={(e) => setBlurb(e.target.value)} placeholder="e.g. Split tiger stripes with a fade" />
          </div>
          <div className="field">
            <label htmlFor="d-tags">Colours and themes, for the filters</label>
            <input id="d-tags" className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="red, white, classic" />
          </div>
          <div className="row-2">
            <div className="field">
              <label htmlFor="d-price">Extra price (AED)</label>
              <input id="d-price" className="input" type="number" min={0} value={price} onChange={(e) => setPrice(+e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="d-pop">Popularity (sort order)</label>
              <input id="d-pop" className="input" type="number" min={0} max={1000} value={popularity} onChange={(e) => setPopularity(+e.target.value)} />
            </div>
          </div>
          <label className="check">
            <input type="checkbox" checked={bestseller} onChange={(e) => setBestseller(e.target.checked)} />
            <span>Show a Bestseller badge</span>
          </label>
        </div>
        <div>
          {preview ? (
            <figure className="lib-preview">
              <img src={preview} alt="The design as uploaded" />
              <figcaption>
                <button className="chip chip-sm" aria-pressed={test} onClick={() => setTest(!test)}>
                  {test ? 'Showing zones in test colours' : 'Test the colour zones'}
                </button>
              </figcaption>
            </figure>
          ) : (
            <div className="lib-preview empty">Your design appears here.</div>
          )}
          {colours.length > 0 && (
            <>
              <div className="group-label" style={{ marginTop: 14 }}>
                Colours customers can change <span>Biggest area first</span>
              </div>
              <ul className="lib-colours">
                {colours.map((c, i) => {
                  const n = colours.slice(0, i).filter((x) => x.use).length
                  return (
                    <li key={c.hex}>
                      <label className="check" style={{ margin: 0 }}>
                        <input type="checkbox" checked={c.use} onChange={(e) => setColours(colours.map((x) => (x.hex === c.hex ? { ...x, use: e.target.checked } : x)))} />
                        <i style={{ background: c.hex }} />
                        <span>
                          {c.hex.toUpperCase()} <small className="muted">{Math.round(c.share * 100)}%</small>
                        </span>
                      </label>
                      {c.use && (
                        <input className="input" aria-label={`Name of the ${c.hex} zone`} value={c.label} placeholder={zoneLabel(n)} onChange={(e) => setColours(colours.map((x) => (x.hex === c.hex ? { ...x, label: e.target.value } : x)))} />
                      )}
                    </li>
                  )
                })}
              </ul>
              <p className="hint">The first ticked colour is the base. Untick colours that should stay as drawn (outlines, logos, white highlights).</p>
            </>
          )}
        </div>
      </div>
      {msg && (
        <p className={msg.ok ? 'res ok' : 'error'} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </p>
      )}
      <button className="btn btn-primary" onClick={save} disabled={!svg || busy} aria-busy={busy}>
        <Icon name="check" size={18} /> {busy ? 'Saving…' : 'Save design'}
      </button>
    </section>
  )
}

export function DesignsAdmin({ pw, mode }: { pw: string; mode: Mode }) {
  const designs = useKitDesigns((s) => s.designs)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    loadKitDesigns()
  }, [])
  const uploaded = (d: KitDesign) => d.local || d.svg.startsWith('/api/library')
  const remove = async (d: KitDesign) => {
    if (!confirm(`Remove “${d.name}” from the gallery? Kits already ordered keep their files.`)) return
    setError(null)
    try {
      if (!d.local) await adminFetch(`/api/library?kind=designs&id=${encodeURIComponent(d.id)}`, pw, { method: 'DELETE' })
      dropDesign(d.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Remove failed')
    }
  }
  const tryLink = (d: KitDesign) => `/configurator?d=${encodeConfig({ ...defaultConfig(), bikeId: d.template, kitDesign: { id: d.id, zones: Object.fromEntries(d.zones.map((z) => [z.id, z.color])) } })}`
  return (
    <div className="lib-admin">
      <DesignForm pw={pw} mode={mode} onSaved={() => undefined} />
      <h2 style={{ marginTop: 40 }}>Designs in the gallery</h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ul className="lib-list">
        {designs.map((d) => (
          <li key={d.id}>
            <img src={assetUrl(d.svg)} alt="" />
            <div>
              <b>{d.name}</b>
              <small>
                {d.local ? 'This tab only' : uploaded(d) ? 'Uploaded' : 'Built in (website files)'} · {bikeById(d.template).make} {bikeById(d.template).model} · {d.zones.length} colour zones
                {d.price ? ` · + AED ${d.price}` : ''}
              </small>
              <span className="swatch-dots">
                {d.zones.map((z) => (
                  <i key={z.id} style={{ background: z.color }} title={z.label} />
                ))}
              </span>
            </div>
            <span className="review-actions" style={{ marginTop: 0 }}>
              <AppLink className="btn btn-ghost btn-sm" to={tryLink(d)} target="_blank">
                Try it
              </AppLink>
              {uploaded(d) && (
                <button className="btn btn-ghost btn-sm" onClick={() => remove(d)}>
                  <Icon name="trash" size={16} /> Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ---------- Logos ----------

export function LogosAdmin({ pw, mode }: { pw: string; mode: Mode }) {
  const cats = useLogoLibrary((s) => s.cats)
  const [cat, setCat] = useState('')
  const [newLabel, setNewLabel] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => {
    loadLogoLibrary()
  }, [])
  const isNew = cat === '__new'
  // A new category with the name of an existing one (e.g. an empty built-in
  // one) fills that one.
  const same = cats.find((c) => c.label.trim().toLowerCase() === newLabel.trim().toLowerCase())
  const target = isNew ? (same ?? { id: slug(newLabel), label: newLabel.trim() }) : cats.find((c) => c.id === cat)

  const upload = async (files: FileList | null) => {
    setMsg(null)
    if (!files?.length) return
    if (!target?.id) return setMsg({ ok: false, text: 'Choose a category first (or name a new one).' })
    let done = 0
    let local = false
    const problems: string[] = []
    for (const f of [...files]) {
      setBusy(`Uploading ${done + 1} of ${files.length}…`)
      if (!/^image\/(png|jpeg|svg\+xml)$/.test(f.type)) {
        problems.push(`${f.name}: use SVG, PNG or JPG`)
        continue
      }
      if (f.size > 2.5 * 1024 * 1024) {
        problems.push(`${f.name}: over 2.5 MB`)
        continue
      }
      const dataUrl = await readDataUrl(f)
      const name = f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ')
      try {
        if (mode !== 'online') throw new Error('offline')
        const r = await adminFetch('/api/library', pw, { method: 'POST', body: JSON.stringify({ op: 'logo', category: target.id, label: target.label, name, dataUrl }) })
        putLocalLogo(r.category, { ...r.logo, uploaded: true })
      } catch (e) {
        if ((e as Error).message !== 'offline') {
          problems.push(`${f.name}: ${(e as Error).message}`)
          continue
        }
        local = true
        putLocalLogo({ id: target.id, label: target.label }, { id: `${target.id}-${Date.now().toString(36)}${done}`, name, src: dataUrl, uploaded: true })
      }
      done++
    }
    setBusy(null)
    if (isNew && done) setCat(target.id)
    setMsg({ ok: !problems.length, text: [done ? `${done} ${done === 1 ? 'logo' : 'logos'} added to ${target.label}${local ? ' for this browser tab only (preview: no server).' : '.'}` : '', ...problems].filter(Boolean).join(' ') })
  }

  const remove = async (l: LibraryLogo) => {
    setMsg(null)
    try {
      if (mode === 'online' && !l.src.startsWith('data:')) await adminFetch(`/api/library?kind=logos&id=${encodeURIComponent(l.id)}`, pw, { method: 'DELETE' })
      dropLogo(l.id)
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Remove failed' })
    }
  }

  return (
    <div className="lib-admin">
      <section className="lib-form">
        <h2>Add logos to the library</h2>
        <p className="lead">Customers pick these under Design › Logos &amp; more › Logo library. SVG prints sharpest; PNG and JPG need to be large (2000 px or more). Only add logos you are allowed to print.</p>
        <div className="row-inline">
          <select className="select" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
            <option value="">Choose a category…</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label} ({c.logos.length})
              </option>
            ))}
            <option value="__new">New category…</option>
          </select>
          {isNew && <input className="input" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Category name, e.g. Oils & lubes" aria-label="New category name" />}
          <label className={`btn btn-primary btn-sm${!target?.id ? ' disabled' : ''}`} style={{ cursor: 'pointer' }} aria-disabled={!target?.id}>
            <Icon name="upload" size={16} /> {busy ?? 'Choose logo files'}
            <input type="file" multiple accept="image/svg+xml,image/png,image/jpeg" className="sr-only" disabled={!target?.id || !!busy} onChange={(e) => (upload(e.target.files), (e.target.value = ''))} />
          </label>
        </div>
        {msg && (
          <p className={msg.ok ? 'res ok' : 'error'} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
          </p>
        )}
      </section>
      {cats.map((c) => (
        <section key={c.id} className="lib-cat">
          <h3>
            {c.label} <small className="muted">{c.logos.length ? `${c.logos.length} logos` : 'Empty: shown to customers as coming soon'}</small>
          </h3>
          <div className="logo-grid">
            {c.logos.map((l) => (
              <div key={l.id} className="logo-pick">
                <img src={assetUrl(l.src)} alt="" />
                <span>{l.name}</span>
                {l.uploaded ? (
                  <button className="link-btn danger" onClick={() => remove(l)} aria-label={`Remove ${l.name}`}>
                    Remove
                  </button>
                ) : (
                  <small className="muted">Built in</small>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
