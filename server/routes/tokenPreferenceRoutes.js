import { Router } from 'express'
import { authenticate } from '../middleware/auth.js'
import { getTokenPreferences, setTokenPreference, removeTokenPreference } from '../controllers/tokenPreferenceController.js'

const router = Router()

router.get('/', authenticate, getTokenPreferences)
router.put('/:tokenKey', authenticate, setTokenPreference)
router.delete('/:tokenKey', authenticate, removeTokenPreference)

export default router
