const env = require('../config/env');
const { query } = require('../config/db');
const { notify } = require('./notificationService');
const { audit } = require('../utils/audit');

function stripeClient() {
  if (!env.stripeSecret) return null;
  return require('stripe')(env.stripeSecret);
}

async function markOrderPaid(orderId, extra = {}) {
  const { rows: existing } = await query('SELECT * FROM orders WHERE id = $1', [orderId]);
  const order = existing[0];
  if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });
  if (order.status !== 'pending_payment') return order;

  await query(
    `UPDATE orders SET status = 'paid', paid_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [orderId]
  );
  await query(
    `UPDATE payments SET status = 'succeeded', stripe_payment_intent = COALESCE($2, stripe_payment_intent),
     updated_at = NOW() WHERE order_id = $1`,
    [orderId, extra.paymentIntent || null]
  );
  await query(
    `INSERT INTO payment_transactions (payment_id, kind, amount, raw_event)
     SELECT id, 'charge', amount, $2 FROM payments WHERE order_id = $1`,
    [orderId, extra.raw || 'paid']
  );

  const { rows: items } = await query('SELECT * FROM order_items WHERE order_id = $1', [orderId]);
  for (const item of items) {
    const amount = Number(item.farmer_unit_price) * Number(item.quantity);
    await query(
      `INSERT INTO farmer_payouts (farmer_user_id, order_id, amount, status)
       VALUES ($1,$2,$3,'pending')`,
      [item.seller_user_id, orderId, amount]
    );
    await notify(
      item.seller_user_id,
      'New paid order',
      `Order ${order.order_number} includes ${item.quantity} ${item.product_name}. Please confirm.`,
      '/farmer-orders.html'
    );
  }

  const { rows: addr } = await query('SELECT * FROM addresses WHERE id = $1', [order.address_id]);
  const firstItem = items[0];
  let plat = { latitude: 19.9975, longitude: 73.7898 };
  if (firstItem) {
    const { rows: pr } = await query('SELECT latitude, longitude FROM products WHERE id = $1', [firstItem.product_id]);
    if (pr[0]) plat = pr[0];
  }
  const drop = addr[0] || {};
  await query(
    `INSERT INTO delivery_orders (order_id, pickup_lat, pickup_lng, drop_lat, drop_lng, status)
     VALUES ($1,$2,$3,$4,$5,'unassigned')
     ON CONFLICT (order_id) DO NOTHING`,
    [orderId, plat.latitude, plat.longitude, drop.latitude, drop.longitude]
  );

  await notify(
    order.buyer_user_id,
    'Payment successful (test/demo)',
    `Order ${order.order_number} is paid. Farmers will confirm shortly.`,
    '/track-order.html?id=' + orderId
  );
  await audit(order.buyer_user_id, 'payment_succeeded', 'order', orderId, extra);
  const { rows } = await query('SELECT * FROM orders WHERE id = $1', [orderId]);
  return rows[0];
}

async function createCheckoutSession({ order, user, reqOrigin }) {
  const origin = reqOrigin || env.clientUrl;
  const stripe = stripeClient();
  if (!stripe) {
    const demoToken = require('crypto').randomBytes(24).toString('hex');
    await query('UPDATE payments SET demo_token = $2, provider = $3 WHERE order_id = $1', [
      order.id,
      demoToken,
      'demo_test',
    ]);
    return {
      mode: 'demo',
      demo: true,
      message: 'Stripe is not configured. Using demo / test payment.',
      url: `${origin}/checkout.html?demoPay=1&orderId=${order.id}&token=${demoToken}`,
      sessionId: null,
    };
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    customer_email: user.email,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: 'inr',
          unit_amount: Math.round(Number(order.total) * 100),
          product_data: {
            name: `KrishiDirect Order ${order.order_number} (TEST)`,
            description: 'Demo / Test Payment — no real money is charged in live mode. Use Stripe test cards.',
          },
        },
      },
    ],
    metadata: { orderId: order.id, orderNumber: order.order_number },
    success_url: `${origin}/order-success.html?orderId=${order.id}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/checkout.html?canceled=1`,
  });

  await query('UPDATE payments SET stripe_session_id = $2, provider = $3 WHERE order_id = $1', [
    order.id,
    session.id,
    'stripe_test',
  ]);

  return { mode: 'stripe_test', demo: false, url: session.url, sessionId: session.id };
}

async function handleStripeWebhook(rawBody, signature) {
  const stripe = stripeClient();
  if (!stripe || !env.stripeWebhookSecret) {
    throw Object.assign(new Error('Stripe webhook is not configured'), { status: 400 });
  }
  const event = stripe.webhooks.constructEvent(rawBody, signature, env.stripeWebhookSecret);
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const orderId = session.metadata && session.metadata.orderId;
    if (orderId && session.payment_status === 'paid') {
      await markOrderPaid(orderId, {
        paymentIntent: session.payment_intent,
        raw: JSON.stringify({ type: event.type, id: event.id }),
      });
    }
  }
  if (event.type === 'checkout.session.expired' || event.type === 'payment_intent.payment_failed') {
    const obj = event.data.object;
    const orderId = (obj.metadata && obj.metadata.orderId) || null;
    if (orderId) {
      await query(`UPDATE payments SET status = 'failed', updated_at = NOW() WHERE order_id = $1`, [orderId]);
    }
  }
  return { received: true, type: event.type };
}

async function completeDemoPayment(orderId, token) {
  const { rows } = await query('SELECT * FROM payments WHERE order_id = $1', [orderId]);
  const pay = rows[0];
  if (!pay || !pay.demo_token || pay.demo_token !== token) {
    throw Object.assign(new Error('Invalid demo payment token'), { status: 400, publicMessage: 'Invalid demo payment.' });
  }
  return markOrderPaid(orderId, { raw: 'demo_test_complete' });
}

async function refundOrder(orderId) {
  const { rows } = await query(
    `SELECT o.*, p.stripe_payment_intent, p.provider, p.id as payment_id, p.amount
     FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.id = $1`,
    [orderId]
  );
  const row = rows[0];
  if (!row) throw Object.assign(new Error('Order not found'), { status: 404 });

  const stripe = stripeClient();
  if (row.provider === 'stripe_test' && stripe && row.stripe_payment_intent) {
    await stripe.refunds.create({ payment_intent: row.stripe_payment_intent });
  }
  await query(`UPDATE orders SET status = 'refunded', updated_at = NOW() WHERE id = $1`, [orderId]);
  await query(`UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE order_id = $1`, [orderId]);
  await query(
    `INSERT INTO payment_transactions (payment_id, kind, amount, raw_event) VALUES ($1,'refund',$2,'refund')`,
    [row.payment_id, row.amount]
  );
  return { refunded: true, mode: row.provider };
}

module.exports = {
  createCheckoutSession,
  handleStripeWebhook,
  completeDemoPayment,
  refundOrder,
  markOrderPaid,
};
