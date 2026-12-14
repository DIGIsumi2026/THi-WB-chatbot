import { NextResponse, connection } from 'next/server'
import { inboxStaff } from './_staff'

export async function GET(request: Request) {
  await connection()
  const db = await inboxStaff(request)
  if (!db) return NextResponse.json({ error: 'Staff sign-in required.' }, { status: 401 })
  try {
    const { data, error } = await db.rpc('thi_staff_inbox_with_pending', { p_limit: 200 })
    if (error) throw error
    return NextResponse.json({ items: data ?? [], totalUnread: Number(data?.[0]?.total_unread ?? 0) },
      { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[THi Inbox] Could not list conversations:', error)
    return NextResponse.json({ error: 'Could not load live inbox. Run migration 014.' }, { status: 500 })
  }
}
