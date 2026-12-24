/**
 * POST /api/admin/upload/image — super-admin image upload (announcement guide images).
 * Super admins have no business, so the tenant /api/upload/image route can't be used.
 * Stored in the public product-images bucket under platform/announcements/.
 */
import { NextRequest, NextResponse } from 'next/server'
import { withMiddleware } from '@/backend/middleware'
import { createAdminClient } from '@/backend/config/supabase'

const BUCKET = 'product-images'
const MAX_SIZE_BYTES = 10 * 1024 * 1024
const ALLOWED: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }

async function handler(request: NextRequest) {
  try {
    const form = await request.formData()
    const file = form.get('file') as File | null
    if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    const ext = ALLOWED[file.type]
    if (!ext) return NextResponse.json({ error: 'Invalid file type. Allowed: JPG, PNG, WebP, GIF.' }, { status: 400 })
    if (file.size > MAX_SIZE_BYTES) return NextResponse.json({ error: 'File too large. Maximum size is 10 MB.' }, { status: 400 })

    const admin = createAdminClient()
    const path = `platform/announcements/${crypto.randomUUID()}.${ext}`
    const { error } = await admin.storage.from(BUCKET).upload(path, new Uint8Array(await file.arrayBuffer()), { contentType: file.type, upsert: false })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    const { data: { publicUrl } } = admin.storage.from(BUCKET).getPublicUrl(path)
    return NextResponse.json({ url: publicUrl })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Upload failed' }, { status: 500 })
  }
}

export const POST = withMiddleware(handler, { requiredRole: 'super_admin', skipTenant: true, skipIpCheck: true })
