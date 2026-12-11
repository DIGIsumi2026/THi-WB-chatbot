import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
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
  const authHeader = request.headers.get('authorization') ?? ''
  const token = /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]
  if (!token) return NextResponse.json({ error: 'Please sign in.' }, { status: 401 })

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) return NextResponse.json({ error: 'Supabase public configuration missing.' }, { status: 503 })

  // A user-scoped client: RLS remains enforced. Never use service_role for browser reads.
  const db = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: identity, error: userError } = await db.auth.getUser(token)
  if (userError || !identity.user) return NextResponse.json({ error: 'Session expired.' }, { status: 401 })

  const { data: staff, error: staffError } = await db.from('thi_staff_profiles')
    .select('id,role,is_active').eq('id', identity.user.id).maybeSingle()
  if (staffError || !staff?.is_active) return NextResponse.json({ error: 'Not an authorized THi staff account.' }, { status: 403 })

  const requestedRange = new URL(request.url).searchParams.get('range') ?? '7d'
  if (requestedRange !== '7d' && requestedRange !== '30d' && requestedRange !== 'month') {
    return NextResponse.json({ error: 'Unknown chart range.' }, { status: 400 })
  }
  const range: DashboardRange = requestedRange

  try {
    const { start, end } = sriLankaDayBounds()
    const startISO = start.toISOString()
    const endISO = end.toISOString()
    const localStart = new Date(start.getTime() + COLOMBO_OFFSET_MS)
    const days = range === 'month' ? localStart.getUTCDate() : range === '30d' ? 30 : 7
    const chartStart = new Date(start.getTime() - (days - 1) * 86400000).toISOString()

    const [summaryResult, dailyResult, botResult, humanResult, pendingResult, resolvedResult, pendingRows] = await Promise.all([
      db.rpc('thi_dashboard_summary', { p_day_start: startISO, p_day_end: endISO }),
      // Aggregate customer message activity inside Postgres. This avoids the
      // Supabase per-request row cap and counts reopened conversations today.
      db.rpc('thi_inquiry_daily_activity', { p_start: chartStart, p_end: endISO }),
      db.from('thi_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'bot_active'),
      db.from('thi_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'human_active'),
      db.from('thi_pending_sales_inquiries')
        .select('id,display_name,pending_message', { count: 'exact' })
        .order('requested_at', { ascending: false }).order('id', { ascending: false }).limit(1),
      db.from('thi_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'resolved'),
      db.from('thi_pending_sales_inquiries')
        .select('id,status,product_interest,started_at,requested_at,display_name,phone,pending_message')
        .order('requested_at', { ascending: true }).order('id', { ascending: true }).limit(PENDING_PREVIEW_LIMIT),
    ])

    const results = [summaryResult, dailyResult, botResult, humanResult, pendingResult, resolvedResult, pendingRows]
    const firstError = results.find(r => r.error)?.error
    if (firstError) throw new Error(firstError.message)
    const summary = (summaryResult.data ?? {}) as Record<string, unknown>

    // New cases and active inquiry conversations are different metrics.
    // Count each inquiry once per Colombo calendar day if it has at least one
    // inbound customer message, even when the case was opened days ago.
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
        // In the pending queue this means when the customer last waited for sales.
        startedAt: row.requested_at || row.started_at,
        status: row.status,
      }
    })

    const pendingCount = pendingResult.count ?? 0
    const hiddenCount = pendingItems.length === PENDING_PREVIEW_LIMIT ? pendingCount - PENDING_PREVIEW_LIMIT : 0
    const latestPending = pendingResult.data?.[0]
    // The reads can straddle a queue update. Never preview an inquiry already on screen.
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
    console.error('[THi Dashboard] Read-only query failed:', error)
    return NextResponse.json({ error: 'Could not load dashboard data. Verify staff permissions and database migration.' }, { status: 500 })
  }
}
