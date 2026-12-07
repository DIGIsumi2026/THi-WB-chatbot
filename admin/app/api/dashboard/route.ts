import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import type { DashboardStats } from '../../lib/dashboard-types'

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

  try {
    const { start, end } = sriLankaDayBounds()
    const startISO = start.toISOString()
    const endISO = end.toISOString()
    const sevenStart = new Date(start.getTime() - 6 * 86400000).toISOString()

    const [summaryResult, dailyResult, botResult, humanResult, pendingResult, resolvedResult, pendingRows] = await Promise.all([
      db.rpc('thi_dashboard_summary', { p_day_start: startISO, p_day_end: endISO }),
      db.from('thi_inquiries').select('started_at').gte('started_at', sevenStart).lt('started_at', endISO).order('started_at', { ascending: false }).limit(10000),
      db.from('thi_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'bot_active'),
      db.from('thi_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'human_active'),
      db.from('thi_inquiries').select('id', { count: 'exact', head: true }).in('status', ['new','pending','assigned']),
      db.from('thi_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'resolved'),
      db.from('thi_inquiries').select('id,status,product_interest,started_at,thi_customers(display_name,phone)')
        .in('status', ['new','pending','assigned']).order('last_customer_message_at', { ascending: true, nullsFirst: false }).limit(8),
    ])

    const results = [summaryResult, dailyResult, botResult, humanResult, pendingResult, resolvedResult, pendingRows]
    const firstError = results.find(r => r.error)?.error
    if (firstError) throw new Error(firstError.message)
    const summary = (summaryResult.data ?? {}) as Record<string, unknown>

    const daily: DashboardStats['daily'] = []
    const dayCounts = new Map<string, number>()
    for (const entry of dailyResult.data ?? []) {
      const localDay = new Date(new Date(entry.started_at).getTime() + COLOMBO_OFFSET_MS).toISOString().slice(0,10)
      dayCounts.set(localDay, (dayCounts.get(localDay) ?? 0) + 1)
    }
    for (let i = 6; i >= 0; i--) {
      const day = new Date(start.getTime() + COLOMBO_OFFSET_MS - i * 86400000)
      const key = day.toISOString().slice(0,10)
      daily.push({ date: key, label: day.toLocaleDateString('en-GB',{weekday:'short',timeZone:'UTC'}), count: dayCounts.get(key) ?? 0 })
    }

    const pendingItems: DashboardStats['pendingItems'] = (pendingRows.data ?? []).map(row => {
      const customer = Array.isArray(row.thi_customers) ? row.thi_customers[0] : row.thi_customers
      return {
        id: row.id,
        name: customer?.display_name || customer?.phone || 'Unknown customer',
        product: row.product_interest || 'General inquiry',
        startedAt: row.started_at,
        status: row.status,
      }
    })

    const response: DashboardStats = {
      today: numberValue(summary.today),
      total: numberValue(summary.total),
      pending: numberValue(summary.pending),
      uniqueCustomers: numberValue(summary.unique_customers),
      averageHumanSeconds: summary.avg_human_seconds == null ? null : numberValue(summary.avg_human_seconds),
      slaPercent: summary.sla_percent == null ? null : numberValue(summary.sla_percent),
      daily,
      status: {
        bot: botResult.count ?? 0,
        human: humanResult.count ?? 0,
        pending: pendingResult.count ?? 0,
        resolved: resolvedResult.count ?? 0,
      },
      pendingItems,
      refreshedAt: new Date().toISOString(),
    }
    return NextResponse.json(response, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[THi Dashboard] Read-only query failed:', error)
    return NextResponse.json({ error: 'Could not load dashboard data. Verify staff permissions and database migration.' }, { status: 500 })
  }
}
