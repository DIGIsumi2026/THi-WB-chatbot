import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../../lib/staff-access'
import { PRODUCT_IMAGE_BUCKET as BUCKET, MAX_PRODUCT_IMAGE as MAX_IMAGE,
  imageExtensions as types, validImageSignature as signature, validProductFields } from '../../../lib/product-input'

type Context = { params: Promise<{ id: string }> }

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}
function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

export async function GET(request: Request, context: Context) {
  const { id } = await context.params
  if (!isUuid(id)) return bad('Invalid product ID.')
  try {
    const db = await requireStaff(request)
    const role = await readSupabase('products-role', () => db.rpc('thi_my_staff_role'))
    if (role.data !== 'admin') return bad('Admin access required.', 403)
    const result = await readSupabase('product-details', () => db.rpc('thi_admin_product_details', { p_id: id }))
    if (!result.data) return bad('Product not found.', 404)
    return NextResponse.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) { return staffRequestResponse(error, 'Could not load product details.') }
}

export async function PATCH(request: Request, context: Context) {
  const { id } = await context.params
  if (!isUuid(id)) return bad('Invalid product ID.')
  try {
    const db = await requireStaff(request)
    const role = await readSupabase('products-role', () => db.rpc('thi_my_staff_role'), false)
    if (role.data !== 'admin') return bad('Admin access required.', 403)
    const length = Number(request.headers.get('content-length') ?? 0)
    if (length > MAX_IMAGE + 50_000) return bad('Image must be 5 MB or smaller.', 413)
    const form = await request.formData()
    const raw = form.get('product')
    if (typeof raw !== 'string' || raw.length > 40_000) return bad('Invalid product details.')
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return bad('Invalid product details.') }
    if (!parsed || typeof parsed !== 'object') return bad('Invalid product details.')
    const { fields, expectedUpdatedAt } = parsed as { fields?: unknown; expectedUpdatedAt?: unknown }
    if (!validProductFields(fields, true) || typeof expectedUpdatedAt !== 'string' ||
      !Number.isFinite(Date.parse(expectedUpdatedAt))) return bad('Check product fields and try again.')
    const file = form.get('image')
    if (file !== null && !(file instanceof File)) return bad('Invalid image.')
    if (file && (file.size === 0 || file.size > MAX_IMAGE || !types[file.type])) {
      return bad('Choose a JPEG, PNG, or WebP image up to 5 MB.', 413)
    }
    const before = await readSupabase('product-details', () => db.rpc('thi_admin_product_details', { p_id: id }), false)
    if (!before.data) return bad('Product not found.', 404)

    let uploaded: string | null = null
    const update = { ...fields }
    if (file) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!signature(bytes, file.type)) return bad('Image file does not match its type.')
      uploaded = `${id}/${crypto.randomUUID()}.${types[file.type]}`
      const { error } = await db.storage.from(BUCKET).upload(uploaded, bytes,
        { contentType: file.type, upsert: false, cacheControl: '3600' })
      if (error) return bad('Could not upload image. Check product image storage permissions.', 500)
      update.image_url = db.storage.from(BUCKET).getPublicUrl(uploaded).data.publicUrl
    }

    let result
    try {
      result = await db.rpc('thi_admin_update_product', {
        p_id: id, p_expected_updated_at: expectedUpdatedAt, p_data: update,
      })
    } catch (error) {
      if (uploaded) { try { await db.storage.from(BUCKET).remove([uploaded]) } catch { /* best effort */ } }
      throw error
    }
    if (result.error) {
      if (uploaded) { try { await db.storage.from(BUCKET).remove([uploaded]) } catch { /* best effort */ } }
      if (result.error.code === 'P0001') return bad('This product changed since you opened it. Close and reopen Edit.', 409)
      if (result.error.code === '23505') return bad('A unique product field is already in use.', 409)
      if (result.error.code === '42501') return bad('Admin access required.', 403)
      if (['22023','23514','23502','22P02'].includes(result.error.code ?? '')) return bad('Check product fields and try again.')
      return bad('Could not save product changes.', 500)
    }
    const oldUrl = before.data.image_url as string | null
    const ownPrefix = db.storage.from(BUCKET).getPublicUrl(`${id}/`).data.publicUrl
    if (oldUrl && oldUrl !== update.image_url && oldUrl.startsWith(ownPrefix)) {
      const oldKey = `${id}/${oldUrl.slice(ownPrefix.length).split('?')[0]}`
      // A cleanup failure does not undo the already committed catalog edit.
      if (/^[0-9a-f-]{36}\/(?:[0-9a-f-]{36})\.(jpg|png|webp)$/i.test(oldKey)) {
        try { await db.storage.from(BUCKET).remove([oldKey]) } catch { /* best effort */ }
      }
    }
    return NextResponse.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) { return staffRequestResponse(error, 'Could not update the product.') }
}
