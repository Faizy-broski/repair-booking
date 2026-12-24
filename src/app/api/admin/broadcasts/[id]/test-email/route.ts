import { withMiddleware } from '@/backend/middleware'
import { BroadcastController } from '@/backend/controllers/broadcast.controller'

// POST /api/admin/broadcasts/:id/test-email — send the announcement email to the signed-in super admin
export const POST = withMiddleware(
  (req, ctx, { params }) => params.then((p) => BroadcastController.testEmail(req, ctx, p.id)),
  { requiredRole: 'super_admin', skipTenant: true, skipIpCheck: true }
)
