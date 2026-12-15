import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { isConnectionFailure, retryDelay } from './request-retry'

class StaffRequestError extends Error {
  constructor(readonly status: number, readonly stage: string) { super(stage) }
}

const sessionCodes = new Set(['bad_jwt', 'no_authorization', 'user_not_found', 'session_not_found', 'session_expired'])

function upstreamFailure(stage: string, error: unknown, status?: number) {
  if (isConnectionFailure(error, status)) return new StaffRequestError(503, stage)
  const auth = error as { name?: string; status?: number; code?: string } | null
  if (stage === 'auth-get-user' && (auth?.status === 401 || auth?.status === 403 ||
    auth?.name === 'AuthSessionMissingError' || sessionCodes.has(auth?.code ?? ''))) {
    return new StaffRequestError(401, stage)
  }
  return new StaffRequestError(500, stage)
}

export async function readSupabase<T extends { error: unknown; status?: number }>(
  stage: string, read: () => PromiseLike<T>, retry = true,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await read()
      if (result.error) throw upstreamFailure(stage, result.error, result.status)
      return result
    } catch (error) {
      const failure = error instanceof StaffRequestError ? error : upstreamFailure(stage, error)
      if (failure.status !== 503 || !retry || attempt > 0) throw failure
      await retryDelay()
    }
  }
}

export async function requireStaff(request: Request) {
  const token = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) throw new StaffRequestError(401, 'auth-get-user')
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) throw new StaffRequestError(500, 'configuration')

  const db = createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
    db: { retry: false },
  })
  const retry = request.method === 'GET'
  const { data: identity } = await readSupabase('auth-get-user', () => db.auth.getUser(token), retry)
  if (!identity.user) throw new StaffRequestError(401, 'auth-get-user')
  const { data: staff } = await readSupabase('staff-lookup', () => db.from('thi_staff_profiles')
    .select('id').eq('id', identity.user.id).eq('is_active', true).maybeSingle(), retry)
  if (!staff) throw new StaffRequestError(403, 'staff-lookup')
  return db
}

export function staffRequestResponse(error: unknown, fallback: string) {
  const { status, stage } = error instanceof StaffRequestError ? error : new StaffRequestError(500, 'unknown')
  const message = status === 401 ? 'Please sign in again.' :
    status === 403 ? 'An active THi staff account is required.' :
    status === 503 ? 'Connection interrupted. Retrying on the next refresh.' : fallback
  // The stage identifies the failing request without exposing upstream errors or credentials.
  return NextResponse.json({ error: message, stage }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}
