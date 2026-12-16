import { NextResponse } from "next/server";
import { readSupabase, requireStaff, staffRequestResponse } from "@/app/lib/staff-access";


export async function GET(request: Request) {
  try {
    const db = await requireStaff(request)
    const result = await readSupabase('sales-team', () => db.from('thi_staff_profiles')
      .select('id,display_name,email,role,is_active,created_at')
      .order('created_at', { ascending: true }).order('id', { ascending: true }))

    const members = (result.data ?? []).map(profile => ({
      id: profile.id,
      name: profile.display_name?.trim() || profile.email?.split('@')[0] || 'Staff member',
      email: profile.email,
      role: profile.role === 'admin' ? 'Admin' : profile.role === 'manager' ? 'Manager' : 'Agent',
      isActive: profile.is_active,
      joinedAt: profile.created_at,
    }))

    return NextResponse.json({ members }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return staffRequestResponse(error, 'Could not load the sales team.')
  }
}
