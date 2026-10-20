import { listTokenIdentities, upsertTokenIdentity } from '../services/tokenIdentityService.js'

export const getTokenIdentities = (req, res, next) => {
  try {
    res.json({ identities: listTokenIdentities(req.user.id) })
  } catch (error) {
    next(error)
  }
}

export const setTokenIdentity = (req, res, next) => {
  try {
    const identity = upsertTokenIdentity(req.user.id, req.params.tokenKey, req.body || {})
    res.json({ identity })
  } catch (error) {
    next(error)
  }
}
