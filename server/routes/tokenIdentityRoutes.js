import { Router } from 'express'
import { authenticate } from '../middleware/auth.js'
import { getTokenIdentities, setTokenIdentity } from '../controllers/tokenIdentityController.js'

const router = Router()
router.get('/', authenticate, getTokenIdentities)
router.put('/:tokenKey', authenticate, setTokenIdentity)
export default router
