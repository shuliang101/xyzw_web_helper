import { listTokenPreferences, upsertTokenPreference, deleteTokenPreference } from '../services/tokenPreferenceService.js'

export const getTokenPreferences = (req, res, next) => {
  try {
    res.json({ preferences: listTokenPreferences(req.user.id) })
  } catch (error) {
    next(error)
  }
}

export const setTokenPreference = (req, res, next) => {
  try {
    const { pinned } = req.body || {}
    if (typeof pinned !== 'boolean') {
      return res.status(400).json({ message: 'pinned 必须是布尔值' })
    }
    const preference = upsertTokenPreference(req.user.id, req.params.tokenKey, pinned)
    res.json({ preference })
  } catch (error) {
    next(error)
  }
}

export const removeTokenPreference = (req, res, next) => {
  try {
    deleteTokenPreference(req.user.id, req.params.tokenKey)
    res.status(204).end()
  } catch (error) {
    next(error)
  }
}
