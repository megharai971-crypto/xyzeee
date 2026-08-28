const { query } = require('../config/db');
const { orderNumber, STATUS_FLOW } = require('../utils/helpers');
const { cartPayload } = require('./cartController');
const { notify } = require('../services/notificationService');
const { audit } = require('../utils/audit');
const env = require('../config/env');

async function createOrder(req, res, next) {
  try {
    const { addressId, notes } = req.body || {};
    if (!addressId) return res.status(400).json({ error: 'Delivery address is required.' });
    const addr = await query('SELECT * FROM addresses WHERE id = $1 AND user_id = $2', [addressId, req.user.id]);
    if (!addr.rows[0]) return res.status(400).json({ error: 'Address not found.' });
    const cart = await cartPayload(req.user.id);
    if (!cart.items.length) return res.status(400).json({ error: 'Your cart is empty.' });

    for (const it of cart.items) {
      if (Number(it.quantity_available) < Number(it.quantity)) {
        return res.status(400).json({ error: `${it.name} does not have enough stock.` });
      }
    }

    const eta = new Date(Date.now() + 36 * 3600 * 1000);
    const inserted = await query(
      `INSERT INTO orders (order_number, buyer_user_id, address_id, status, subtotal, delivery_fee, platform_fee, total, notes, estimated_delivery)
       VALUES ($1,$2,$3,'pending_payment',$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        orderNumber(),
        req.user.id,
        addressId,
        cart.subtotal,
        cart.deliveryFee,
        cart.platformFee,
        cart.total,
        notes || null,
        eta.toISOString(),
      ]
    );
    const order = inserted.rows[0];
    for (const it of cart.items) {
      await query(
        `INSERT INTO order_items (order_id, product_id, seller_user_id, product_name, quantity,
          farmer_unit_price, logistics_unit_fee, platform_unit_fee, unit_price, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          order.id,
          it.product_id,
          (await query('SELECT seller_user_id FROM products WHERE id = $1', [it.product_id])).rows[0].seller_user_id,
          it.name,
          it.quantity,
          it.farmer_price_per_unit,
          it.logistics_fee_per_unit,
          it.platform_fee_per_unit,
          it.unit_price,
          it.line_total,
        ]
      );
      await query(
        `UPDATE inventory SET reserved_quantity = reserved_quantity + $2,
          quantity_available = quantity_available - $2, updated_at = NOW() WHERE product_id = $1`,
        [it.product_id, it.quantity]
      );
    }
    await query(
      `INSERT INTO payments (order_id, provider, status, amount, currency) VALUES ($1,$2,'pending',$3,'inr')`,
      [order.id, env.stripeSecret ? 'stripe_test' : 'demo_test', order.total]
    );
    const cartRow = await query('SELECT id FROM cart WHERE user_id = $1', [req.user.id]);
    if (cartRow.rows[0]) await query('DELETE FROM cart_items WHERE cart_id = $1', [cartRow.rows[0].id]);
    await audit(req.user.id, 'order_created', 'order', order.id);
    res.status(201).json({ order });
  } catch (e) {
    next(e);
  }
}

function canView(user, order, itemSellerIds) {
  if (user.role === 'admin') return true;
  if (order.buyer_user_id === user.id) return true;
  if (['farmer', 'fpo'].includes(user.role) && itemSellerIds.includes(user.id)) return true;
  if (user.role === 'delivery') return true;
  return false;
}

async function listOrders(req, res, next) {
  try {
    let sql = `SELECT o.* FROM orders o`;
    const params = [];
    if (req.user.role === 'admin') {
      sql += ' ORDER BY o.created_at DESC';
    } else if (['farmer', 'fpo'].includes(req.user.role)) {
      sql = `SELECT DISTINCT o.* FROM orders o
             JOIN order_items oi ON oi.order_id = o.id
             WHERE oi.seller_user_id = $1 ORDER BY o.created_at DESC`;
      params.push(req.user.id);
    } else if (req.user.role === 'delivery') {
      sql = `SELECT o.* FROM orders o
             JOIN delivery_orders d ON d.order_id = o.id
             JOIN delivery_partners dp ON dp.id = d.partner_id
             WHERE dp.user_id = $1 OR d.status = 'unassigned'
             ORDER BY o.created_at DESC`;
      params.push(req.user.id);
    } else {
      sql += ' WHERE o.buyer_user_id = $1 ORDER BY o.created_at DESC';
      params.push(req.user.id);
    }
    const { rows } = await query(sql, params);
    res.json({ orders: rows });
  } catch (e) {
    next(e);
  }
}

async function getOrder(req, res, next) {
  try {
    const { rows } = await query('SELECT * FROM orders WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Order not found.' });
    const items = await query('SELECT * FROM order_items WHERE order_id = $1', [req.params.id]);
    const sellers = items.rows.map((i) => i.seller_user_id);
    if (!canView(req.user, rows[0], sellers)) return res.status(403).json({ error: 'Forbidden.' });
    const pay = await query('SELECT id, provider, status, amount, currency FROM payments WHERE order_id = $1', [
      req.params.id,
    ]);
    const del = await query('SELECT * FROM delivery_orders WHERE order_id = $1', [req.params.id]);
    const addr = rows[0].address_id
      ? await query('SELECT * FROM addresses WHERE id = $1', [rows[0].address_id])
      : { rows: [] };
    res.json({
      order: rows[0],
      items: items.rows,
      payment: pay.rows[0] || null,
      delivery: del.rows[0] || null,
      address: addr.rows[0] || null,
    });
  } catch (e) {
    next(e);
  }
}

const ROLE_TRANSITIONS = {
  farmer: { paid: 'farmer_confirmed', farmer_confirmed: 'pickup' },
  fpo: { paid: 'farmer_confirmed', farmer_confirmed: 'pickup' },
  delivery: {
    farmer_confirmed: 'pickup',
    pickup: 'in_transit',
    in_transit: 'out_for_delivery',
    out_for_delivery: 'delivered',
  },
  admin: Object.fromEntries(STATUS_FLOW.slice(1).map((s, i) => [STATUS_FLOW[i], s])),
};

async function patchStatus(req, res, next) {
  try {
    const nextStatus = req.body.status;
    const { rows } = await query('SELECT * FROM orders WHERE id = $1', [req.params.id]);
    const order = rows[0];
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (nextStatus === 'cancelled' && ['consumer', 'bulk_buyer', 'admin'].includes(req.user.role)) {
      if (!['pending_payment', 'paid', 'farmer_confirmed'].includes(order.status)) {
        return res.status(400).json({ error: 'This order can no longer be cancelled.' });
      }
      await query(`UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [order.id]);
      await audit(req.user.id, 'order_cancelled', 'order', order.id);
      return res.json({ order: { ...order, status: 'cancelled' } });
    }
    const map = req.user.role === 'admin' ? ROLE_TRANSITIONS.admin : ROLE_TRANSITIONS[req.user.role] || {};
    if (map[order.status] !== nextStatus) {
      return res.status(400).json({ error: `Cannot move from ${order.status} to ${nextStatus} with your role.` });
    }
    await query('UPDATE orders SET status = $2, updated_at = NOW() WHERE id = $1', [order.id, nextStatus]);
    if (nextStatus === 'delivered') {
      await query(
        `UPDATE farmer_payouts SET status = 'paid', paid_at = NOW() WHERE order_id = $1 AND status = 'pending'`,
        [order.id]
      );
      await query(`UPDATE delivery_orders SET status = 'delivered', delivered_at = NOW() WHERE order_id = $1`, [
        order.id,
      ]);
    }
    if (nextStatus === 'pickup') {
      await query(`UPDATE delivery_orders SET status = 'picked', picked_at = NOW() WHERE order_id = $1`, [order.id]);
    }
    if (nextStatus === 'in_transit' || nextStatus === 'out_for_delivery') {
      await query(`UPDATE delivery_orders SET status = $2 WHERE order_id = $1`, [order.id, nextStatus]);
    }
    await notify(order.buyer_user_id, 'Order update', `Order ${order.order_number} is now ${nextStatus.replace(/_/g, ' ')}.`, `/track-order.html?id=${order.id}`);
    await audit(req.user.id, 'order_status', 'order', order.id, { nextStatus });
    res.json({ order: { ...order, status: nextStatus } });
  } catch (e) {
    next(e);
  }
}

module.exports = { createOrder, listOrders, getOrder, patchStatus };
