import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../lib/staff-access'

const COLOMBO_OFFSET = 5.5 * 60 * 60 * 1000
const PAGE_SIZE = 10
type Range = '7d' | '30d' | 'month'
type Aggregate = {
  answered: number
  met: number
  medianSeconds: number | null
  buckets: { under5: number; fiveTo15: number; over15: number }
  days: Array<{ date: string; answered: number; met: number }>
}

function colomboBounds() {
  const local = new Date(Date.now() + COLOMBO_OFFSET)
  const midnightUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())
  return { start: midnightUtc - COLOMBO_OFFSET, end: midnightUtc + 86400000 - COLOMBO_OFFSET,
    day: local.getUTCDate() }
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const range = params.get('range') ?? '7d'
  if (range !== '7d' && range !== '30d' && range !== 'month') {
    return NextResponse.json({ error: 'Unknown SLA range.' }, { status: 400 })
  }
  const requestedPage = params.get('page') ?? '1'
  const page = Number(requestedPage)
  if (!/^\d+$/.test(requestedPage) || page < 1 || !Number.isSafeInteger(page * PAGE_SIZE)) {
    return NextResponse.json({ error: 'Invalid waiting queue page.' }, { status: 400 })
  }
  const offset = (page - 1) * PAGE_SIZE

  try {
    const db = await requireStaff(request)
    const { start, end, day } = colomboBounds()
    const days = range === 'month' ? day : range === '30d' ? 30 : 7
    const chartStart = start - (days - 1) * 86400000
    const urgentCutoff = new Date(Date.now() - 15 * 60_000).toISOString()

    const [completed, queue, urgent] = await Promise.all([
      readSupabase('sla-completed', () => db.rpc('thi_sla_completed_cycles', {
        p_start: new Date(chartStart).toISOString(), p_end: new Date(end).toISOString(),
      })),
      readSupabase('sla-queue', async () => {
        const result = await db.from('thi_pending_sales_inquiries')
          .select('id,customer_id,status,requested_at,display_name,phone,pending_message', { count: 'exact' })
          .order('requested_at', { ascending: true }).order('id', { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1)
        if (result.status !== 416) return result

        // A shrinking queue can put the offset beyond the end of the live rows.
        const { count, status, error } = await db.from('thi_pending_sales_inquiries')
          .select('id', { count: 'exact', head: true })
        return { data: [], count, status, error }
      }),
      readSupabase('sla-urgent', () => db.from('thi_pending_sales_inquiries')
        .select('id', { count: 'exact', head: true })
        .lt('requested_at', urgentCutoff)),
    ])

    const aggregate = completed.data as Aggregate | null
    const byDay = new Map((aggregate?.days ?? []).map(row => [row.date, row]))
    const daily = Array.from({ length: days }, (_, index) => {
      const date = new Date(chartStart + COLOMBO_OFFSET + index * 86400000).toISOString().slice(0, 10)
      const values = byDay.get(date)
      const answered = values?.answered ?? 0
      const met = values?.met ?? 0
      return { date, answered, met, percent: answered > 0 ? Math.round(1000 * met / answered) / 10 : null }
    })

    const totalWaiting = queue.count ?? 0
    // A concurrent queue update can make the separate urgent count newer than the total.
    const urgentNow = Math.min(urgent.count ?? 0, totalWaiting)

    return NextResponse.json({
      range: range as Range,
      answered: aggregate?.answered ?? 0,
      met: aggregate?.met ?? 0,
      medianSeconds: aggregate?.medianSeconds ?? null,
      buckets: aggregate?.buckets ?? { under5: 0, fiveTo15: 0, over15: 0 },
      totalWaiting,
      waitingNow: totalWaiting - urgentNow,
      urgentNow,
      page,
      pageSize: PAGE_SIZE,
      daily,
      waitingItems: (queue.data ?? []).map(row => ({
        inquiryId: row.id,
        customerId: row.customer_id,
        name: row.display_name?.trim() || 'Customer',
        phone: row.phone?.trim() || null,
        pendingMessage: row.pending_message?.trim() || null,
        requestedAt: row.requested_at,
        status: row.status,
      })),
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return staffRequestResponse(error, 'Could not load SLA analytics.')
  }
}
