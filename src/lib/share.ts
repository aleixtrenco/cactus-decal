import { defaultConfig, type KitConfig } from '../store/config'
import { normalizeFinish } from '../data/pricing'

// Encodes a design (minus uploaded logos, which are too big for a URL) into
// a compact URL-safe string so customers can save or share their kit.
export function encodeConfig(c: KitConfig) {
  const { logos: _logos, layers, ...rest } = c
  void _logos
  // Uploaded images are too big for a link; library logos are links already.
  const json = JSON.stringify({ ...rest, layers: layers.filter((l) => l.kind !== 'image' || (l.src && !l.src.startsWith('data:'))) })
  return btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeConfig(s: string): KitConfig | null {
  try {
    const json = decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))
    const parsed = JSON.parse(json)
    const b = defaultConfig()
    return { ...b, ...parsed, ...normalizeFinish(parsed.finish, parsed.film), colors: { ...b.colors, ...parsed.colors }, rider: { ...b.rider, ...parsed.rider }, logos: [], layers: Array.isArray(parsed.layers) ? parsed.layers : [], partColors: parsed.partColors ?? {} }
  } catch {
    return null
  }
}

// Stores one uploaded image on our server; null when the server is not there
// (local preview).
export async function storeImage(dataUrl: string): Promise<string | null> {
  const up = await fetch('/api/logo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl }) })
  if (up.status === 404 || up.status === 405 || !up.headers.get('content-type')?.includes('json')) return null
  const j = await up.json()
  if (!up.ok) throw new Error(j.error ?? 'Upload failed')
  return j.path as string
}

// Uploads a layer's original file (kept on this device) for production,
// straight to storage. Undefined when it is not available.
export async function storeOriginal(key: string | undefined, name: string | undefined) {
  if (!key) return undefined
  try {
    const [{ getOriginal }, { upload }] = await Promise.all([import('./originals'), import('@vercel/blob/client')])
    const file = await getOriginal(key)
    if (!file) return undefined
    const safe = (name ?? file.name ?? 'file').replace(/[^\w.-]+/g, '_').slice(-80)
    const blob = await upload(`originals/${safe}`, file, { access: 'private', handleUploadUrl: '/api/original' })
    return blob.pathname
  } catch {
    // The designer copy is used instead.
    return undefined
  }
}

const base = () => `${location.origin}${location.pathname}${location.hash.split('?')[0]}`

// A link to this design. Saved on our server with its uploaded images when
// possible (short link); otherwise the whole design in the link, without
// uploaded images (`complete: false`).
export async function shareLink(c: KitConfig): Promise<{ url: string; complete: boolean }> {
  const hasUploads = c.layers.some((l) => l.src?.startsWith('data:'))
  try {
    const layers = []
    for (const l of c.layers) {
      if (l.src?.startsWith('data:')) {
        const path = await storeImage(l.src)
        if (!path) throw new Error('offline')
        layers.push({ ...l, src: undefined, path })
      } else layers.push(l)
    }
    const res = await fetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { ...c, logos: [], layers } }) })
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error('offline')
    const { id } = await res.json()
    return { url: `${base()}?s=${id}`, complete: true }
  } catch {
    return { url: `${base()}?d=${encodeConfig(c)}`, complete: !hasUploads }
  }
}

// A design saved behind a short link, with its images served by our server.
export async function loadShared(id: string): Promise<KitConfig | null> {
  try {
    const res = await fetch(`/api/share?id=${encodeURIComponent(id)}`)
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null
    const { config } = await res.json()
    const c = decodeConfig(btoa(unescape(encodeURIComponent(JSON.stringify(config)))))
    if (!c) return null
    return { ...c, layers: c.layers.map((l) => (l.path && !l.src ? { ...l, src: `/api/share?id=${encodeURIComponent(id)}&img=${encodeURIComponent(l.path)}` } : l)) }
  } catch {
    return null
  }
}
