// Base designs and library logos uploaded in Admin (on top of the ones in
// public/designs and public/logos).
//
// GET ?kind=designs | logos      the lists (public)
// GET ?file=library/...          one of their files (public)
// POST (admin) { op: 'design', design, svgText }   add or replace a design
// POST (admin) { op: 'logo', category, label, name, dataUrl }   add a logo
// DELETE (admin) ?kind=designs|logos&id=...        remove one

import { del, get, put } from '@vercel/blob'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomUUID } from 'node:crypto'
import { ACCESS, body, readJson, requireAdmin, safeId } from './_lib.js'

const DESIGNS = 'library/designs.json'
const LOGOS = 'library/logos.json'
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' }
const opts = { access: ACCESS, addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 }

interface Design {
  id: string
  svg: string
  [k: string]: unknown
}
interface Logo {
  id: string
  name: string
  src: string
  path: string
}
interface Category {
  id: string
  label: string
  logos: Logo[]
}

const fileUrl = (path: string) => `/api/library?file=${encodeURIComponent(path)}`
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')
const num = (v: unknown, min: number, max: number) => Math.max(min, Math.min(max, Number(v) || 0))

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method === 'GET') {
      const file = typeof req.query.file === 'string' ? req.query.file : null
      if (file) {
        if (!/^library\/(designs|logos)\/[\w.-]+$/.test(file)) return res.status(400).json({ error: 'Bad path' })
        const r = await get(file, { access: ACCESS })
        if (!r || r.statusCode !== 200) return res.status(404).json({ error: 'Not found' })
        res.setHeader('Content-Type', r.blob.contentType ?? 'application/octet-stream')
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600')
        return res.status(200).send(Buffer.from(await new Response(r.stream).arrayBuffer()))
      }
      res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=300')
      if (req.query.kind === 'logos') return res.status(200).json({ categories: (await readJson<Category[]>(LOGOS)) ?? [] })
      return res.status(200).json({ designs: (await readJson<Design[]>(DESIGNS)) ?? [] })
    }

    if (!requireAdmin(req, res)) return

    if (req.method === 'POST') {
      const b = body<Record<string, unknown>>(req)
      if (b.op === 'design') {
        const d = (b.design ?? {}) as Record<string, unknown>
        const id = safeId(d.id)
        const svgText = typeof b.svgText === 'string' ? b.svgText : ''
        if (!id || !svgText.includes('<svg')) return res.status(400).json({ error: 'A design needs a name and an SVG file' })
        if (svgText.length > 3_500_000) return res.status(413).json({ error: 'That SVG is over 3.5 MB' })
        if (/<script|\son\w+\s*=|javascript:/i.test(svgText)) return res.status(400).json({ error: 'The SVG contains scripts; export it again without them' })
        const zones = (Array.isArray(d.zones) ? d.zones : [])
          .slice(0, 8)
          .map((z: Record<string, unknown>) => ({ id: safeId(z.id), label: clip(z.label, 40), color: /^#[0-9a-f]{6}$/i.test(String(z.color)) ? String(z.color).toLowerCase() : '' }))
          .filter((z) => z.id && z.color)
        if (!zones.length) return res.status(400).json({ error: 'Pick at least one colour zone' })
        const path = `library/designs/${id}.svg`
        await put(path, svgText, { ...opts, contentType: 'image/svg+xml' })
        const design = {
          id,
          name: clip(d.name, 60) || id,
          blurb: clip(d.blurb, 200),
          tags: (Array.isArray(d.tags) ? d.tags : []).map((t) => clip(t, 24).toLowerCase()).filter(Boolean).slice(0, 12),
          price: num(d.price, 0, 100000),
          popularity: num(d.popularity, 0, 1000),
          bestseller: !!d.bestseller,
          template: safeId(d.template),
          svg: fileUrl(path),
          zones,
          rider: d.rider && typeof d.rider === 'object' ? { numberColor: clip((d.rider as Record<string, unknown>).numberColor, 7), nameColor: clip((d.rider as Record<string, unknown>).nameColor, 7) } : undefined,
          updatedAt: new Date().toISOString(),
        }
        const list = ((await readJson<Design[]>(DESIGNS)) ?? []).filter((x) => x.id !== id)
        await put(DESIGNS, JSON.stringify([...list, design]), { ...opts, contentType: 'application/json' })
        return res.status(200).json({ design })
      }
      if (b.op === 'logo') {
        const m = /^data:([a-z+/]+);base64,(.+)$/.exec(String(b.dataUrl ?? ''))
        if (!m || !TYPES[m[1]]) return res.status(400).json({ error: 'Use an SVG, PNG or JPG file' })
        const buf = Buffer.from(m[2], 'base64')
        if (buf.length > 2.5 * 1024 * 1024) return res.status(413).json({ error: 'That logo is over 2.5 MB' })
        if (m[1] === 'image/svg+xml' && /<script|\son\w+\s*=|javascript:/i.test(buf.toString('utf8'))) return res.status(400).json({ error: 'The SVG contains scripts; export it again without them' })
        const catId = safeId(b.category) || 'logos'
        const id = `${catId}-${randomUUID().slice(0, 8)}`
        const path = `library/logos/${id}.${TYPES[m[1]]}`
        await put(path, buf, { ...opts, contentType: m[1] })
        const cats = (await readJson<Category[]>(LOGOS)) ?? []
        let cat = cats.find((c) => c.id === catId)
        if (!cat) cats.push((cat = { id: catId, label: clip(b.label, 40) || catId, logos: [] }))
        const logo = { id, name: clip(b.name, 60) || 'Logo', src: fileUrl(path), path }
        cat.logos.push(logo)
        await put(LOGOS, JSON.stringify(cats), { ...opts, contentType: 'application/json' })
        return res.status(200).json({ logo, category: { id: cat.id, label: cat.label } })
      }
      return res.status(400).json({ error: 'Unknown operation' })
    }

    if (req.method === 'DELETE') {
      const id = safeId(req.query.id)
      if (!id) return res.status(400).json({ error: 'Missing id' })
      if (req.query.kind === 'logos') {
        const cats = (await readJson<Category[]>(LOGOS)) ?? []
        const gone = cats.flatMap((c) => c.logos).find((l) => l.id === id)
        const next = cats.map((c) => ({ ...c, logos: c.logos.filter((l) => l.id !== id) })).filter((c) => c.logos.length)
        await put(LOGOS, JSON.stringify(next), { ...opts, contentType: 'application/json' })
        if (gone) await del(gone.path).catch(() => null)
        return res.status(200).json({ ok: true })
      }
      const list = (await readJson<Design[]>(DESIGNS)) ?? []
      await put(DESIGNS, JSON.stringify(list.filter((d) => d.id !== id)), { ...opts, contentType: 'application/json' })
      await del(`library/designs/${id}.svg`).catch(() => null)
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ error: 'Library storage is not set up. Connect a Vercel Blob store to this project.' })
  }
}
