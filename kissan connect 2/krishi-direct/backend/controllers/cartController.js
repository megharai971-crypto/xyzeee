const { query } = require('../config/db');
const env = require('../config/env');

async function getOrCreateCart(userId) {
  const found = await query('SELECT * FROM cart WHERE user_id = $1', [userId]);
  if (found.rows[0]) return found.rows[0];
  const created = await query('INSERT INTO cart (user_id) VALUES ($1) RETURNING *', [userId]);
  return created.rows[0];
}

async function cartPayload(userId) {
  const cart = await getOrCreateCart(userId);
  const { rows: items } = await query(
    `SELECT ci.*, p.name, p.unit, p.consumer_price_per_unit, p.farmer_price_per_unit,
            p.logistics_fee_per_unit, p.platform_fee_per_unit, p.origin_city,
            i.quantity_available,
            (SELECT image_url FROM product_images WHERE product_id = p.id ORDER BY sort_order LIMIT 1) as image_url
     FROM cart_items ci
     JOIN products p ON p.id = ci.product_id
     LEFT JOIN inventory i ON i.product_id = p.id
     WHERE ci.cart_id = $1`,
    [cart.id]
  );
  let subtotal = 0;
  let platformFee = 0;
  let deliveryFee = 0;
  const mapped = items.map((it) => {
    const qty = Number(it.quantity);
    const unit = Number(it.consumer_price_per_unit);
    const line = qty * unit;
    subtotal += line;
    platformFee += qty * Number(it.platform_fee_per_unit);
    deliveryFee += qty * Number(it.logistics_fee_per_unit);
    return { ...it, quantity: qty, unit_price: unit, line_total: line };
  });
  return {
    cartId: cart.id,
    items: mapped,
    subtotal: Number(subtotal.toFixed(2)),
    deliveryFee: Number(deliveryFee.toFixed(2)),
    platformFee: Number(platformFee.toFixed(2)),
    total: Number((subtotal).toFixed(2)),
    note: 'Consumer price already includes farmer share, logistics and platform fee per kg.',
  };
}

async function getCart(req, res, next) {
  try {
    res.json(await cartPayload(req.user.id));
  } catch (e) {
    next(e);
  }
}

async function addItem(req, res, next) {
  try {
    const { productId, quantity } = req.body || {};
    const qty = Number(quantity || 1);
    if (!productId || qty <= 0) return res.status(400).json({ error: 'Product and quantity required.' });
    const cart = await getOrCreateCart(req.user.id);
    const inv = await query(
      `SELECT i.quantity_available, p.is_active FROM products p
       LEFT JOIN inventory i ON i.product_id = p.id WHERE p.id = $1`,
      [productId]
    );
    if (!inv.rows[0] || !inv.rows[0].is_active) return res.status(404).json({ error: 'Product not available.' });
    if (Number(inv.rows[0].quantity_available) < qty) {
      return res.status(400).json({ error: 'Not enough inventory for that quantity.' });
    }
    const existing = await query('SELECT * FROM cart_items WHERE cart_id = $1 AND product_id = $2', [
      cart.id,
      productId,
    ]);
    if (existing.rows[0]) {
      await query('UPDATE cart_items SET quantity = quantity + $3 WHERE cart_id = $1 AND product_id = $2', [
        cart.id,
        productId,
        qty,
      ]);
    } else {
      await query('INSERT INTO cart_items (cart_id, product_id, quantity) VALUES ($1,$2,$3)', [
        cart.id,
        productId,
        qty,
      ]);
    }
    await query('UPDATE cart SET updated_at = NOW() WHERE id = $1', [cart.id]);
    res.json(await cartPayload(req.user.id));
  } catch (e) {
    next(e);
  }
}

async function updateItem(req, res, next) {
  try {
    const qty = Number(req.body.quantity);
    const cart = await getOrCreateCart(req.user.id);
    if (qty <= 0) {
      await query('DELETE FROM cart_items WHERE cart_id = $1 AND product_id = $2', [cart.id, req.params.productId]);
    } else {
      await query('UPDATE cart_items SET quantity = $3 WHERE cart_id = $1 AND product_id = $2', [
        cart.id,
        req.params.productId,
        qty,
      ]);
    }
    res.json(await cartPayload(req.user.id));
  } catch (e) {
    next(e);
  }
}

async function removeItem(req, res, next) {
  try {
    const cart = await getOrCreateCart(req.user.id);
    await query('DELETE FROM cart_items WHERE cart_id = $1 AND product_id = $2', [cart.id, req.params.productId]);
    res.json(await cartPayload(req.user.id));
  } catch (e) {
    next(e);
  }
}

module.exports = { getCart, addItem, updateItem, removeItem, cartPayload, getOrCreateCart };
