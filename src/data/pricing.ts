// Prices, options and production times, from prices.json (edit that file to
// change or add options). Shared by the website and the Stripe checkout
// function, so the price a customer sees is the price they pay.

import type { BikeType } from './bikes.js'
import PRICES from './prices.json' with { type: 'json' }

export const CURRENCY = 'AED'

interface Option {
  label: string
  price: number
  note: string
  // Extra working days of production.
  days?: number
}

export type KitId = 'full' | 'plates'
export type FilmId = keyof typeof PRICES.films
// The laminate on top of the print.
export type FinishId = keyof typeof PRICES.laminates
export type MaterialId = keyof typeof PRICES.materials
export type ExtraId = keyof typeof PRICES.extras

// A fully custom full kit; the price depends on the bike type.
export const KIT_PRICES: Record<BikeType, { label: string; price: number }> = { MX: PRICES.kits.MX, Trail: PRICES.kits.Trail }
export const KIT_PARTS = 'Every piece of your model’s template: shrouds, side plates, front plate, fenders and the extra trim pieces'

// Number plates only: the front plate and both side plates, any bike.
export const PLATES_KIT = PRICES.kits.plates
export const PLATES_PARTS = 'Front number plate and both side plates, cut to your model’s template'

export const kitPrice = (kit: KitId | undefined, type: BikeType) => (kit === 'plates' ? PLATES_KIT : KIT_PRICES[type])

export const FILMS: Record<FilmId, Option> = PRICES.films
export const FINISHES: Record<FinishId, Option> = PRICES.laminates
export const MATERIALS: Record<MaterialId, Option> = PRICES.materials
export const EXTRAS: Record<ExtraId, Option> = PRICES.extras

export const NEON_SURCHARGE = PRICES.neonInks.price

// Older saved kits stored chrome and holographic as finishes.
export function normalizeFinish(finish: unknown, film: unknown): { finish: FinishId; film: FilmId } {
  const f = typeof finish === 'string' ? finish : 'gloss'
  const fl = typeof film === 'string' && film in FILMS ? (film as FilmId) : 'white'
  if (f === 'chrome') return { finish: 'gloss', film: 'chrome' }
  return { finish: f in FINISHES ? (f as FinishId) : 'gloss', film: fl }
}

export interface PriceInput {
  kit?: KitId
  bikeType: BikeType
  finish: FinishId
  film?: FilmId
  material: MaterialId
  extras: ExtraId[]
  usesNeon: boolean
}

export interface PriceLine {
  label: string
  amount: number
}

export function priceLines(p: PriceInput): PriceLine[] {
  const kit = kitPrice(p.kit, p.bikeType)
  const film = FILMS[p.film ?? 'white']
  const lines: PriceLine[] = [{ label: kit.label, amount: kit.price }]
  if (film.price) lines.push({ label: film.label, amount: film.price })
  if (FINISHES[p.finish].price) lines.push({ label: `${FINISHES[p.finish].label} laminate`, amount: FINISHES[p.finish].price })
  if (MATERIALS[p.material].price) lines.push({ label: MATERIALS[p.material].label, amount: MATERIALS[p.material].price })
  // Neon film already glows; neon inks on other films cost extra.
  if (p.usesNeon && p.film !== 'neon') lines.push({ label: PRICES.neonInks.label, amount: NEON_SURCHARGE })
  for (const id of p.extras) if (EXTRAS[id]) lines.push({ label: EXTRAS[id].label, amount: EXTRAS[id].price })
  return lines
}

export const priceTotal = (p: PriceInput) => priceLines(p).reduce((s, l) => s + l.amount, 0)

export const formatAED = (n: number) => `AED ${n.toLocaleString('en-AE')}`

// ---------- Estimated ship and delivery dates ----------

const S = PRICES.schedule
const isWorkday = (d: Date) => {
  const day = d.getDay()
  return day !== 0 && day !== 6 && !(S.holidays as string[]).includes(d.toISOString().slice(0, 10))
}
function addWorkdays(from: Date, n: number) {
  const d = new Date(from)
  while (n > 0) {
    d.setDate(d.getDate() + 1)
    if (isWorkday(d)) n--
  }
  return d
}

// Working days to make the order, from its options.
export function productionDays(p: Pick<PriceInput, 'finish' | 'film' | 'material' | 'extras'>) {
  return S.productionDays + (FILMS[p.film ?? 'white'].days ?? 0) + (FINISHES[p.finish].days ?? 0) + (MATERIALS[p.material].days ?? 0) + p.extras.reduce((s, x) => s + (EXTRAS[x]?.days ?? 0), 0)
}

export type ShippingId = keyof typeof PRICES.shipping
export const SHIPPING: Record<ShippingId, { label: string; price: number; note: string; countries: string[]; days: number[] }> = PRICES.shipping
export const CART_LIMITS = PRICES.cart

// When an order placed now ships, and arrives (in the UAE unless another
// delivery is given).
export function shipEstimate(p: Pick<PriceInput, 'finish' | 'film' | 'material' | 'extras'>, now = new Date(), delivery: ShippingId = 'ae') {
  // Orders after the cut-off, or on a day off, start the next working day.
  let start = new Date(now)
  if (!isWorkday(start) || start.getHours() >= S.cutoffHour) start = addWorkdays(start, 1)
  const ships = addWorkdays(start, productionDays(p) - 1)
  const [a, b] = SHIPPING[delivery].days
  return { ships, arrives: [addWorkdays(ships, a), addWorkdays(ships, b)] as [Date, Date] }
}

export const formatDay = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
