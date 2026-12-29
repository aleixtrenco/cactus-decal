// Builds the Stripe Checkout session and the order record for a cart.
// Separate from the route so it can be tested without Stripe.

import type Stripe from 'stripe'
import { priceOrder, type OrderItemIn } from '../src/data/order.js'

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')
// Only stored images are kept on an order (logos/…, originals/…).
const storedPath = (v: unknown, folder: string) => (typeof v === 'string' && new RegExp(`^${folder}/[\\w.-]+$`).test(v) ? v : undefined)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cleanLayers(layers: any) {
  if (!Array.isArray(layers)) return []
  return layers.slice(0, 60).map((l) => {
    if (!l || typeof l !== 'object') return l
    const out = { ...l, path: storedPath(l.path, 'logos'), originalPath: storedPath(l.originalPath, 'originals') }
    // Uploaded images are never inlined in an order; site files (library logos) stay as links.
    if (typeof out.src === 'string' && out.src.startsWith('data:')) delete out.src
    return out
  })
}

// Accepts { items: [{ config, quantity }], shipping } or an older single { config }.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function prepareCheckout(body: any, origin: string, orderId: string) {
  const raw: OrderItemIn[] = Array.isArray(body?.items) ? body.items : body?.config ? [{ config: body.config, quantity: 1 }] : []
  const order = priceOrder(
    raw.map((i) => ({ config: { ...(i?.config ?? {}), logos: [], layers: cleanLayers(i?.config?.layers) }, quantity: i?.quantity })),
    body?.shipping,
  )
  if (!order.items.length) return null

  const ship = order.shipping
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: 'payment',
    currency: 'aed',
    line_items: order.items.map((i) => ({
      quantity: i.quantity,
      price_data: { currency: 'aed', unit_amount: i.unit * 100, product_data: { name: i.name.slice(0, 250), description: i.description.slice(0, 500) } },
    })),
    shipping_options: [
      {
        shipping_rate_data: {
          type: 'fixed_amount',
          display_name: ship.label,
          fixed_amount: { amount: ship.price * 100, currency: 'aed' },
          ...(ship.days[1] > 0 ? { delivery_estimate: { minimum: { unit: 'business_day', value: Math.max(1, ship.days[0]) }, maximum: { unit: 'business_day', value: ship.days[1] } } } : {}),
        },
      },
    ],
    phone_number_collection: { enabled: true },
    ...(ship.countries.length ? { shipping_address_collection: { allowed_countries: ship.countries as Stripe.Checkout.SessionCreateParams.ShippingAddressCollection.AllowedCountry[] } } : {}),
    // A summary for the print team; the full order is stored separately.
    metadata: {
      order_id: orderId,
      kits: String(order.items.reduce((s, i) => s + i.quantity, 0)),
      delivery: ship.label,
      ...Object.fromEntries(order.items.slice(0, 10).map((i, n) => [`kit_${n + 1}`, clip(`${i.quantity} × ${i.name} · ${i.description}`, 500)])),
      notes: clip(order.items.map((i) => i.config.notes).filter(Boolean).join(' | '), 500),
    },
    success_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}&order=${orderId}`,
    cancel_url: `${origin}/checkout/cancel`,
  }
  const record = {
    id: orderId,
    createdAt: new Date().toISOString(),
    items: order.items.map((i) => ({ config: i.config, quantity: i.quantity, name: i.name, lines: i.lines, unit: i.unit, total: i.total })),
    delivery: { id: order.delivery, label: ship.label, price: ship.price },
    subtotal: order.subtotal,
    total: order.total,
    // Older admin views read the first kit here.
    config: order.items[0].config,
  }
  return { params, record }
}
