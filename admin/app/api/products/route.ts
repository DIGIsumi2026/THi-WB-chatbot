import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../lib/staff-access'

const PAGE_SIZE = 12

export async function GET(request: Request) {
  const search = new URL(request.url).searchParams
  const page = Number(search.get('page') ?? '1')
  const query = (search.get('q') ?? '').trim()
  if (!Number.isInteger(page) || page < 1 || page > 10000 || query.length > 80) {
    return NextResponse.json({ error: 'Invalid product search or page.' }, { status: 400 })
  }

  try {
    const db = await requireStaff(request)
    const [result, role] = await Promise.all([
      readSupabase('products-gallery', () => db.rpc('thi_staff_products_gallery', {
      p_search: query, p_page: page, p_page_size: PAGE_SIZE,
      })),
      readSupabase('products-role', () => db.rpc('thi_my_staff_role')),
    ])
    const items = result.data ?? []
    return NextResponse.json({
      items,
      total: Number(items[0]?.total_matching ?? 0),
      page,
      pageSize: PAGE_SIZE,
      canEdit: role.data === 'admin',
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return staffRequestResponse(error, 'Could not load products. Verify the products gallery migration.')
  }
}
