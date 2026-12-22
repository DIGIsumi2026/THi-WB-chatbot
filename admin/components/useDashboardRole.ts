'use client'

import { useEffect, useState } from 'react'

export type DashboardRole = 'admin' | 'manager'

export function useDashboardRole(accessToken: string) {
  const [role, setRole] = useState<DashboardRole | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setRole(null)
    setError('')
    async function load() {
      try {
        const response = await fetch('/api/staff/me', {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store', signal: controller.signal,
        })
        if (!(response.headers.get('content-type') ?? '').includes('application/json')) {
          throw new Error('Staff access service is unavailable.')
        }
        const body: unknown = await response.json()
        if (!response.ok || !body || typeof body !== 'object') {
          const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
            ? body.error : 'Could not verify staff access.'
          throw new Error(message)
        }
        const nextRole = 'role' in body ? body.role : null
        if (nextRole !== 'admin' && nextRole !== 'manager') throw new Error('This dashboard role is unavailable.')
        if (!controller.signal.aborted) setRole(nextRole)
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not verify staff access.')
      }
    }
    if (accessToken) void load()
    else setError('Staff sign-in required.')
    return () => controller.abort()
  }, [accessToken])

  return { role, error }
}
