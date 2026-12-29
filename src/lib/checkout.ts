// Sends the cart to Stripe Checkout: uploads each kit's images first (one
// request each, to stay under the server's size limit), then the order.

import type { ShippingId } from '../data/pricing'
import type { CartItem } from '../store/cart'
import type { Layer } from '../store/config'
import { encodeConfig, storeImage, storeOriginal } from './share'

export type CheckoutResult = { url: string; orderId?: string } | { demo: true }

export async function startCheckout(items: CartItem[], delivery: ShippingId, progress?: (text: string) => void): Promise<CheckoutResult> {
  const out = []
  for (const [n, item] of items.entries()) {
    const layers: Layer[] = []
    for (const l of item.config.layers) {
      // Library logos are our own files, and shared designs' images are
      // stored already: sent by reference.
      if (l.kind !== 'image' || !l.src?.startsWith('data:')) {
        layers.push(l)
        continue
      }
      progress?.(`Uploading images for kit ${n + 1} of ${items.length}…`)
      const path = await storeImage(l.src)
      if (!path) return { demo: true }
      // The customer's original file, full size, for production.
      const originalPath = l.originalPath ?? (await storeOriginal(l.original, l.name))
      layers.push({ ...l, src: undefined, path, originalPath })
    }
    const { logos: _logos, ...rest } = item.config
    void _logos
    out.push({ config: { ...rest, layers, share: encodeConfig(item.config) }, quantity: item.quantity })
  }
  progress?.('Opening secure checkout…')
  const res = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: out, shipping: delivery }) })
  if (res.status === 404 || res.status === 405 || !res.headers.get('content-type')?.includes('json')) return { demo: true }
  const data = await res.json()
  if (!res.ok || !data.url) throw new Error(data.error || 'Checkout failed')
  return { url: data.url, orderId: data.orderId }
}
