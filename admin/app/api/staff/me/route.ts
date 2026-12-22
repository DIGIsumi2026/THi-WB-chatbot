import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../../lib/staff-access'

export async function GET(request: Request) {
  try {
    const db = await requireStaff(request)
    const result = await readSupabase('dashboard-role', () => db.rpc('thi_my_staff_role'))
    if (result.data !== 'admin' && result.data !== 'manager') {
      return NextResponse.json({ error: 'Dashboard access is not available for this role.' },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } })
    }
    return NextResponse.json({ role: result.data },
      { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return staffRequestResponse(error, 'Could not verify dashboard access.')
  }
}
