import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../lib/staff-access'
import { PENDING_PREVIEW_LIMIT, type DashboardRange, type DashboardStats } from '../../lib/dashboard-types'

const COLOMBO_OFFSET_MS = 5.5 * 60 * 60 * 1000

function sriLankaDayBounds(now = Date.now()) {
  const local = new Date(now + COLOMBO_OFFSET_MS)
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())
  return {
    start: new Date(startLocal - COLOMBO_OFFSET_MS),
    end: new Date(startLocal + 24 * 60 * 60 * 1000 - COLOMBO_OFFSET_MS),
  }
}

function numberValue(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

export async function GET(request: Request) {
  const requestedRange = new URL(request.url).searchParams.get('range') ?? '7d'
  if (requestedRange !== '7d' && requestedRange !== '30d' && requestedRange !== 'month') {
    return NextResponse.json({ error: 'Unknown chart range.' }, { status: 400 })
  }
  const range: DashboardRange = requestedRange

  try {
    const db = await requireStaff(request)
    const { start, end } = sriLankaDayBounds()
    const startISO = start.toISOString()
    const endISO = end.toISOString()
    const localStart = new Date(start.getTime() + COLOMBO_OFFSET_MS)
    const days = range === 'month' ? localStart.getUTCDate() : range === '30d' ? 30 : 7
    const chartStart = new Date(start.getTime() - (days - 1) * 86400000).toISOString()

    const [summaryResult, dailyResult, botResult, humanResult, pendingResult, resolvedResult, pendingRows] = await Promise.all([
      readSupabase('dashboard-summary', () => db.rpc('thi_dashboard_summary', { p_day_start: startISO, p_day_end: endISO })),
      // aggregate customer message activity inside Postgres. This avoids the
      // supabase per-request row cap and counts reopened conversations today
      readSupabase('dashboard-daily', () => db.rpc('thi_inquiry_daily_activity', { p_start: chartStart, p_end: endISO })),
      readSupabase('dashboard-bot-count', () => db.from('thi_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'bot_active')),
      readSupabase('dashboard-human-count', () => db.from('thi_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'human_active')),
      readSupabase('dashboard-pending-count', () => db.from('thi_pending_sales_inquiries')
        .select('id,display_name,pending_message', { count: 'exact' })
        .order('requested_at', { ascending: false }).order('id', { ascending: false }).limit(1)),
      readSupabase('dashboard-resolved-count', () => db.from('thi_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'resolved')),
      readSupabase('dashboard-pending-rows', () => db.from('thi_pending_sales_inquiries')
        .select('id,status,product_interest,started_at,requested_at,display_name,phone,pending_message')
        .order('requested_at', { ascending: true }).order('id', { ascending: true }).limit(PENDING_PREVIEW_LIMIT)),
    ])

    const summary = (summaryResult.data ?? {}) as Record<string, unknown>

    // new cases and active inquiry conversations are different metrics
    // count each inquiry once per Colombo calendar day if it has at least one
    // inbound customer message, even when the case was opened days ago
    type DailyActivityRow = {
      activity_date: string
      inquiries: number | string
      unique_customers: number | string
      inbound_messages: number | string
    }
    const activityRows = (dailyResult.data ?? []) as DailyActivityRow[]
    const byDay = new Map(activityRows.map(row => [String(row.activity_date), row]))
    const todayKey = localStart.toISOString().slice(0, 10)
    const todayActivity = byDay.get(todayKey)

    const daily: DashboardStats['daily'] = []
    for (let i = days - 1; i >= 0; i--) {
      const day = new Date(start.getTime() + COLOMBO_OFFSET_MS - i * 86400000)
      const key = day.toISOString().slice(0, 10)
      daily.push({
        date: key,
        label: day.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }),
        count: numberValue(byDay.get(key)?.inquiries),
      })
    }

    const pendingItems: DashboardStats['pendingItems'] = (pendingRows.data ?? []).map(row => {
      return {
        id: row.id,
        name: row.display_name?.trim() || 'Unknown customer',
        phone: row.phone?.trim() || null,
        product: row.product_interest || 'General inquiry',
        pendingMessage: row.pending_message?.trim() || null,
        // in the pending queue this means when the customer last waited for sales
        startedAt: row.requested_at || row.started_at,
        status: row.status,
      }
    })

    const pendingCount = pendingResult.count ?? 0
    const hiddenCount = pendingItems.length === PENDING_PREVIEW_LIMIT ? pendingCount - PENDING_PREVIEW_LIMIT : 0
    const latestPending = pendingResult.data?.[0]
    // the reads can straddle a queue update. Never preview an inquiry already on screen
    const newestHidden = latestPending && !pendingItems.some(item => item.id === latestPending.id) ? {
      name: latestPending.display_name?.trim() || 'Unknown customer',
      pendingMessage: latestPending.pending_message?.trim() || null,
    } : null

    const response: DashboardStats = {
      range,
      today: numberValue(todayActivity?.inquiries),
      total: numberValue(summary.total),
      pending: numberValue(summary.pending),
      uniqueCustomers: numberValue(todayActivity?.unique_customers),
      averageHumanSeconds: summary.avg_human_seconds == null ? null : numberValue(summary.avg_human_seconds),
      slaPercent: summary.sla_percent == null ? null : numberValue(summary.sla_percent),
      daily,
      status: {
        bot: botResult.count ?? 0,
        human: humanResult.count ?? 0,
        pending: pendingCount,
        resolved: resolvedResult.count ?? 0,
      },
      pendingItems,
      pendingOverflow: hiddenCount > 0 ? { count: hiddenCount, newest: newestHidden } : null,
      refreshedAt: new Date().toISOString(),
    }
    return NextResponse.json(response, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return staffRequestResponse(error, 'Could not load dashboard data. Verify staff permissions and database migration.')
  }
}
