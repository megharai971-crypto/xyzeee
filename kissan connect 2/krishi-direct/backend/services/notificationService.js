const { query } = require('../config/db');

async function notify(userId, title, body, link) {
  const { rows } = await query(
    `INSERT INTO notifications (user_id, title, body, link)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [userId, title, body, link || null]
  );
  return rows[0];
}

async function listForUser(userId, limit = 30) {
  const { rows } = await query(
    `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [userId, limit]
  );
  return rows;
}

async function markRead(userId, id) {
  await query('UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2', [id, userId]);
}

module.exports = { notify, listForUser, markRead };
