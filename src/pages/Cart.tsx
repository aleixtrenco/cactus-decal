import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AppLink from '../components/AppLink'
import { Footer, Header } from '../components/Chrome'
import Icon from '../components/Icon'
import { CART_LIMITS, SHIPPING, formatAED, formatDay, shipEstimate, type ShippingId } from '../data/pricing'
import { priceItem, priceOrder } from '../data/order'
import { startCheckout } from '../lib/checkout'
import { kitDesignById, loadKitDesigns, useKitDesigns } from '../lib/kitDesigns'
import { useCart, type CartItem } from '../store/cart'
import { useConfig } from '../store/config'

// The latest ship date over the kits in the cart.
function shipsBy(items: CartItem[], delivery: ShippingId) {
  const ests = items.map((i) => shipEstimate({ finish: i.config.finish, film: i.config.film, material: i.config.material, extras: i.config.extras }, new Date(), delivery))
  if (!ests.length) return null
  return ests.reduce((a, b) => (b.ships > a.ships ? b : a))
}

function Line({ item }: { item: CartItem }) {
  const { remove, setQuantity, duplicate, setEditing } = useCart()
  const navigate = useNavigate()
  useKitDesigns((s) => s.designs)
  const p = priceItem(item.config, item.quantity)
  const design = kitDesignById(item.config.kitDesign?.id)?.name ?? 'Your own design'
  const edit = () => {
    useConfig.getState().load(structuredClone(item.config))
    useConfig.setState({ past: [], future: [], step: 1 })
    setEditing(item.id)
    navigate('/configurator')
  }
  return (
    <motion.li layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} className="cart-line">
      <div className="cart-thumb">{item.preview ? <img src={item.preview} alt="" /> : <Icon name="cube" size={28} />}</div>
      <div className="cart-info">
        <b>{p.name}</b>
        <small>
          {design} · {p.description}
        </small>
        <div className="cart-actions">
          <button className="link-btn" onClick={edit}>
            Edit design
          </button>
          <button className="link-btn" onClick={() => duplicate(item.id)}>
            Duplicate
          </button>
          <button className="link-btn danger" onClick={() => remove(item.id)}>
            Remove
          </button>
        </div>
      </div>
      <div className="qty" role="group" aria-label={`Quantity of ${p.name}`}>
        <button className="icon-btn icon-sm" onClick={() => setQuantity(item.id, item.quantity - 1)} disabled={item.quantity <= 1} aria-label="One fewer">
          −
        </button>
        <span aria-live="polite">{item.quantity}</span>
        <button className="icon-btn icon-sm" onClick={() => setQuantity(item.id, item.quantity + 1)} disabled={item.quantity >= CART_LIMITS.maxQuantity} aria-label="One more">
          +
        </button>
      </div>
      <div className="cart-price">
        <b>{formatAED(p.total)}</b>
        {item.quantity > 1 && <small>{formatAED(p.unit)} each</small>}
      </div>
    </motion.li>
  )
}

export default function Cart() {
  const { items, delivery, setDelivery, loaded } = useCart()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [demo, setDemo] = useState(false)
  useEffect(() => {
    loadKitDesigns()
  }, [])
  const order = priceOrder(
    items.map((i) => ({ config: i.config, quantity: i.quantity })),
    delivery,
  )
  const est = shipsBy(items, delivery)

  const checkout = async () => {
    setError(null)
    setBusy('Preparing your order…')
    try {
      const r = await startCheckout(items, delivery, setBusy)
      if ('demo' in r) setDemo(true)
      else window.location.href = r.url
    } catch (e) {
      setError(e instanceof Error ? `${e.message}. Please try again, or message us on WhatsApp.` : 'Checkout failed. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <Header solid />
      <main className="cart container" id="main">
        <h1 className="display">Your cart</h1>
        {loaded && !items.length ? (
          <div className="cart-empty">
            <p className="lead">Your cart is empty. Design a kit and add it here.</p>
            <AppLink to="/configurator" className="btn btn-primary">
              Design your kit <Icon name="arrow" size={18} />
            </AppLink>
          </div>
        ) : (
          <div className="cart-grid">
            <section aria-label="Kits">
              <ul className="cart-lines">
                <AnimatePresence initial={false}>
                  {items.map((i) => (
                    <Line key={i.id} item={i} />
                  ))}
                </AnimatePresence>
              </ul>
              <AppLink to="/configurator" className="btn btn-ghost btn-sm" onClick={() => useCart.getState().setEditing(null)}>
                <Icon name="plus" size={16} /> Design another kit
              </AppLink>
            </section>
            <aside className="cart-summary" aria-label="Order summary">
              <div className="group-label">Delivery</div>
              <div className="options">
                {(Object.keys(SHIPPING) as ShippingId[]).map((d) => (
                  <button key={d} className="option" aria-pressed={delivery === d} onClick={() => setDelivery(d)}>
                    <span>
                      <b>{SHIPPING[d].label}</b>
                      <small>{SHIPPING[d].note}</small>
                    </span>
                    <span className="price">{SHIPPING[d].price ? formatAED(SHIPPING[d].price) : 'Free'}</span>
                  </button>
                ))}
              </div>
              <table className="summary">
                <tbody>
                  <tr>
                    <th scope="row">Kits ({items.reduce((n, i) => n + i.quantity, 0)})</th>
                    <td className="amt">{formatAED(order.subtotal)}</td>
                  </tr>
                  <tr>
                    <th scope="row">{order.shipping.label}</th>
                    <td className="amt">{order.shipping.price ? formatAED(order.shipping.price) : 'Free'}</td>
                  </tr>
                  <tr className="total">
                    <th scope="row">Total</th>
                    <td className="amt">{formatAED(order.total)}</td>
                  </tr>
                </tbody>
              </table>
              {est && (
                <p className="ship-line">
                  <Icon name="pin" size={16} />
                  <span>
                    Ships by <b>{formatDay(est.ships)}</b>
                    {delivery !== 'pickup' && `, arrives ${formatDay(est.arrives[0])} – ${formatDay(est.arrives[1])}`}
                  </span>
                </p>
              )}
              <button className="btn btn-primary" style={{ width: '100%' }} disabled={!items.length || !!busy} onClick={checkout} aria-busy={!!busy}>
                <Icon name="lock" size={18} /> {busy ?? `Checkout · ${formatAED(order.total)}`}
              </button>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <p className="note">Secure payment by Stripe: card, Apple Pay and Google Pay. We send a final proof before printing.</p>
            </aside>
          </div>
        )}
        <AnimatePresence>
          {demo && (
            <motion.div className="dialog-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setDemo(false)}>
              <motion.div className="dialog" role="dialog" aria-modal="true" aria-labelledby="cart-demo" initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} onClick={(e) => e.stopPropagation()}>
                <h2 id="cart-demo">Preview mode</h2>
                <p>Payments aren&rsquo;t connected on this preview. Once the site is deployed with your Stripe keys, this opens a secure Stripe checkout for {formatAED(order.total)}.</p>
                <button className="btn btn-primary btn-sm" onClick={() => setDemo(false)} autoFocus>
                  OK
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
      <Footer />
    </>
  )
}
