import { NextResponse, connection } from 'next/server'
import { createClient } from '@supabase/supabase-js'

const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
type Context = { params: Promise<{ id: string }> }

async function staffClient(request: Request) {
  const token = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!token || !url || !key) return null
  const db = createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: identity, error: authError } = await db.auth.getUser(token)
  if (authError || !identity.user) return null
  const { data: staff, error: staffError } = await db.from('thi_staff_profiles')
    .select('id').eq('id', identity.user.id).eq('is_active', true).maybeSingle()
  if (staffError || !staff) return null
  return { db, agentId: staff.id }
}

async function visibleInquiry(db: NonNullable<Awaited<ReturnType<typeof staffClient>>>['db'], id: string) {
  const { data, error } = await db.from('thi_inquiries')
    .select('id,status,product_interest,started_at,thi_customers(jid,phone,display_name)')
    .eq('id', id).maybeSingle()
  if (error) throw error
  return data
}

export async function GET(request: Request, context: Context) {
  await connection()
  const { id } = await context.params
  if (!isId(id)) return NextResponse.json({ error: 'Invalid inquiry.' }, { status: 400 })
  const staff = await staffClient(request)
  if (!staff) return NextResponse.json({ error: 'Staff sign-in required.' }, { status: 401 })
  try {
    const inquiry = await visibleInquiry(staff.db, id)
    if (!inquiry) return NextResponse.json({ error: 'Inquiry not found.' }, { status: 404 })
    const { data: messages, error } = await staff.db.from('thi_whatsapp_messages')
      .select('id,body,direction,source,media_type,whatsapp_at,observed_at,delivery_status')
      .eq('inquiry_id', id).order('observed_at', { ascending: false }).limit(50)
    if (error) throw error
    return NextResponse.json({ inquiry, messages: (messages ?? []).reverse() },
      { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[THi Dashboard] Conversation read failed:', error)
    return NextResponse.json({ error: 'Could not load conversation.' }, { status: 500 })
  }
}

export async function POST(request: Request, context: Context) {
  const { id } = await context.params
  if (!isId(id)) return NextResponse.json({ error: 'Invalid inquiry.' }, { status: 400 })
  const staff = await staffClient(request)
  if (!staff) return NextResponse.json({ error: 'Staff sign-in required.' }, { status: 401 })
  let input: { text?: unknown; idempotencyKey?: unknown }
  try {
    const parsed: unknown = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body')
    input = parsed
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  const key = input.idempotencyKey
  if (!text || text.length > 3000 || typeof key !== 'string' || !isId(key)) {
    return NextResponse.json({ error: 'Enter 1–3000 characters and a valid request ID.' }, { status: 400 })
  }
  try {
    const inquiry = await visibleInquiry(staff.db, id)
    if (!inquiry) return NextResponse.json({ error: 'Inquiry not found.' }, { status: 404 })
    if (inquiry.status === 'resolved') return NextResponse.json({ error: 'This inquiry is resolved.' }, { status: 409 })
    if (inquiry.status === 'bot_active') return NextResponse.json({ error: 'Customer is using /bot. Wait for /stop before replying.' }, { status: 409 })
    const bridgeUrl = process.env.THI_DASHBOARD_BRIDGE_URL ?? 'http://127.0.0.1:8787/action'
    const secret = process.env.THI_INTERNAL_BRIDGE_TOKEN
    if (!secret || !/^http:\/\/127\.0\.0\.1:\d+\/action$/.test(bridgeUrl)) {
      return NextResponse.json({ error: 'Local reply bridge is not configured.' }, { status: 503 })
    }
    const response = await fetch(bridgeUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-thi-bridge-token': secret },
      body: JSON.stringify({ inquiryId: id, agentId: staff.agentId, text, idempotencyKey: key }),
      cache: 'no-store', signal: AbortSignal.timeout(15_000),
    })
    const result = await response.json()
    return NextResponse.json(result, { status: response.status, headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[THi Dashboard] Reply bridge failed:', error)
    return NextResponse.json({ error: 'Reply status unknown. Refresh the chat before trying again.' }, { status: 503 })
  }
}
