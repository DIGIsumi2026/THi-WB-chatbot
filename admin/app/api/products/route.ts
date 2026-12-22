import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../lib/staff-access'
import { PRODUCT_IMAGE_BUCKET as BUCKET, MAX_PRODUCT_IMAGE as MAX_IMAGE,
  imageExtensions as types, validImageSignature, validProductFields } from '../../lib/product-input'

const PAGE_SIZE = 12

export async function GET(request: Request) {
  const search = new URL(request.url).searchParams
  const page = Number(search.get('page') ?? '1')
  const query = (search.get('q') ?? '').trim()
  const category = (search.get('category') ?? '').trim()
  const brand = (search.get('brand') ?? '').trim()
  if (!Number.isInteger(page) || page < 1 || page > 10000 || query.length > 80 ||
    category.length > 200 || brand.length > 200) {
    return NextResponse.json({ error: 'Invalid product search or filter.' }, { status: 400 })
  }

  try {
    const db = await requireStaff(request)
    const [result, role, categories, brands] = await Promise.all([
      readSupabase('products-gallery', () => db.rpc('thi_staff_products_gallery_filtered', {
        p_search: query, p_page: page, p_page_size: PAGE_SIZE,
        p_category: category, p_brand: brand,
      })),
      readSupabase('products-role', () => db.rpc('thi_my_staff_role')),
      readSupabase('product-categories', () => db.rpc('thi_staff_product_categories')),
      readSupabase('product-brands', () => db.rpc('thi_staff_product_brands', { p_category: category })),
    ])
    const items = result.data ?? []
    return NextResponse.json({
      items,
      total: Number(items[0]?.total_matching ?? 0),
      page,
      pageSize: PAGE_SIZE,
      canEdit: role.data === 'admin',
      categories: categories.data ?? [],
      brands: brands.data ?? [],
      filterCategory: category,
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return staffRequestResponse(error, 'Could not load products. Verify migration 024 for category and brand filters.')
  }
}

function problem(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  try {
    const db = await requireStaff(request)
    const role = await readSupabase('products-role', () => db.rpc('thi_my_staff_role'), false)
    if (role.data !== 'admin') return problem('Admin access required.', 403)
    if (Number(request.headers.get('content-length') ?? 0) > MAX_IMAGE + 50_000)
      return problem('Image must be 5 MB or smaller.', 413)
    const form = await request.formData()
    const raw = form.get('product')
    if (typeof raw !== 'string' || raw.length > 40_000) return problem('Invalid product details.')
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return problem('Invalid product details.') }
    const fields = (parsed as { fields?: unknown } | null)?.fields
    if (!validProductFields(fields, false)) return problem('Check product fields and try again.')
    // A client-supplied number never reaches the create function.
    const create = { ...fields }
    delete create.catalog_item_no
    delete create.source_page
    const categories = await readSupabase('product-categories', () => db.rpc('thi_staff_product_categories'), false)
    if (!Array.isArray(categories.data) || !categories.data.includes(create.category))
      return problem('Select a category from the list.')
    const file = form.get('image')
    if (file !== null && !(file instanceof File)) return problem('Invalid image.')
    if (file && (file.size === 0 || file.size > MAX_IMAGE || !types[file.type]))
      return problem('Choose a JPEG, PNG, or WebP image up to 5 MB.', 413)
    const id = crypto.randomUUID()
    let uploaded: string | null = null
    if (file) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!validImageSignature(bytes, file.type)) return problem('Image file does not match its type.')
      uploaded = `${id}/${crypto.randomUUID()}.${types[file.type]}`
      const { error } = await db.storage.from(BUCKET).upload(uploaded, bytes,
        { contentType: file.type, upsert: false, cacheControl: '3600' })
      if (error) return problem('Could not upload image. Check product image storage permissions.', 500)
      create.image_url = db.storage.from(BUCKET).getPublicUrl(uploaded).data.publicUrl
    }
    let created = false
    try {
      const result = await db.rpc('thi_admin_create_product', { p_id: id, p_data: create })
      if (result.error) {
        if (result.error.code === '42501') return problem('Admin access required.', 403)
        if (result.error.code === '23505') return problem('Catalog changed during save. Try again.', 409)
        if (['22023','23514','23502','22P02'].includes(result.error.code ?? ''))
          return problem('Check product fields and try again.')
        return problem('Could not create product. Verify migration 020.', 500)
      }
      created = true
      return NextResponse.json(result.data, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    } finally {
      if (!created && uploaded) {
        try { await db.storage.from(BUCKET).remove([uploaded]) } catch { /* best effort */ }
      }
    }
  } catch (error) { return staffRequestResponse(error, 'Could not create the product.') }
}
