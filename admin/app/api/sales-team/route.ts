import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../lib/staff-access'

const headers = { 'Cache-Control': 'private, no-store' }
type Role = 'admin' | 'manager' | 'agent'
const isRole = (value: unknown): value is Role => value === 'admin' || value === 'manager' || value === 'agent'
const validId = (value: unknown): value is string => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const validEmail = (value: unknown): value is string => typeof value === 'string' && value.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
const validName = (value: unknown): value is string => typeof value === 'string' &&
  value.trim().length >= 1 && value.trim().length <= 100

function response(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers })
}

function serverAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

async function authorized(request: Request) {
  const db = await requireStaff(request)
  const role = await readSupabase('sales-team-role', () => db.rpc('thi_my_staff_role'), request.method === 'GET')
  return { db, role: role.data as string | null }
}

export async function GET(request: Request) {
  try {
    const { db, role } = await authorized(request)
    const result = await readSupabase('sales-team', () => db.from('thi_staff_profiles')
      .select('id,display_name,email,role,is_active,created_at,version')
      .order('created_at', { ascending: true }).order('id', { ascending: true }))
    const token = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
    const identity = await readSupabase('sales-team-identity', () => db.auth.getUser(token))
    const members = (result.data ?? []).map(profile => ({
      id: profile.id,
      name: profile.display_name?.trim() || profile.email?.split('@')[0] || 'Staff member',
      email: profile.email,
      role: profile.role as Role,
      isActive: profile.is_active,
      joinedAt: profile.created_at,
      version: profile.version,
    }))
    return NextResponse.json({ members, canManage: role === 'admin', currentUserId: identity.data.user?.id ?? null }, { headers })
  } catch (error) { return staffRequestResponse(error, 'Could not load the sales team.') }
}

export async function POST(request: Request) {
  try {
    const { db, role } = await authorized(request)
    if (role !== 'admin') return response('Admin access required.', 403)
    if (Number(request.headers.get('content-length') ?? 0) > 4096) return response('Request too large.', 413)
    let body: unknown
    try { body = await request.json() } catch { return response('Invalid request.', 400) }
    const input = body as { name?: unknown; email?: unknown; password?: unknown; role?: unknown } | null
    if (!validName(input?.name) || !validEmail(input?.email) || !isRole(input?.role) ||
      typeof input?.password !== 'string' || input.password.length < 12 || input.password.length > 128) {
      return response('Enter a name, email, role and temporary password of 12–128 characters.', 400)
    }
    const admin = serverAdmin()
    if (!admin) return response('Staff management is not configured on the server.', 503)
    const email = input.email.trim().toLowerCase()
    const name = input.name.trim()
    const created = await admin.auth.admin.createUser({
      email, password: input.password, email_confirm: true,
      user_metadata: { name },
    })
    if (created.error || !created.data.user) {
      return response(created.error?.status === 422 ? 'This email may already have an account.' :
        'Could not create the sign-in account.', created.error?.status === 422 ? 409 : 502)
    }
    const id = created.data.user.id
    try {
      const profile = await db.rpc('thi_admin_create_staff_profile', {
        p_user_id: id, p_display_name: name, p_role: input.role,
      })
      if (profile.error) {
        const removed = await admin.auth.admin.deleteUser(id)
        if (removed.error) return response('The sign-in account was created, but the staff profile failed. An operator must remove the unused Auth account.', 500)
        return response(profile.error.code === '42501' ? 'Admin access changed before the account was saved.' :
          'Could not save the staff profile. Verify migration 022.', profile.error.code === '42501' ? 403 : 500)
      }
      return NextResponse.json({ id, version: profile.data?.version }, { status: 201, headers })
    } catch {
      // if the result is unknown, check before deleting: a successful profile
      // RPC may have completed even if its HTTP response was interrupted
      const check = await admin.from('thi_staff_profiles').select('id').eq('id', id).maybeSingle()
      if (check.error) return response('Account creation status is uncertain. An operator must inspect this Auth account.', 503)
      if (check.data) return NextResponse.json({ id }, { status: 201, headers })
      const removed = await admin.auth.admin.deleteUser(id)
      return response(removed.error
        ? 'Account creation status is uncertain. An operator must inspect the Auth account.'
        : 'Could not save the staff profile. Try again.', 503)
    }
  } catch (error) { return staffRequestResponse(error, 'Could not add the staff member.') }
}

export async function PATCH(request: Request) {
  try {
    const { db, role } = await authorized(request)
    if (role !== 'admin') return response('Admin access required.', 403)
    if (Number(request.headers.get('content-length') ?? 0) > 2048) return response('Request too large.', 413)
    let body: unknown
    try { body = await request.json() } catch { return response('Invalid request.', 400) }
    const input = body as { action?: unknown; id?: unknown; name?: unknown; email?: unknown;
      role?: unknown; isActive?: unknown; version?: unknown } | null
    const expectedVersion = input?.version
    if (!validId(input?.id) || typeof expectedVersion !== 'number' ||
      !Number.isInteger(expectedVersion) || expectedVersion < 1) {
      return response('Invalid staff member or version.', 400)
    }
    if (input?.action === 'profile') {
      if (!validName(input.name) || !isRole(input.role) || typeof input.isActive !== 'boolean')
        return response('Check name, role and access.', 400)
      const result = await db.rpc('thi_admin_update_staff_profile', {
        p_user_id: input.id, p_display_name: input.name.trim(), p_role: input.role,
        p_is_active: input.isActive, p_expected_version: expectedVersion,
      })
      if (result.error) {
        if (result.error.code === 'P0001') return response('This account changed. Refresh the team before editing again.', 409)
        if (result.error.code === 'P0002') return response('Staff member not found.', 404)
        if (result.error.code === '42501') return response('Admin access required.', 403)
        if (result.error.code === '22023') return response(result.error.message, 400)
        return response('Could not save staff details.', 500)
      }
      return NextResponse.json(result.data, { headers })
    }
    if (input?.action === 'email') {
      if (!validEmail(input.email)) return response('Enter a valid sign-in email.', 400)
      const current = await db.from('thi_staff_profiles').select('id,email,version').eq('id', input.id).maybeSingle()
      if (current.error) return response('Could not check the staff member.', 500)
      if (!current.data) return response('Staff member not found.', 404)
      if (current.data.version !== expectedVersion) return response('This account changed. Refresh the team before editing again.', 409)
      const email = input.email.trim().toLowerCase()
      if (current.data.email?.toLowerCase() === email) return NextResponse.json({ version: current.data.version }, { headers })
      const admin = serverAdmin()
      if (!admin) return response('Staff management is not configured on the server.', 503)
      const result = await admin.auth.admin.updateUserById(input.id, { email })
      if (result.error) return response('Could not update the sign-in email. Check whether it is already in use.', 409)
      // Migration 023 mirrors auth.users.email to the profile in the same Auth transaction.
      const updated = await db.from('thi_staff_profiles').select('version').eq('id', input.id).single()
      return NextResponse.json({ version: updated.data?.version ?? expectedVersion + 1 }, { headers })
    }
    return response('Unknown staff action.', 400)
  } catch (error) { return staffRequestResponse(error, 'Could not update the staff member.') }
}
