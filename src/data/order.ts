// An order (the cart) priced from its kits, shared by the cart page and the
// Stripe checkout function, so the total shown is the total charged. Takes
// kits as plain data (as sent by the browser) and never trusts their prices.

import { bikeById } from './bikes.js'
import { kitUsesNeon } from './designs.js'
import { CART_LIMITS, EXTRAS, FILMS, FINISHES, MATERIALS, SHIPPING, kitPrice, normalizeFinish, priceLines, type ExtraId, type MaterialId, type PriceLine, type ShippingId } from './pricing.js'

export interface OrderItemIn {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  config: any
  quantity?: number
}

export interface PricedItem {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  config: any
  quantity: number
  // The kit's name and what is in it, for receipts and the cart.
  name: string
  description: string
  lines: PriceLine[]
  unit: number
  total: number
}

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')

// One kit with its options cleaned up and priced.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function priceItem(c: any, quantity = 1): PricedItem {
  const { finish, film } = normalizeFinish(c?.finish, c?.film)
  const material: MaterialId = typeof c?.material === 'string' && c.material in MATERIALS ? c.material : 'standard'
  const extras: ExtraId[] = (Array.isArray(c?.extras) ? c.extras : []).filter((x: unknown): x is ExtraId => typeof x === 'string' && x in EXTRAS)
  const bike = bikeById(clip(c?.bikeId, 40))
  const kit = c?.kit === 'plates' ? 'plates' : 'full'
  const lines = priceLines({ kit, bikeType: bike.type, finish, film, material, extras, usesNeon: kitUsesNeon(c) })
  const unit = lines.reduce((s, l) => s + l.amount, 0)
  const q = Math.max(1, Math.min(CART_LIMITS.maxQuantity, Math.floor(Number(quantity) || 1)))
  const rider = [clip(c?.rider?.name, 20), c?.rider?.number ? `#${clip(c.rider.number, 4)}` : ''].filter(Boolean).join(' ')
  const description = [
    `${bike.make} ${bike.model} (${bike.years})`,
    `${FILMS[film].label}, ${FINISHES[finish].label} laminate, ${MATERIALS[material].label}`,
    extras.length ? extras.map((x) => EXTRAS[x].label).join(', ') : '',
    rider ? `Rider ${rider}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return { config: { ...c, finish, film, material, extras, kit }, quantity: q, name: `${kitPrice(kit, bike.type).label} · ${bike.make} ${bike.model}`, description, lines, unit, total: unit * q }
}

export function priceOrder(items: OrderItemIn[], shipping: unknown) {
  const priced = items.slice(0, CART_LIMITS.maxItems).map((i) => priceItem(i.config, i.quantity))
  const delivery: ShippingId = typeof shipping === 'string' && shipping in SHIPPING ? (shipping as ShippingId) : 'ae'
  const subtotal = priced.reduce((s, i) => s + i.total, 0)
  const ship = SHIPPING[delivery]
  return { items: priced, delivery, shipping: ship, subtotal, total: subtotal + ship.price }
}
