const path = require('path');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const { initDb, getMode } = require('./config/db');
const { apiRouter, paymentService } = require('./routes');
const { notFound, errorHandler } = require('./middleware/error');
const { ensureSeeded } = require('./scripts/initDb');

async function main() {
  await initDb();
  await ensureSeeded();

  const app = express();
  app.set('trust proxy', 1);
  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );

  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json' }),
    async (req, res) => {
      try {
        const sig = req.headers['stripe-signature'];
        const result = await paymentService.handleStripeWebhook(req.body, sig);
        res.json(result);
      } catch (e) {
        console.error('[stripe webhook]', e.message);
        res.status(400).json({ error: e.message });
      }
    }
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use('/api', apiRouter);

  const frontend = path.join(__dirname, '../frontend');
  app.use(express.static(frontend));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(frontend, 'index.html'));
  });

  app.use(notFound);
  app.use(errorHandler);

  app.listen(env.port, () => {
    console.log(`KrishiDirect running on http://localhost:${env.port}  [db=${getMode()}]`);
    console.log('Demo / Test Payment only. Never use live Stripe keys.');
  });
}

main().catch((err) => {
  console.error('Fatal startup error', err);
  process.exit(1);
});
