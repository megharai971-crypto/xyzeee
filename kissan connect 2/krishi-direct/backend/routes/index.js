const express = require('express');
const auth = require('../controllers/authController');
const { requireAuth, optionalAuth, requireRoles } = require('../middleware/auth');
const products = require('../controllers/productController');
const cart = require('../controllers/cartController');
const orders = require('../controllers/orderController');
const farmer = require('../controllers/farmerController');
const misc = require('../controllers/miscController');
const paymentService = require('../services/paymentService');

const r = express.Router();

r.post('/auth/register', auth.register);
r.post('/auth/login', auth.login);
r.post('/auth/logout', auth.logout);
r.get('/auth/me', requireAuth, auth.me);

r.get('/products', products.listProducts);
r.get('/products/search', products.listProducts);
r.get('/products/:id', products.getProduct);
r.get('/categories', products.categories);
r.get('/featured', misc.featured);
r.get('/market-prices', farmer.marketPrices);

r.get('/cart', requireAuth, cart.getCart);
r.post('/cart/items', requireAuth, cart.addItem);
r.patch('/cart/items/:productId', requireAuth, cart.updateItem);
r.delete('/cart/items/:productId', requireAuth, cart.removeItem);

r.post('/orders', requireAuth, orders.createOrder);
r.get('/orders', requireAuth, orders.listOrders);
r.get('/orders/:id', requireAuth, orders.getOrder);
r.patch('/orders/:id/status', requireAuth, orders.patchStatus);

r.get('/addresses', requireAuth, misc.addresses);
r.post('/addresses', requireAuth, misc.addresses);

r.post('/payments/create-checkout-session', requireAuth, misc.createCheckout);
r.post('/payments/demo-complete', requireAuth, misc.demoComplete);
r.post('/payments/refund', requireAuth, requireRoles('admin'), misc.refund);

r.get('/farmer/dashboard', requireAuth, requireRoles('farmer', 'fpo', 'admin'), farmer.dashboard);
r.get('/farmer/products', requireAuth, requireRoles('farmer', 'fpo', 'admin'), farmer.myProducts);
r.post('/farmer/products', requireAuth, requireRoles('farmer', 'fpo'), farmer.upsertProduct);
r.delete('/farmer/products/:id', requireAuth, requireRoles('farmer', 'fpo'), farmer.deleteProduct);
r.patch('/farmer/inventory/:id', requireAuth, requireRoles('farmer', 'fpo'), farmer.updateInventory);
r.get('/farmer/earnings', requireAuth, requireRoles('farmer', 'fpo', 'admin'), farmer.earnings);
r.get('/farmer/profile', requireAuth, requireRoles('farmer', 'fpo'), farmer.profile);

r.post('/ai/demand-forecast', requireAuth, requireRoles('farmer', 'fpo', 'admin'), async (req, res, next) => {
  try {
    const data = await misc.aiService.demandForecast({
      productName: req.body.product,
      productId: req.body.productId,
      userId: req.user.id,
    });
    res.json(data);
  } catch (e) {
    next(e);
  }
});
r.post('/ai/farmer-assistant', requireAuth, requireRoles('farmer', 'fpo', 'admin'), async (req, res, next) => {
  try {
    const data = await misc.aiService.farmerAssistant({ question: req.body.question, userId: req.user.id });
    res.json(data);
  } catch (e) {
    next(e);
  }
});
r.post('/ai/shopping-assistant', optionalAuth, async (req, res, next) => {
  try {
    const data = await misc.aiService.shoppingAssistant({
      question: req.body.question,
      budget: req.body.budget,
      people: req.body.people,
    });
    res.json(data);
  } catch (e) {
    next(e);
  }
});

r.post('/logistics/optimize-route', requireAuth, (req, res) => {
  res.json(misc.optimizeRoute(req.body || {}));
});

r.get('/delivery', requireAuth, requireRoles('delivery', 'admin'), misc.deliveryList);
r.post('/delivery/:orderId/claim', requireAuth, requireRoles('delivery'), misc.claimDelivery);

r.get('/bulk', requireAuth, misc.bulkList);
r.post('/bulk', requireAuth, requireRoles('bulk_buyer', 'admin'), misc.createBulk);
r.post('/bulk/:id/quotes', requireAuth, requireRoles('farmer', 'fpo'), misc.quoteBulk);

r.get('/admin/overview', requireAuth, requireRoles('admin'), misc.adminOverview);
r.get('/admin/users', requireAuth, requireRoles('admin'), misc.adminUsers);
r.patch('/admin/users/:id/toggle', requireAuth, requireRoles('admin'), misc.toggleUser);

r.get('/notifications', requireAuth, async (req, res, next) => {
  try {
    res.json({ notifications: await misc.listForUser(req.user.id) });
  } catch (e) {
    next(e);
  }
});
r.post('/notifications/:id/read', requireAuth, async (req, res, next) => {
  try {
    await misc.markRead(req.user.id, req.params.id);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

r.get('/health', (_req, res) => res.json({ ok: true, service: 'KrishiDirect' }));

module.exports = { apiRouter: r, paymentService };
