import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useCart } from '../store/cart'
import { motion } from 'framer-motion'
import AppLink from '../components/AppLink'
import { Footer, Header } from '../components/Chrome'
import Icon from '../components/Icon'
import { CONTACT } from '../data/site'

export default function Result({ ok }: { ok: boolean }) {
  const [params] = useSearchParams()
  const order = params.get('order')
  // Paid: the cart is done (the designs stay saved on this device).
  useEffect(() => {
    if (ok && params.get('session_id')) useCart.getState().clear()
  }, [ok, params])
  return (
    <>
      <Header solid />
      <main className="result" id="main">
        <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}>
          <span className="eyebrow">{ok ? 'Order confirmed' : 'Checkout cancelled'}</span>
          <h1 className="display" style={{ marginTop: 16 }}>
            {ok ? (
              <>
                You're on
                <br />
                <span style={{ color: 'var(--cactus)' }}>the grid.</span>
              </>
            ) : (
              <>
                No charge
                <br />
                was made.
              </>
            )}
          </h1>
          {ok && order && (
            <p className="order-no">
              Order <b>{order}</b>
            </p>
          )}
          <p>
            {ok
              ? `Thanks for your order. We'll send your final proof by email and WhatsApp within one working day. Questions? Message us on ${CONTACT.whatsapp}.`
              : 'Your kits are still in your cart. Check out whenever you are ready.'}
          </p>
          <AppLink to={ok ? '/' : '/cart'} className="btn btn-primary">
            {ok ? 'Back to home' : 'Back to my cart'} <Icon name="arrow" size={18} />
          </AppLink>
        </motion.div>
      </main>
      <Footer />
    </>
  )
}
