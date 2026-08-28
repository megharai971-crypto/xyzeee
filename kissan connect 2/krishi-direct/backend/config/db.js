const fs = require('fs');
const path = require('path');
const env = require('./env');

let impl = null;
let mode = 'pglite';

function looksLikePostgresUrl(url) {
  return typeof url === 'string' && /^postgres(ql)?:\/\//i.test(url.trim());
}

async function tryPg() {
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: env.databaseUrl, connectionTimeoutMillis: 2500 });
  await pool.query('SELECT 1');
  return {
    mode: 'postgres',
    query: (text, params = []) => pool.query(text, params),
    async exec(sql) {
      await pool.query(sql);
    },
  };
}

async function usePglite() {
  const { PGlite } = require('@electric-sql/pglite');
  const dataDir = path.join(__dirname, '../../data/pglite');
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new PGlite(dataDir);
  await db.waitReady;
  return {
    mode: 'pglite',
    async query(text, params = []) {
      const res = await db.query(text, params);
      return { rows: res.rows || [], rowCount: (res.rows || []).length, fields: res.fields };
    },
    async exec(sql) {
      await db.exec(sql);
    },
  };
}

async function initDb() {
  if (impl) return impl;
  if (looksLikePostgresUrl(env.databaseUrl)) {
    try {
      impl = await tryPg();
      mode = 'postgres';
      console.log('[db] Connected to PostgreSQL');
      return impl;
    } catch (err) {
      console.warn('[db] PostgreSQL unavailable, using embedded PGlite:', err.message);
    }
  } else {
    console.log('[db] DATABASE_URL not set. Using embedded PGlite (PostgreSQL-compatible).');
  }
  impl = await usePglite();
  mode = 'pglite';
  return impl;
}

async function query(text, params) {
  const db = await initDb();
  return db.query(text, params);
}

async function exec(sql) {
  const db = await initDb();
  return db.exec(sql);
}

function getMode() {
  return mode;
}

module.exports = { initDb, query, exec, getMode };
