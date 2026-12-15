import { NextResponse } from 'next/server'
import { inboxStaff, isUuid } from '../../_staff'
import { readSupabase, staffRequestResponse } from '../../../../lib/staff-access'

type Context = { params: Promise<{ customerId: string }> }

export async function POST(request: Request, context: Context) {
  const { customerId } = await context.params
  if (!isUuid(customerId)) return NextResponse.json({ error: 'Invalid customer.' }, { status: 400 })
  try {
    const db = await inboxStaff(request)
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
    const { data } = await readSupabase('inbox-mark-read', () => db.rpc('thi_mark_inbox_read', {
      p_customer_id: customerId, p_message_id: messageId,
    }), false)
    return NextResponse.json({ success: data === true }, {
      status: data === true ? 200 : 404,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    return staffRequestResponse(error, 'Could not mark chat as read.')
  }
}
