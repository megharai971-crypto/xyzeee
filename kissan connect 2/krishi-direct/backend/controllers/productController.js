const { query } = require('../config/db');
const env = require('../config/env');

function freshnessLabel(harvestDate, freshnessDays) {
  if (!harvestDate) return 'Packed fresh';
  const h = new Date(harvestDate);
  const age = Math.floor((Date.now() - h.getTime()) / 86400000);
  const life = Number(freshnessDays || 5);
  if (age <= 1) return 'Harvested yesterday / today';
  if (age <= 3) return 'Very fresh';
  if (age <= life) return 'Fresh';
  return 'Use soon';
}

function mapProduct(row) {
  return {
    ...row,
    farmer_price_per_unit: Number(row.farmer_price_per_unit),
    logistics_fee_per_unit: Number(row.logistics_fee_per_unit),
    platform_fee_per_unit: Number(row.platform_fee_per_unit),
    consumer_price_per_unit: Number(row.consumer_price_per_unit),
    quantity_available: Number(row.quantity_available || 0),
    rating_avg: Number(row.rating_avg || 0),
    freshness: freshnessLabel(row.harvest_date, row.freshness_days),
    price_breakdown: {
      farmerReceives: Number(row.farmer_price_per_unit),
      logistics: Number(row.logistics_fee_per_unit),
      platform: Number(row.platform_fee_per_unit),
      consumerPays: Number(row.consumer_price_per_unit),
    },
  };
}

const LIST_SQL = `
  SELECT p.*, c.name as category_name, c.slug as category_slug,
         i.quantity_available, u.full_name as seller_name, u.role as seller_role,
         COALESCE(fp.farm_name, fpo.fpo_name) as organisation,
         COALESCE(fp.district, fpo.district, p.origin_city) as location_district
  FROM products p
  JOIN categories c ON c.id = p.category_id
  JOIN users u ON u.id = p.seller_user_id
  LEFT JOIN inventory i ON i.product_id = p.id
  LEFT JOIN farmer_profiles fp ON fp.user_id = u.id
  LEFT JOIN fpo_profiles fpo ON fpo.user_id = u.id
`;

async function imagesFor(ids) {
  if (!ids.length) return {};
  const { rows } = await query('SELECT product_id, image_url, sort_order FROM product_images ORDER BY sort_order');
  const byP = {};
  rows.forEach((im) => {
    if (!ids.includes(im.product_id)) return;
    byP[im.product_id] = byP[im.product_id] || [];
    byP[im.product_id].push(im.image_url);
  });
  return byP;
}

async function listProducts(req, res, next) {
  try {
    const { q, category, minPrice, maxPrice, organic, location, sort, available, rating } = req.query;
    const where = ['p.is_active = TRUE'];
    const params = [];
    function add(clause, value) {
      params.push(value);
      where.push(clause.replace(/\$n/g, `$${params.length}`));
    }
    if (q) {
      params.push(`%${q}%`);
      const n = `$${params.length}`;
      where.push(`(p.name ILIKE ${n} OR p.description ILIKE ${n} OR u.full_name ILIKE ${n})`);
    }
    if (category) {
      params.push(category);
      const n = `$${params.length}`;
      params.push(`%${category}%`);
      const n2 = `$${params.length}`;
      where.push(`(c.slug = ${n} OR c.name ILIKE ${n2})`);
    }
    if (minPrice) add(`p.consumer_price_per_unit >= $n`, Number(minPrice));
    if (maxPrice) add(`p.consumer_price_per_unit <= $n`, Number(maxPrice));
    if (organic === 'true' || organic === '1') where.push('p.is_organic = TRUE');
    if (location) add(`(p.origin_city ILIKE $n OR p.origin_state ILIKE $n)`, `%${location}%`);
    if (available === 'true') where.push('COALESCE(i.quantity_available,0) > 0');
    if (rating) add(`p.rating_avg >= $n`, Number(rating));

    let order = 'p.created_at DESC';
    if (sort === 'price_asc') order = 'p.consumer_price_per_unit ASC';
    if (sort === 'price_desc') order = 'p.consumer_price_per_unit DESC';
    if (sort === 'rating') order = 'p.rating_avg DESC';
    if (sort === 'fresh') order = 'p.harvest_date DESC';

    const { rows } = await query(`${LIST_SQL} WHERE ${where.join(' AND ')} ORDER BY ${order}`, params);
    const byP = await imagesFor(rows.map((r) => r.id));
    res.json({ products: rows.map((r) => ({ ...mapProduct(r), images: byP[r.id] || [] })) });
  } catch (err) {
    next(err);
  }
}

async function getProduct(req, res, next) {
  try {
    const { rows } = await query(`${LIST_SQL} WHERE p.id = $1`, [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Product not found.' });
    const imgs = await query(
      'SELECT image_url FROM product_images WHERE product_id = $1 ORDER BY sort_order',
      [req.params.id]
    );
    const reviews = await query(
      `SELECT r.*, u.full_name FROM reviews r JOIN users u ON u.id = r.user_id
       WHERE r.product_id = $1 ORDER BY r.created_at DESC`,
      [req.params.id]
    );
    const history = await query(
      `SELECT recorded_on, price_per_kg, mandi FROM market_prices
       WHERE product_name ILIKE $1 ORDER BY recorded_on ASC`,
      [rows[0].name]
    );
    res.json({
      product: {
        ...mapProduct(rows[0]),
        images: imgs.rows.map((i) => i.image_url),
        reviews: reviews.rows,
        price_history: history.rows,
        delivery_estimate: 'Usually 24–48 hours after farmer confirmation for intra-state deliveries.',
        fees: { logisticsPerKg: env.logisticsFeePerKg, platformPerKg: env.platformFeePerKg },
      },
    });
  } catch (err) {
    next(err);
  }
}

async function categories(_req, res, next) {
  try {
    const { rows } = await query('SELECT * FROM categories ORDER BY name');
    res.json({ categories: rows });
  } catch (e) {
    next(e);
  }
}

module.exports = { listProducts, getProduct, categories, mapProduct, LIST_SQL };
