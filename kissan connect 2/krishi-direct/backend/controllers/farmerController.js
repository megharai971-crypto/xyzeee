const { query } = require('../config/db');
const env = require('../config/env');
const { LIST_SQL } = require('./productController');

async function dashboard(req, res, next) {
  try {
    const uid = req.user.id;
    const sales = await query(
      `SELECT COALESCE(SUM(oi.line_total),0) as total_sales, COUNT(DISTINCT oi.order_id) as orders
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE oi.seller_user_id = $1 AND o.status NOT IN ('cancelled','pending_payment')`,
      [uid]
    );
    const pending = await query(
      `SELECT COUNT(DISTINCT o.id) as c FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       WHERE oi.seller_user_id = $1 AND o.status IN ('paid','farmer_confirmed')`,
      [uid]
    );
    const inv = await query(
      `SELECT COALESCE(SUM(i.quantity_available),0) as qty FROM inventory i
       JOIN products p ON p.id = i.product_id WHERE p.seller_user_id = $1`,
      [uid]
    );
    const earn = await query(
      `SELECT COALESCE(SUM(amount),0) as monthly FROM farmer_payouts
       WHERE farmer_user_id = $1 AND created_at >= date_trunc('month', NOW())`,
      [uid]
    );
    const chart = await query(
      `SELECT CAST(o.created_at AS DATE) as day, SUM(oi.line_total) as revenue, SUM(oi.quantity) as qty
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE oi.seller_user_id = $1 AND o.status NOT IN ('cancelled','pending_payment')
       GROUP BY CAST(o.created_at AS DATE) ORDER BY day`,
      [uid]
    );
    const demand = await query(
      `SELECT p.name, COALESCE(SUM(oi.quantity),0) as qty
       FROM products p LEFT JOIN order_items oi ON oi.product_id = p.id
       WHERE p.seller_user_id = $1 GROUP BY p.id ORDER BY qty DESC`,
      [uid]
    );
    const stock = await query(
      `SELECT p.name, i.quantity_available FROM products p
       JOIN inventory i ON i.product_id = p.id WHERE p.seller_user_id = $1`,
      [uid]
    );
    res.json({
      cards: {
        totalSales: Number(sales.rows[0].total_sales),
        pendingOrders: Number(pending.rows[0].c),
        inventoryKg: Number(inv.rows[0].qty),
        monthlyEarnings: Number(earn.rows[0].monthly),
      },
      charts: { sales: chart.rows, demand: demand.rows, inventory: stock.rows },
    });
  } catch (e) {
    next(e);
  }
}

async function myProducts(req, res, next) {
  try {
    const { rows } = await query(`${LIST_SQL} WHERE p.seller_user_id = $1 ORDER BY p.updated_at DESC`, [req.user.id]);
    res.json({ products: rows });
  } catch (e) {
    next(e);
  }
}

async function upsertProduct(req, res, next) {
  try {
    const b = req.body || {};
    if (!b.name || !b.categoryId || b.farmerPrice == null) {
      return res.status(400).json({ error: 'Name, category and farmer price are required.' });
    }
    const logistics = Number(b.logisticsFee ?? env.logisticsFeePerKg);
    const platform = Number(b.platformFee ?? env.platformFeePerKg);
    const farmer = Number(b.farmerPrice);
    const consumer = farmer + logistics + platform;
    let productId = b.id;
    if (productId) {
      const own = await query('SELECT id FROM products WHERE id = $1 AND seller_user_id = $2', [productId, req.user.id]);
      if (!own.rows[0]) return res.status(404).json({ error: 'Product not found.' });
      await query(
        `UPDATE products SET name=$3, description=$4, category_id=$5, unit=$6,
          farmer_price_per_unit=$7, logistics_fee_per_unit=$8, platform_fee_per_unit=$9,
          consumer_price_per_unit=$10, harvest_date=$11, freshness_days=$12, is_organic=$13,
          origin_city=$14, origin_state=$15, latitude=$16, longitude=$17, updated_at=NOW()
         WHERE id=$1 AND seller_user_id=$2`,
        [
          productId, req.user.id, b.name, b.description || '', b.categoryId, b.unit || 'kg',
          farmer, logistics, platform, consumer, b.harvestDate || null, b.freshnessDays || 5,
          !!b.isOrganic, b.originCity || '', b.originState || '', b.latitude || null, b.longitude || null,
        ]
      );
    } else {
      const ins = await query(
        `INSERT INTO products (seller_user_id, category_id, name, description, unit,
          farmer_price_per_unit, logistics_fee_per_unit, platform_fee_per_unit, consumer_price_per_unit,
          harvest_date, freshness_days, is_organic, origin_city, origin_state, latitude, longitude)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
        [
          req.user.id, b.categoryId, b.name, b.description || '', b.unit || 'kg',
          farmer, logistics, platform, consumer, b.harvestDate || null, b.freshnessDays || 5,
          !!b.isOrganic, b.originCity || '', b.originState || '', b.latitude || null, b.longitude || null,
        ]
      );
      productId = ins.rows[0].id;
      await query(
        `INSERT INTO inventory (product_id, quantity_available, reorder_level) VALUES ($1,$2,$3)`,
        [productId, Number(b.quantity || 0), Number(b.reorderLevel || 20)]
      );
    }
    if (b.imageUrl) {
      await query('DELETE FROM product_images WHERE product_id = $1', [productId]);
      await query('INSERT INTO product_images (product_id, image_url, sort_order) VALUES ($1,$2,0)', [
        productId,
        b.imageUrl,
      ]);
    }
    if (b.quantity != null && b.id) {
      await query(
        `INSERT INTO inventory (product_id, quantity_available) VALUES ($1,$2)
         ON CONFLICT (product_id) DO UPDATE SET quantity_available = $2, updated_at = NOW()`,
        [productId, Number(b.quantity)]
      );
    }
    res.json({ id: productId, consumerPrice: consumer });
  } catch (e) {
    next(e);
  }
}

async function deleteProduct(req, res, next) {
  try {
    await query('UPDATE products SET is_active = FALSE, updated_at = NOW() WHERE id = $1 AND seller_user_id = $2', [
      req.params.id,
      req.user.id,
    ]);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
}

async function updateInventory(req, res, next) {
  try {
    const own = await query('SELECT id FROM products WHERE id = $1 AND seller_user_id = $2', [
      req.params.id,
      req.user.id,
    ]);
    if (!own.rows[0]) return res.status(404).json({ error: 'Not found' });
    await query(
      `INSERT INTO inventory (product_id, quantity_available) VALUES ($1,$2)
       ON CONFLICT (product_id) DO UPDATE SET quantity_available = $2, updated_at = NOW()`,
      [req.params.id, Number(req.body.quantity)]
    );
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
}

async function earnings(req, res, next) {
  try {
    const { rows } = await query(
      `SELECT * FROM farmer_payouts WHERE farmer_user_id = $1 ORDER BY created_at DESC`,
      [req.user.id]
    );
    const totals = await query(
      `SELECT status, COALESCE(SUM(amount),0) as total FROM farmer_payouts WHERE farmer_user_id = $1 GROUP BY status`,
      [req.user.id]
    );
    res.json({ payouts: rows, totals: totals.rows });
  } catch (e) {
    next(e);
  }
}

async function marketPrices(_req, res, next) {
  try {
    const { rows } = await query('SELECT * FROM market_prices ORDER BY recorded_on DESC, product_name');
    res.json({ prices: rows });
  } catch (e) {
    next(e);
  }
}

async function profile(req, res, next) {
  try {
    if (req.user.role === 'fpo') {
      const { rows } = await query('SELECT * FROM fpo_profiles WHERE user_id = $1', [req.user.id]);
      return res.json({ profile: rows[0] || null });
    }
    const { rows } = await query('SELECT * FROM farmer_profiles WHERE user_id = $1', [req.user.id]);
    res.json({ profile: rows[0] || null });
  } catch (e) {
    next(e);
  }
}

module.exports = {
  dashboard, myProducts, upsertProduct, deleteProduct, updateInventory, earnings, marketPrices, profile,
};
