import { NextResponse, connection } from 'next/server'
import { inboxStaff } from './_staff'
import { readSupabase, staffRequestResponse } from '../../lib/staff-access'

export async function GET(request: Request) {
  await connection()
  try {
    const db = await inboxStaff(request)
    const { data } = await readSupabase('inbox-rpc', () => db.rpc('thi_staff_inbox_with_pending', { p_limit: 200 }))
    return NextResponse.json({ items: data ?? [], totalUnread: Number(data?.[0]?.total_unread ?? 0) },
      { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return staffRequestResponse(error, 'Could not load live inbox. Verify migration 014.')
  }
}
