import { NextResponse, connection } from 'next/server'
import { inboxStaff, isUuid } from '../../_staff'
import { readSupabase, staffRequestResponse } from '../../../../lib/staff-access'

type Context = { params: Promise<{ customerId: string }> }
const PAGE_SIZE = 50

export async function GET(request: Request, context: Context) {
  await connection()
  const { customerId } = await context.params
  if (!isUuid(customerId)) return NextResponse.json({ error: 'Invalid customer.' }, { status: 400 })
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
    const db = await inboxStaff(request)
    const { data: customer } = await readSupabase('inbox-customer', () => db.from('thi_customers')
      .select('id,display_name,phone').eq('id', customerId).maybeSingle())
    if (!customer) return NextResponse.json({ error: 'Customer not found.' }, { status: 404 })
    const { data: rows } = await readSupabase('inbox-messages', () => {
      const messagesQuery = db.from('thi_whatsapp_messages')
      .select('id,body,direction,source,media_type,whatsapp_at,observed_at,delivery_status')
      .eq('customer_id', customerId)
      .order('observed_at', { ascending: false }).order('id', { ascending: false })
      .limit(PAGE_SIZE + 1)
      // preserve the validated timestamp's microseconds when paging
      return beforeDate && beforeId
        ? messagesQuery.or(`observed_at.lt.${before},and(observed_at.eq.${before},id.lt.${beforeId})`)
        : messagesQuery
    })
    const hasMore = (rows?.length ?? 0) > PAGE_SIZE
    const messages = (rows ?? []).slice(0, PAGE_SIZE).reverse()
    return NextResponse.json({ customer, messages, hasMore },
      { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return staffRequestResponse(error, 'Could not load messages.')
  }
}
