const env = require('../config/env');
const { query } = require('../config/db');

const NOT_CONFIGURED = 'AI service is not configured. Add GEMINI_API_KEY to .env.';

function parseJsonLoose(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/```json/gi, '```').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function generateWithGemini(prompt) {
  if (!env.geminiKey) {
    return { configured: false, text: null };
  }
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const genAI = new GoogleGenerativeAI(env.geminiKey);
  const models = ['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-flash-latest'];
  let lastErr = null;
  for (const modelName of models) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.generateContent(prompt);
      const text = result.response.text();
      return { configured: true, text };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Gemini request failed');
}

async function demandForecast({ productName, productId, userId }) {
  let productFilter = '';
  const params = [];
  if (productId) {
    params.push(productId);
    productFilter = `AND p.id = $1`;
  } else if (productName) {
    params.push('%' + productName + '%');
    productFilter = `AND (p.name ILIKE $1 OR $1 IS NOT NULL)`;
  }

  const { rows: sales } = await query(
    `SELECT p.id, p.name, p.origin_city, p.origin_state, p.consumer_price_per_unit,
            i.quantity_available, COALESCE(SUM(oi.quantity),0) as sold_qty,
            COUNT(oi.id) as order_lines
     FROM products p
     LEFT JOIN inventory i ON i.product_id = p.id
     LEFT JOIN order_items oi ON oi.product_id = p.id
     WHERE p.is_active = TRUE ${productFilter}
     GROUP BY p.id, i.quantity_available
     ORDER BY sold_qty DESC
     LIMIT 20`,
    params
  );

  const { rows: recent } = await query(
    `SELECT p.name, oi.quantity, o.created_at, o.status
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     JOIN products p ON p.id = oi.product_id
     WHERE o.status NOT IN ('cancelled','pending_payment')
     ORDER BY o.created_at DESC LIMIT 40`
  );

  const { rows: prices } = await query(
    `SELECT product_name, mandi, price_per_kg, recorded_on FROM market_prices ORDER BY recorded_on DESC LIMIT 30`
  );

  const structured = { sales, recentOrders: recent, marketPrices: prices };

  if (!env.geminiKey) {
    const top = sales[0] || { name: productName || 'Tomato', quantity_available: 0, sold_qty: 0 };
    const predicted = Math.max(200, Math.round(Number(top.sold_qty || 80) * 3 + 400));
    const rec =
      Number(top.quantity_available || 0) < predicted * 0.3 ? 'Increase inventory' : 'Hold current inventory';
    const payload = {
      product: top.name,
      forecastPeriod: '14 days',
      predictedDemandKg: predicted,
      confidence: 0.62,
      recommendation: rec,
      reasoning: [
        'Gemini API is not configured; this is a statistical fallback from local orders and inventory.',
        `Observed sold quantity in seed/history: ${top.sold_qty || 0} kg.`,
        `Available inventory: ${top.quantity_available || 0} kg.`,
      ],
      disclaimer: 'AI predictions are estimates, not guaranteed facts.',
      fallback: true,
      message: NOT_CONFIGURED,
    };
    await persistForecast(payload, top.id);
    return payload;
  }

  const prompt = `You are an agricultural demand forecasting assistant for KrishiDirect, an Indian farm-to-consumer marketplace.
Use ONLY this database snapshot. Do not invent products, cities, or sales figures that are not present.
Return STRICT JSON with keys:
product (string), forecastPeriod (string, use "14 days"), predictedDemandKg (number),
confidence (0-1), recommendation (string), reasoning (array of short strings).
Focus product: ${productName || productId || 'highest volume SKU'}.
DATA: ${JSON.stringify(structured).slice(0, 12000)}`;

  const { text } = await generateWithGemini(prompt);
  const parsed = parseJsonLoose(text);
  if (!parsed || typeof parsed.predictedDemandKg === 'undefined') {
    throw Object.assign(new Error('Invalid AI response'), { status: 502, publicMessage: 'AI returned an invalid forecast.' });
  }
  const payload = {
    product: String(parsed.product || productName || 'Produce'),
    forecastPeriod: String(parsed.forecastPeriod || '14 days'),
    predictedDemandKg: Number(parsed.predictedDemandKg),
    confidence: Math.min(1, Math.max(0, Number(parsed.confidence || 0.7))),
    recommendation: String(parsed.recommendation || 'Monitor inventory'),
    reasoning: Array.isArray(parsed.reasoning) ? parsed.reasoning.map(String) : [String(parsed.reasoning || '')],
    disclaimer: 'AI predictions are estimates, not guaranteed facts.',
    fallback: false,
  };
  await persistForecast(payload, sales[0] && sales[0].id);
  return payload;
}

async function persistForecast(payload, productId) {
  await query(
    `INSERT INTO demand_forecasts (product_id, product_name, forecast_period, predicted_demand_kg, confidence, recommendation, reasoning)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      productId || null,
      payload.product,
      payload.forecastPeriod,
      payload.predictedDemandKg,
      payload.confidence,
      payload.recommendation,
      JSON.stringify(payload.reasoning),
    ]
  );
}

async function farmerAssistant({ question, userId }) {
  const { rows: products } = await query(
    `SELECT p.name, p.consumer_price_per_unit, i.quantity_available,
            COALESCE(SUM(oi.quantity),0) as sold_qty,
            COALESCE(SUM(oi.line_total),0) as revenue
     FROM products p
     LEFT JOIN inventory i ON i.product_id = p.id
     LEFT JOIN order_items oi ON oi.product_id = p.id
     WHERE p.seller_user_id = $1
     GROUP BY p.id, i.quantity_available
     ORDER BY p.name`,
    [userId]
  );
  const { rows: payouts } = await query(
    `SELECT status, COALESCE(SUM(amount),0) as total FROM farmer_payouts WHERE farmer_user_id = $1 GROUP BY status`,
    [userId]
  );
  const { rows: orders } = await query(
    `SELECT o.order_number, o.status, o.total, o.created_at
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     WHERE oi.seller_user_id = $1
     GROUP BY o.id
     ORDER BY o.created_at DESC LIMIT 15`,
    [userId]
  );

  const facts = { products, payouts, recentOrders: orders };
  if (!env.geminiKey) {
    return {
      configured: false,
      message: NOT_CONFIGURED,
      answer:
        'I can still share your live numbers. ' +
        (products.length
          ? `You currently list ${products.length} products. Top mover: ${
              [...products].sort((a, b) => Number(b.sold_qty) - Number(a.sold_qty))[0].name
            }.`
          : 'You have no products yet. Add produce from the Products page.'),
      facts,
    };
  }

  const prompt = `You are KrishiDirect Farmer Assistant. Answer ONLY using FACTS below from PostgreSQL. If data is missing, say you don't have it. Do not invent SKUs or rupee amounts.
Question: ${question}
FACTS: ${JSON.stringify(facts)}
Reply in clear English with optional Hindi greetings. Use ₹ for money. Keep under 220 words.`;
  const { text } = await generateWithGemini(prompt);
  return { configured: true, answer: text, facts };
}

async function shoppingAssistant({ question, budget, people }) {
  const { rows: products } = await query(
    `SELECT p.id, p.name, p.consumer_price_per_unit as price, p.unit, p.is_organic,
            p.origin_city, p.origin_state, i.quantity_available, p.rating_avg,
            u.full_name as seller_name
     FROM products p
     JOIN inventory i ON i.product_id = p.id
     JOIN users u ON u.id = p.seller_user_id
     WHERE p.is_active = TRUE AND i.quantity_available > 0
     ORDER BY p.rating_avg DESC, p.consumer_price_per_unit ASC
     LIMIT 40`
  );

  if (!env.geminiKey) {
    const cap = Number(budget || 500);
    const picks = [];
    let spent = 0;
    for (const p of products) {
      const price = Number(p.price);
      if (spent + price <= cap) {
        picks.push(p);
        spent += price;
      }
      if (picks.length >= 6) break;
    }
    return {
      configured: false,
      message: NOT_CONFIGURED,
      answer: `Here are in-stock items that fit about ₹${cap}: ${picks.map((p) => p.name).join(', ') || 'none found'}.`,
      products: picks,
    };
  }

  const prompt = `You are KrishiDirect shopping assistant. Recommend ONLY from AVAILABLE_PRODUCTS. Never invent a product.
User question: ${question}
Budget INR: ${budget || 'not specified'}
People: ${people || 'not specified'}
AVAILABLE_PRODUCTS: ${JSON.stringify(products)}
Return JSON: {"answer": string, "productIds": string[]} using ids from the list only.`;
  const { text } = await generateWithGemini(prompt);
  const parsed = parseJsonLoose(text);
  const ids = (parsed && parsed.productIds) || [];
  const allowed = new Set(products.map((p) => p.id));
  const chosen = products.filter((p) => ids.includes(p.id) && allowed.has(p.id));
  return {
    configured: true,
    answer: (parsed && parsed.answer) || text,
    products: chosen.length ? chosen : products.slice(0, 5),
  };
}

module.exports = { demandForecast, farmerAssistant, shoppingAssistant, NOT_CONFIGURED };
