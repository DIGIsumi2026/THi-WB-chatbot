import { createClient } from '@supabase/supabase-js'

export const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

export async function inboxStaff(request: Request) {
  const token = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!token || !url || !key) return null
  const db = createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: identity, error: authError } = await db.auth.getUser(token)
  if (authError || !identity.user) return null
  const { data: staff, error: staffError } = await db.from('thi_staff_profiles')
    .select('id').eq('id', identity.user.id).eq('is_active', true).maybeSingle()
  if (staffError || !staff) return null
  return db
}
