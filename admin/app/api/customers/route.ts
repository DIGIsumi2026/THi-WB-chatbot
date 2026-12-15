import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../lib/staff-access'

const COLOMBO_OFFSET = 5.5 * 60 * 60 * 1000
const PAGE_SIZE = 10
type Range = '7d' | '30d' | 'month'

function sriLankaDayBounds() {
  const local = new Date(Date.now() + COLOMBO_OFFSET)
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())
  return { start: midnight - COLOMBO_OFFSET, end: midnight + 86400000 - COLOMBO_OFFSET,
    day: local.getUTCDate() }
}

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams
  const range = query.get('range') ?? '7d'
  const page = Number(query.get('page') ?? '1')
  const search = (query.get('q') ?? '').trim()
  if (!['7d', '30d', 'month'].includes(range) || !Number.isInteger(page) || page < 1 || page > 5000 || search.length > 80) {
    return NextResponse.json({ error: 'Invalid customer filter.' }, { status: 400 })
  }

  try {
    const db = await requireStaff(request)
    const { start, end, day } = sriLankaDayBounds()
    const days = range === 'month' ? day : range === '30d' ? 30 : 7
    const chartStart = new Date(start - (days - 1) * 86400000).toISOString()

    const [total, today, directory, growth] = await Promise.all([
      readSupabase('customers-total', () => db.from('thi_customers').select('id', { count: 'exact', head: true })),
      readSupabase('customers-today', () => db.from('thi_customers').select('id', { count: 'exact', head: true })
        .gte('first_seen_at', new Date(start).toISOString()).lt('first_seen_at', new Date(end).toISOString())),
      readSupabase('customers-directory', () => db.rpc('thi_customer_directory', {
        p_limit: PAGE_SIZE, p_offset: (page - 1) * PAGE_SIZE, p_search: search,
      })),
      readSupabase('customers-growth', () => db.rpc('thi_customer_first_seen_daily', {
        p_start: chartStart, p_end: new Date(end).toISOString(),
      })),
    ])

    const counts = new Map((growth.data ?? []).map((row: { customer_day: string; new_customers: number | string }) =>
      [String(row.customer_day), Number(row.new_customers)]))
    const daily = Array.from({ length: days }, (_, index) => {
      const date = new Date(start + COLOMBO_OFFSET - (days - index - 1) * 86400000)
      const key = date.toISOString().slice(0, 10)
      return { date: key, count: counts.get(key) ?? 0 }
    })

    const items = directory.data ?? []
    return NextResponse.json({
      range: range as Range,
      totalCustomers: total.count ?? 0,
      todayCustomers: today.count ?? 0,
      matchingCustomers: Number(items[0]?.total_matching ?? 0),
      page, pageSize: PAGE_SIZE, daily, items,
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return staffRequestResponse(error, 'Could not load customers.')
  }
}
