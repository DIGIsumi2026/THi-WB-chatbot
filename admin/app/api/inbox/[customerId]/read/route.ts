import { NextResponse } from 'next/server'
import { inboxStaff, isUuid } from '../../_staff'

type Context = { params: Promise<{ customerId: string }> }

export async function POST(request: Request, context: Context) {
  const { customerId } = await context.params
  if (!isUuid(customerId)) return NextResponse.json({ error: 'Invalid customer.' }, { status: 400 })
  const db = await inboxStaff(request)
  if (!db) return NextResponse.json({ error: 'Staff sign-in required.' }, { status: 401 })
  let messageId: unknown
  try {
    const input = await request.json() as { messageId?: unknown }
    messageId = input?.messageId
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }
  if (typeof messageId !== 'string' || !isUuid(messageId)) {
    return NextResponse.json({ error: 'Invalid message.' }, { status: 400 })
  }
  try {
    const { data, error } = await db.rpc('thi_mark_inbox_read', {
      p_customer_id: customerId, p_message_id: messageId,
    })
    if (error) throw error
    return NextResponse.json({ success: data === true }, {
      status: data === true ? 200 : 404,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    console.error('[THi Inbox] Could not mark read:', error)
    return NextResponse.json({ error: 'Could not mark chat as read.' }, { status: 500 })
  }
}
