const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

module.exports = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'krishi-direct-dev-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:3000',
  databaseUrl: process.env.DATABASE_URL || '',
  geminiKey: process.env.GEMINI_API_KEY || '',
  stripeSecret: process.env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  platformFeePerKg: Number(process.env.PLATFORM_FEE_PER_KG || 2),
  logisticsFeePerKg: Number(process.env.LOGISTICS_FEE_PER_KG || 4),
  cookieSecure: String(process.env.COOKIE_SECURE || 'false') === 'true',
};
