// The cart: kits the customer finished, each with its design, quantity and
// a small picture. Saved on this device (IndexedDB, as designs with photos
// are too big for localStorage) until the order is paid.

import { create } from 'zustand'
import { CART_LIMITS, type ShippingId } from '../data/pricing'
import type { KitConfig } from './config'

export interface CartItem {
  id: string
  config: KitConfig
  quantity: number
  // A small picture of the kit (JPEG data URL).
  preview?: string
  addedAt: number
}

interface Cart {
  items: CartItem[]
  delivery: ShippingId
  loaded: boolean
  // The cart item being edited in the configurator, if any.
  editing: string | null
  add: (config: KitConfig, preview?: string) => string | null
  update: (id: string, config: KitConfig, preview?: string) => void
  remove: (id: string) => void
  setQuantity: (id: string, q: number) => void
  duplicate: (id: string) => void
  setDelivery: (d: ShippingId) => void
  setEditing: (id: string | null) => void
  clear: () => void
}

const KEY = 'cart'
const DB = 'cactus-cart'
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore('kv')
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}
async function save(v: unknown) {
  try {
    const d = await db()
    d.transaction('kv', 'readwrite').objectStore('kv').put(v, KEY)
  } catch {
    /* private browsing: the cart lasts for this visit */
  }
}
async function read(): Promise<{ items: CartItem[]; delivery: ShippingId } | null> {
  try {
    const d = await db()
    return await new Promise((res) => {
      const r = d.transaction('kv', 'readonly').objectStore('kv').get(KEY)
      r.onsuccess = () => res(r.result ?? null)
      r.onerror = () => res(null)
    })
  } catch {
    return null
  }
}

// Cleared before the saved cart finished loading (paid): don't bring it back.
let cleared = false
const id = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()))
const clampQ = (q: number) => Math.max(1, Math.min(CART_LIMITS.maxQuantity, Math.round(q) || 1))

export const useCart = create<Cart>((set, get) => ({
  items: [],
  delivery: 'ae',
  loaded: false,
  editing: null,
  add: (config, preview) => {
    if (get().items.length >= CART_LIMITS.maxItems) return null
    const item: CartItem = { id: id(), config: structuredClone(config), quantity: 1, preview, addedAt: Date.now() }
    set((s) => ({ items: [...s.items, item] }))
    return item.id
  },
  update: (itemId, config, preview) => set((s) => ({ items: s.items.map((i) => (i.id === itemId ? { ...i, config: structuredClone(config), preview: preview ?? i.preview } : i)) })),
  remove: (itemId) => set((s) => ({ items: s.items.filter((i) => i.id !== itemId), editing: s.editing === itemId ? null : s.editing })),
  setQuantity: (itemId, q) => set((s) => ({ items: s.items.map((i) => (i.id === itemId ? { ...i, quantity: clampQ(q) } : i)) })),
  duplicate: (itemId) =>
    set((s) => {
      const i = s.items.find((x) => x.id === itemId)
      if (!i || s.items.length >= CART_LIMITS.maxItems) return s
      return { items: [...s.items, { ...i, id: id(), config: structuredClone(i.config), addedAt: Date.now() }] }
    }),
  setDelivery: (delivery) => set({ delivery }),
  setEditing: (editing) => set({ editing }),
  clear: () => {
    cleared = true
    set({ items: [], editing: null })
    save({ items: [], delivery: get().delivery })
  },
}))

// Load the saved cart, then keep saving it.
if (typeof window !== 'undefined') {
  read().then((saved) => {
    if (saved && !cleared) useCart.setState({ items: saved.items ?? [], delivery: saved.delivery ?? 'ae' })
    useCart.setState({ loaded: true })
    useCart.subscribe((s, prev) => {
      if (s.items !== prev.items || s.delivery !== prev.delivery) save({ items: s.items, delivery: s.delivery })
    })
  })
}

export const cartCount = (items: CartItem[]) => items.reduce((n, i) => n + i.quantity, 0)
