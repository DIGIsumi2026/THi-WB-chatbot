import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../lib/staff-access'

const noStore = { 'Cache-Control': 'private, no-store' }

function forbidden() {
  return NextResponse.json({ error: 'Admin access required.' }, { status: 403, headers: noStore })
}

export async function GET(request: Request) {
  try {
    const db = await requireStaff(request)
    const role = await readSupabase('bot-settings-role', () => db.rpc('thi_my_staff_role'))
    if (role.data !== 'admin') return forbidden()
    const result = await readSupabase('bot-settings-dashboard', () => db.rpc('thi_admin_bot_dashboard'))
    const data = result.data as { humanMessages?: unknown; loginHistory?: unknown } | null
    if (!data || !Array.isArray(data.humanMessages) || !Array.isArray(data.loginHistory)) {
      return NextResponse.json({ error: 'Apply the settings history migration 023.' },
        { status: 503, headers: noStore })
    }
    return NextResponse.json(result.data, { headers: noStore })
  } catch (error) {
    return staffRequestResponse(error, 'Could not load bot diagnostics. Verify migration 021.')
  }
}

export async function POST(request: Request) {
  try {
    const db = await requireStaff(request)
    const role = await readSupabase('bot-settings-role', () => db.rpc('thi_my_staff_role'), false)
    if (role.data !== 'admin') return forbidden()
    if (Number(request.headers.get('content-length') ?? 0) > 512) {
      return NextResponse.json({ error: 'Phone number is too long.' }, { status: 413, headers: noStore })
    }
    let body: unknown
    try { body = await request.json() } catch {
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400, headers: noStore })
    }
    const phone = (body as { phone?: unknown } | null)?.phone
    if (typeof phone !== 'string' || phone.length > 32 || !/^[0-9+() .-]+$/.test(phone)) {
      return NextResponse.json({ error: 'Enter a valid phone number.' }, { status: 400, headers: noStore })
    }
    const result = await db.rpc('thi_admin_bot_diagnostic', { p_phone: phone })
    if (result.error) {
      if (result.error.code === '42501') return forbidden()
      if (result.error.code === '22023') {
        return NextResponse.json({ error: 'Enter a valid phone number.' }, { status: 400, headers: noStore })
      }
      return NextResponse.json({ error: 'Could not run the diagnostic.' }, { status: 500, headers: noStore })
    }
    return NextResponse.json(result.data, { headers: noStore })
  } catch (error) {
    return staffRequestResponse(error, 'Could not run the diagnostic.')
  }
}
