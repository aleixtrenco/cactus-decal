// Vercel serverless function: creates a Stripe Checkout session for the
// cart. Every price is recalculated here from src/data/prices.json (see
// api/_checkout.ts), never trusted from the browser.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { put } from '@vercel/blob'
import { randomUUID } from 'node:crypto'
import Stripe from 'stripe'
import { ACCESS, body } from './_lib.js'
import { prepareCheckout } from './_checkout.js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) return res.status(500).json({ error: 'Payments are not configured yet' })

  const origin = req.headers.origin ?? `https://${req.headers.host}`
  const orderId = `CDL-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 6).toUpperCase()}`
  const prepared = prepareCheckout(body(req), origin, orderId)
  if (!prepared) return res.status(400).json({ error: 'Your cart is empty' })

  try {
    const session = await new Stripe(key).checkout.sessions.create(prepared.params)
    // Full order record for the print team (admin page → Orders).
    try {
      await put(`orders/${orderId}.json`, JSON.stringify({ ...prepared.record, sessionId: session.id }), { access: ACCESS, contentType: 'application/json', addRandomSuffix: false })
    } catch (e) {
      // Payment still works without storage; a summary is in the Stripe metadata.
      console.error('Order not stored', e)
    }
    return res.status(200).json({ url: session.url, orderId })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ error: 'Could not start checkout' })
  }
}
