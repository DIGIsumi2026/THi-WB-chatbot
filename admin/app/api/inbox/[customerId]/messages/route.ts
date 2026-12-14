import { NextResponse, connection } from 'next/server'
import { inboxStaff, isUuid } from '../../_staff'

type Context = { params: Promise<{ customerId: string }> }
const PAGE_SIZE = 50

export async function GET(request: Request, context: Context) {
  await connection()
  const { customerId } = await context.params
  if (!isUuid(customerId)) return NextResponse.json({ error: 'Invalid customer.' }, { status: 400 })
  const db = await inboxStaff(request)
  if (!db) return NextResponse.json({ error: 'Staff sign-in required.' }, { status: 401 })
  const query = new URL(request.url).searchParams
  const before = query.get('before')
  const beforeId = query.get('beforeId')
  const beforeDate = before ? new Date(before) : null
  if ((before || beforeId) && (!before || !beforeId || !isUuid(beforeId) ||
      !beforeDate || Number.isNaN(beforeDate.valueOf()) || before.length > 40 ||
      !/^[0-9TZ:+.\-]+$/.test(before))) {
    return NextResponse.json({ error: 'Invalid message cursor.' }, { status: 400 })
  }
  try {
    const { data: customer, error: customerError } = await db.from('thi_customers')
      .select('id,display_name,phone').eq('id', customerId).maybeSingle()
    if (customerError) throw customerError
    if (!customer) return NextResponse.json({ error: 'Customer not found.' }, { status: 404 })
    let messagesQuery = db.from('thi_whatsapp_messages')
      .select('id,body,direction,source,media_type,whatsapp_at,observed_at,delivery_status')
      .eq('customer_id', customerId)
      .order('observed_at', { ascending: false }).order('id', { ascending: false })
      .limit(PAGE_SIZE + 1)
    if (beforeDate && beforeId) {
      // retain Postgreaql microseconds 
      // js date would truncate the cursor
      const time = before

      // UUIDs and timestamps are validated above before becoming PostgREST filter values
      messagesQuery = messagesQuery.or(`observed_at.lt.${time},and(observed_at.eq.${time},id.lt.${beforeId})`)
    }
    const { data: rows, error } = await messagesQuery
    if (error) throw error
    const hasMore = (rows?.length ?? 0) > PAGE_SIZE
    const messages = (rows ?? []).slice(0, PAGE_SIZE).reverse()
    return NextResponse.json({ customer, messages, hasMore },
      { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[THi Inbox] Could not load messages:', error)
    return NextResponse.json({ error: 'Could not load messages.' }, { status: 500 })
  }
}
