import { withMiddleware } from '@/backend/middleware'
import { RepairController } from '@/backend/controllers/repair.controller'

export const DELETE = withMiddleware(
  (req, ctx, { params }) => params.then((p) => RepairController.removePart(req, ctx, p.id, p.itemId)),
  { requiredRole: 'staff', module: 'repairs' }
)

export const PATCH = withMiddleware(
  (req, ctx, { params }) => params.then((p) => RepairController.updatePart(req, ctx, p.id, p.itemId)),
  { requiredRole: 'staff', module: 'repairs' }
)
