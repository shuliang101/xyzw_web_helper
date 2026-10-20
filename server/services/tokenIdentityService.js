import db from '../utils/db.js'

const mapIdentity = row => ({
  tokenKey: row.token_key,
  roleId: row.role_id || '',
  name: row.name || '',
  avatar: row.avatar || '',
  server: row.server || '',
  updatedAt: row.updated_at,
})

const normalizeKey = tokenKey => {
  const value = String(tokenKey || '').trim()
  if (!value || value.length > 200) {
    const error = new Error('Token标识无效')
    error.status = 400
    throw error
  }
  return value
}

export const listTokenIdentities = userId => db.prepare(
  'SELECT token_key, role_id, name, avatar, server, updated_at FROM token_identities WHERE user_id = ? ORDER BY updated_at DESC',
).all(userId).map(mapIdentity)

export const upsertTokenIdentity = (userId, tokenKey, values = {}) => {
  const normalizedKey = normalizeKey(tokenKey)
  const clean = value => {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    return typeof value === 'string' ? value.trim().slice(0, 500) : ''
  }
  const roleId = clean(values.roleId)
  const name = clean(values.name)
  const avatar = clean(values.avatar)
  const server = clean(values.server)
  if (!name && !avatar && !server && !roleId) {
    const error = new Error('角色信息不能为空')
    error.status = 400
    throw error
  }

  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO token_identities (user_id, token_key, role_id, name, avatar, server, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, token_key)
    DO UPDATE SET
      role_id = CASE WHEN excluded.role_id != '' THEN excluded.role_id ELSE token_identities.role_id END,
      name = CASE WHEN excluded.name != '' THEN excluded.name ELSE token_identities.name END,
      avatar = CASE WHEN excluded.avatar != '' THEN excluded.avatar ELSE token_identities.avatar END,
      server = CASE WHEN excluded.server != '' THEN excluded.server ELSE token_identities.server END,
      updated_at = excluded.updated_at
  `).run(userId, normalizedKey, roleId, name, avatar, server, now)

  return mapIdentity(db.prepare(
    'SELECT token_key, role_id, name, avatar, server, updated_at FROM token_identities WHERE user_id = ? AND token_key = ?',
  ).get(userId, normalizedKey))
}
