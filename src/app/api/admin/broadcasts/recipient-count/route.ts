import { withMiddleware } from '@/backend/middleware'
import { BroadcastController } from '@/backend/controllers/broadcast.controller'

// POST /api/admin/broadcasts/recipient-count — how many users an announcement would email
export const POST = withMiddleware(BroadcastController.recipientCount, { requiredRole: 'super_admin', skipTenant: true, skipIpCheck: true })
