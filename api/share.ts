// Saved designs behind short share links (?s=<id>).
// POST { config }: stores the design (uploaded images must already be stored
// with /api/logo and referenced by `path`) and returns its id.
// GET ?id=<id>: the design. GET ?id=<id>&img=<path>: one of its images (only
// images that design uses).

import { get, put } from '@vercel/blob'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomBytes } from 'node:crypto'
import { ACCESS, body, readJson, safeId } from './_lib.js'

const MAX = 400 * 1024

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method === 'POST') {
      const { config } = body<{ config?: unknown }>(req)
      const text = JSON.stringify(config ?? null)
      if (!config || typeof config !== 'object') return res.status(400).json({ error: 'No design' })
      if (text.length > MAX) return res.status(413).json({ error: 'Design is too big to share' })
      // Uploaded images are only allowed by reference.
      if (/"src":"data:/.test(text)) return res.status(400).json({ error: 'Upload images first' })
      const id = randomBytes(6).toString('base64url')
      await put(`shares/${id}.json`, text, { access: ACCESS, contentType: 'application/json', addRandomSuffix: false })
      return res.status(200).json({ id })
    }
    if (req.method === 'GET') {
      const id = safeId(req.query.id)
      if (!id) return res.status(400).json({ error: 'Missing id' })
      const config = await readJson<{ layers?: { path?: string }[] }>(`shares/${id}.json`)
      if (!config) return res.status(404).json({ error: 'Design not found' })
      const img = typeof req.query.img === 'string' ? req.query.img : null
      if (!img) {
        res.setHeader('Cache-Control', 'public, max-age=60')
        return res.status(200).json({ config })
      }
      if (!(config.layers ?? []).some((l) => l?.path === img)) return res.status(404).json({ error: 'Not in this design' })
      const r = await get(img, { access: ACCESS })
      if (!r || r.statusCode !== 200) return res.status(404).json({ error: 'Image not found' })
      res.setHeader('Content-Type', r.blob.contentType ?? 'application/octet-stream')
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      const buf = Buffer.from(await new Response(r.stream).arrayBuffer())
      return res.status(200).send(buf)
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ error: 'Could not reach saved designs' })
  }
}
