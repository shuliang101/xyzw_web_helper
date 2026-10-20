import db from '../utils/db.js'

const mapPreference = row => ({
  tokenKey: row.token_key,
  pinned: Boolean(row.pinned),
  updatedAt: row.updated_at,
})

export const listTokenPreferences = userId => {
  const rows = db.prepare(
    'SELECT token_key, pinned, updated_at FROM token_preferences WHERE user_id = ? ORDER BY updated_at DESC',
  ).all(userId)
  return rows.map(mapPreference)
}

export const upsertTokenPreference = (userId, tokenKey, pinned) => {
  const normalizedKey = String(tokenKey || '').trim()
  if (!normalizedKey || normalizedKey.length > 200) {
    const error = new Error('Token标识无效')
    error.status = 400
    throw error
  }

  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO token_preferences (user_id, token_key, pinned, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, token_key)
    DO UPDATE SET pinned = excluded.pinned, updated_at = excluded.updated_at
  `).run(userId, normalizedKey, pinned ? 1 : 0, now)

  const row = db.prepare(
    'SELECT token_key, pinned, updated_at FROM token_preferences WHERE user_id = ? AND token_key = ?',
  ).get(userId, normalizedKey)
  return mapPreference(row)
}

export const deleteTokenPreference = (userId, tokenKey) => {
  db.prepare('DELETE FROM token_preferences WHERE user_id = ? AND token_key = ?')
    .run(userId, String(tokenKey || '').trim())
}
