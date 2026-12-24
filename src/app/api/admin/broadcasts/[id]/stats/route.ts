import { withMiddleware } from '@/backend/middleware'
import { BroadcastController } from '@/backend/controllers/broadcast.controller'

// GET /api/admin/broadcasts/:id/stats — seen / clicked / email counts
export const GET = withMiddleware(
  (req, ctx, { params }) => params.then((p) => BroadcastController.stats(req, ctx, p.id)),
  { requiredRole: 'super_admin', skipTenant: true, skipIpCheck: true }
)
