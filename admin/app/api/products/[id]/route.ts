import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../../lib/staff-access'

const BUCKET = 'thi-product-images'
const MAX_IMAGE = 5 * 1024 * 1024
const types: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
type Context = { params: Promise<{ id: string }> }

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}
function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}
function optionalText(value: unknown, max = 200) {
  return value === null || typeof value === 'string' && value.length <= max
}
function validFields(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const p = value as Record<string, unknown>
  return typeof p.catalog_item_no === 'number' && Number.isInteger(p.catalog_item_no) && p.catalog_item_no > 0 &&
    ['brand','category','name'].every(key => typeof p[key] === 'string' &&
      (p[key] as string).trim().length > 0 && (p[key] as string).length <= 200) &&
    optionalText(p.model) && optionalText(p.product_code) &&
    typeof p.specifications === 'string' && p.specifications.length <= 10000 &&
    Array.isArray(p.tags) && p.tags.length <= 30 &&
    p.tags.every((tag: unknown) => typeof tag === 'string' && tag.length <= 60) &&
    typeof p.search_text === 'string' && p.search_text.length <= 20000 &&
    (p.source_page === null || typeof p.source_page === 'number' && Number.isInteger(p.source_page) && p.source_page >= 0) &&
    (p.price_lkr === null || typeof p.price_lkr === 'number' && Number.isFinite(p.price_lkr) &&
      p.price_lkr >= 0 && p.price_lkr <= 9999999999.99) &&
    (p.price_verified_at === null || typeof p.price_verified_at === 'string' &&
      Number.isFinite(Date.parse(p.price_verified_at))) &&
    (p.image_url === null || typeof p.image_url === 'string' && p.image_url.length <= 2048 &&
      /^https:\/\//i.test(p.image_url)) &&
    ['unverified','in_stock','limited','out_of_stock'].includes(String(p.availability_status)) &&
    (p.stock_quantity === null || typeof p.stock_quantity === 'number' && Number.isInteger(p.stock_quantity) && p.stock_quantity >= 0) &&
    typeof p.is_active === 'boolean'
}
function signature(bytes: Uint8Array, type: string) {
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (type === 'image/png') return [137,80,78,71,13,10,26,10].every((b,i) => bytes[i] === b)
  return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8,12)) === 'WEBP'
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
    if (!validFields(fields) || typeof expectedUpdatedAt !== 'string' ||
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
      if (result.error.code === '23505') return bad('That catalog number is already in use.', 409)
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
