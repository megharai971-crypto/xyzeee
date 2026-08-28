const bcrypt = require('bcryptjs');
const { query } = require('../config/db');
const { signToken, setAuthCookie, clearAuthCookie } = require('../middleware/auth');
const { audit } = require('../utils/audit');

const ROLES = ['consumer', 'farmer', 'fpo', 'bulk_buyer', 'delivery', 'admin'];

async function register(req, res, next) {
  try {
    const { email, password, fullName, phone, role } = req.body || {};
    if (!email || !password || !fullName) {
      return res.status(400).json({ error: 'Name, email and password are required.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    const userRole = ROLES.includes(role) && role !== 'admin' ? role : 'consumer';
    const hash = await bcrypt.hash(password, 10);
    let rows;
    try {
      const inserted = await query(
        `INSERT INTO users (email, password_hash, full_name, phone, role)
         VALUES ($1,$2,$3,$4,$5)
         RETURNING id, email, full_name, phone, role`,
        [String(email).toLowerCase().trim(), hash, fullName.trim(), phone || null, userRole]
      );
      rows = inserted.rows;
    } catch (e) {
      if (String(e.message).includes('unique') || e.code === '23505') {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      throw e;
    }
    const user = rows[0];
    if (userRole === 'farmer') {
      await query(
        `INSERT INTO farmer_profiles (user_id, farm_name, village, district, state)
         VALUES ($1,$2,$3,$4,$5)`,
        [user.id, req.body.farmName || `${fullName}'s Farm`, req.body.village || '', req.body.district || '', req.body.state || '']
      );
    } else if (userRole === 'fpo') {
      await query(
        `INSERT INTO fpo_profiles (user_id, fpo_name, district, state) VALUES ($1,$2,$3,$4)`,
        [user.id, req.body.fpoName || `${fullName} FPO`, req.body.district || '', req.body.state || '']
      );
    } else if (userRole === 'bulk_buyer') {
      await query(
        `INSERT INTO buyer_profiles (user_id, company_name, city, state) VALUES ($1,$2,$3,$4)`,
        [user.id, req.body.companyName || fullName, req.body.city || '', req.body.state || '']
      );
    } else if (userRole === 'consumer') {
      await query(`INSERT INTO consumer_profiles (user_id, preferred_city) VALUES ($1,$2)`, [
        user.id,
        req.body.city || '',
      ]);
    } else if (userRole === 'delivery') {
      await query(
        `INSERT INTO delivery_partners (user_id, vehicle_type, vehicle_capacity_kg) VALUES ($1,$2,$3)`,
        [user.id, req.body.vehicleType || 'pickup', 500]
      );
    }
    await audit(user.id, 'register', 'user', user.id, { role: userRole });
    const token = signToken(user);
    setAuthCookie(res, token);
    res.status(201).json({ user, token });
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });
    const { rows } = await query('SELECT * FROM users WHERE email = $1', [String(email).toLowerCase().trim()]);
    const user = rows[0];
    if (!user || !user.is_active) return res.status(401).json({ error: 'Invalid email or password.' });
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid email or password.' });
    const safe = { id: user.id, email: user.email, full_name: user.full_name, phone: user.phone, role: user.role };
    const token = signToken(user);
    setAuthCookie(res, token);
    await audit(user.id, 'login', 'user', user.id);
    res.json({ user: safe, token });
  } catch (err) {
    next(err);
  }
}

function logout(_req, res) {
  clearAuthCookie(res);
  res.json({ ok: true });
}

function me(req, res) {
  res.json({ user: req.user });
}

module.exports = { register, login, logout, me };
