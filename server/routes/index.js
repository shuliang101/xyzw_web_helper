import { Router } from 'express'
import authRoutes from './authRoutes.js'
import binRoutes from './binRoutes.js'
import storageRoutes from './storageRoutes.js'
import tokenPreferenceRoutes from './tokenPreferenceRoutes.js'
import tokenIdentityRoutes from './tokenIdentityRoutes.js'
import adminRoutes from './adminRoutes.js'
import activityRoutes from './activityRoutes.js'
import warrankRoutes from './warrankRoutes.js'
import scheduledTaskRoutes from './scheduledTaskRoutes.js'
import clubCarRoutes from './clubCarRoutes.js'
import clubCampRoutes from './clubCampRoutes.js'

const router = Router()

router.use('/auth', authRoutes)
router.use('/bins', binRoutes)
router.use('/storage', storageRoutes)
router.use('/token-preferences', tokenPreferenceRoutes)
router.use('/token-identities', tokenIdentityRoutes)
router.use('/admin', adminRoutes)
router.use('/activity', activityRoutes)
router.use('/warrank', warrankRoutes)
router.use('/scheduled-tasks', scheduledTaskRoutes)
router.use('/club-car', clubCarRoutes)
router.use('/club-camp', clubCampRoutes)

export default router
