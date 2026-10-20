// 游戏身份资料与 Token 密钥分开保存，BIN ID 在不同设备上保持一致。
export const getTokenIdentityKey = token => {
  if (!token) return ''
  if (token.binId !== undefined && token.binId !== null && String(token.binId).trim()) {
    return `bin:${String(token.binId)}`
  }
  return token.id ? `local:${String(token.id)}` : ''
}

export const extractTokenIdentity = body => {
  if (!body || typeof body !== 'object') return {}
  // 不同版本的回包可能把真实角色资料放在 role、roleInfo 或 data 下，
  // 统一从所有已知层级提取，避免只取到旧的 BIN 文件名。
  const sources = [
    body.roleInfo?.role,
    body.role,
    body.roleInfo,
    body.data?.roleInfo?.role,
    body.data?.role,
    body.data?.roleInfo,
    body.data,
    body,
  ].filter(value => value && typeof value === 'object')
  const pickValue = (keys, allowNumber = false) => {
    for (const source of sources) {
      for (const key of keys) {
        const value = source[key]
        if (typeof value === 'string' && value.trim()) return value.trim()
        if (allowNumber && typeof value === 'number' && Number.isFinite(value)) return value
      }
    }
    return undefined
  }
  const name = pickValue(['name', 'roleName', 'nickname', 'nickName'])
  const avatar = pickValue(['headImg', 'avatar', 'avatarUrl'])
  const serverValue = pickValue(['serverName', 'server'], true)
  let roleId
  for (const source of sources) {
    const value = source.roleId ?? source.role_id ?? source.id
    if ((typeof value === 'string' || typeof value === 'number') && String(value).trim()) {
      roleId = String(value).trim()
      break
    }
  }
  return {
    ...(name ? { name } : {}),
    ...(avatar ? { avatar } : {}),
    ...(serverValue !== undefined ? { server: String(serverValue).trim() } : {}),
    ...(roleId ? { roleId } : {}),
  }
}
