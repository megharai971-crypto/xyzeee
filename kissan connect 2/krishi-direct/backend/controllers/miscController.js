const { query } = require('../config/db');
const paymentService = require('../services/paymentService');
const aiService = require('../services/aiService');
const { optimizeRoute } = require('../services/logisticsService');
const { notify, listForUser, markRead } = require('../services/notificationService');
const env = require('../config/env');

async function createCheckout(req, res, next) {
  try {
    const { orderId } = req.body || {};
    const { rows } = await query('SELECT * FROM orders WHERE id = $1 AND buyer_user_id = $2', [orderId, req.user.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Order not found.' });
    if (rows[0].status !== 'pending_payment') {
      return res.status(400).json({ error: 'This order is not awaiting payment.' });
    }
    const origin = req.headers.origin || env.clientUrl;
    const session = await paymentService.createCheckoutSession({
      order: rows[0],
      user: req.user,
      reqOrigin: origin,
    });
    res.json({ ...session, testMode: true, banner: 'Demo / Test Payment — no live charges.' });
  } catch (e) {
    next(e);
  }
}

async function demoComplete(req, res, next) {
  try {
    const { orderId, token } = req.body || {};
    const order = await paymentService.completeDemoPayment(orderId, token);
    res.json({ ok: true, order, banner: 'Demo / Test Payment recorded on server.' });
  } catch (e) {
    next(e);
  }
}

async function refund(req, res, next) {
  try {
    const result = await paymentService.refundOrder(req.body.orderId);
    res.json(result);
  } catch (e) {
    next(e);
  }
}

async function addresses(req, res, next) {
  try {
    if (req.method === 'GET') {
      const { rows } = await query('SELECT * FROM addresses WHERE user_id = $1 ORDER BY is_default DESC', [req.user.id]);
      return res.json({ addresses: rows });
    }
    const b = req.body || {};
    const { rows } = await query(
      `INSERT INTO addresses (user_id, label, line1, line2, city, state, pincode, latitude, longitude, is_default)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        req.user.id, b.label || 'Home', b.line1, b.line2 || '', b.city, b.state, b.pincode,
        b.latitude || 18.5204, b.longitude || 73.8567, !!b.isDefault,
      ]
    );
    res.status(201).json({ address: rows[0] });
  } catch (e) {
    next(e);
  }
}

async function adminOverview(_req, res, next) {
  try {
    const users = await query('SELECT role, COUNT(*)::int as c FROM users GROUP BY role');
    const orders = await query('SELECT status, COUNT(*)::int as c, COALESCE(SUM(total),0) as gmv FROM orders GROUP BY status');
    const gmv = await query(`SELECT COALESCE(SUM(total),0) as gmv FROM orders WHERE status NOT IN ('cancelled','pending_payment')`);
    const recent = await query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 12');
    const audit = await query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 20');
    res.json({ users: users.rows, orders: orders.rows, gmv: Number(gmv.rows[0].gmv), recent: recent.rows, audit: audit.rows });
  } catch (e) {
    next(e);
  }
}

async function adminUsers(_req, res, next) {
  try {
    const { rows } = await query(
      `SELECT id, email, full_name, phone, role, is_active, created_at FROM users ORDER BY created_at DESC`
    );
    res.json({ users: rows });
  } catch (e) {
    next(e);
  }
}

async function toggleUser(req, res, next) {
  try {
    await query('UPDATE users SET is_active = NOT is_active WHERE id = $1 AND role <> $2', [req.params.id, 'admin']);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
}

async function deliveryList(req, res, next) {
  try {
    const partner = await query('SELECT * FROM delivery_partners WHERE user_id = $1', [req.user.id]);
    const p = partner.rows[0];
    const assigned = await query(
      `SELECT d.*, o.order_number, o.status as order_status, o.total, o.estimated_delivery,
              a.line1, a.city, a.state, a.pincode
       FROM delivery_orders d
       JOIN orders o ON o.id = d.order_id
       LEFT JOIN addresses a ON a.id = o.address_id
       WHERE ($1::uuid IS NULL) OR d.partner_id = $1 OR d.status = 'unassigned'
       ORDER BY o.created_at DESC`,
      [p ? p.id : null]
    );
    res.json({ partner: p || null, deliveries: assigned.rows });
  } catch (e) {
    next(e);
  }
}

async function claimDelivery(req, res, next) {
  try {
    const partner = await query('SELECT * FROM delivery_partners WHERE user_id = $1', [req.user.id]);
    if (!partner.rows[0]) return res.status(400).json({ error: 'Not a delivery partner.' });
    await query(
      `UPDATE delivery_orders SET partner_id = $2, status = 'assigned', assigned_at = NOW()
       WHERE order_id = $1 AND (partner_id IS NULL OR partner_id = $2)`,
      [req.params.orderId, partner.rows[0].id]
    );
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
}

async function bulkList(req, res, next) {
  try {
    const { rows } = await query(
      `SELECT br.*, u.full_name as buyer_name FROM bulk_requests br
       JOIN users u ON u.id = br.buyer_user_id ORDER BY br.created_at DESC`
    );
    const quotes = await query(
      `SELECT bq.*, u.full_name as seller_name FROM bulk_quotes bq JOIN users u ON u.id = bq.seller_user_id`
    );
    res.json({ requests: rows, quotes: quotes.rows });
  } catch (e) {
    next(e);
  }
}

async function createBulk(req, res, next) {
  try {
    const b = req.body || {};
    const { rows } = await query(
      `INSERT INTO bulk_requests (buyer_user_id, product_name, quantity_kg, target_price, city, notes)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user.id, b.productName, b.quantityKg, b.targetPrice || null, b.city || '', b.notes || '']
    );
    res.status(201).json({ request: rows[0] });
  } catch (e) {
    next(e);
  }
}

async function quoteBulk(req, res, next) {
  try {
    const b = req.body || {};
    const { rows } = await query(
      `INSERT INTO bulk_quotes (request_id, seller_user_id, unit_price, available_kg, message)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [req.params.id, req.user.id, b.unitPrice, b.availableKg, b.message || '']
    );
    res.status(201).json({ quote: rows[0] });
  } catch (e) {
    next(e);
  }
}

async function featured(_req, res, next) {
  try {
    const products = await query(
      `SELECT p.id, p.name, p.consumer_price_per_unit, p.origin_city, p.rating_avg, p.is_organic,
              u.full_name as seller_name,
              (SELECT image_url FROM product_images WHERE product_id = p.id ORDER BY sort_order LIMIT 1) as image_url
       FROM products p JOIN users u ON u.id = p.seller_user_id
       WHERE p.is_active = TRUE ORDER BY p.rating_avg DESC LIMIT 8`
    );
    const farmers = await query(
      `SELECT u.full_name, fp.farm_name, fp.district, fp.state, fp.rating_avg, fp.is_organic
       FROM farmer_profiles fp JOIN users u ON u.id = fp.user_id LIMIT 6`
    );
    const stats = await query(`SELECT
      (SELECT COUNT(*) FROM users WHERE role IN ('farmer','fpo')) as farmers,
      (SELECT COUNT(*) FROM products WHERE is_active) as products,
      (SELECT COUNT(*) FROM orders WHERE status NOT IN ('cancelled','pending_payment')) as orders,
      (SELECT COALESCE(SUM(total),0) FROM orders WHERE status NOT IN ('cancelled','pending_payment')) as gmv
    `);
    res.json({ products: products.rows, farmers: farmers.rows, stats: stats.rows[0] });
  } catch (e) {
    next(e);
  }
}

module.exports = {
  createCheckout,
  demoComplete,
  refund,
  addresses,
  adminOverview,
  adminUsers,
  toggleUser,
  deliveryList,
  claimDelivery,
  bulkList,
  createBulk,
  quoteBulk,
  featured,
  aiService,
  optimizeRoute,
  listForUser,
  markRead,
  notify,
};
