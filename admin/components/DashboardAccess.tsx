'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient, type Session } from '@supabase/supabase-js'
import { Manrope } from 'next/font/google'
import DashboardStep2 from './Dashboard'
import type { DashboardRange, DashboardStats } from '../app/lib/dashboard-types'
import { DashboardRequestError, getDashboardJson, isConnectionFailure } from '../app/lib/request-retry'
import styles from './DashboardAccess.module.css'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const supabase = url && key ? createClient(url,key) : null
const manrope = Manrope({ subsets: ['latin'], display: 'swap' })

export default function DashboardAccess() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [data, setData] = useState<DashboardStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [range, setRange] = useState<DashboardRange>('7d')
  const dashboardRequest = useRef<AbortController | null>(null)
  const currentToken = useRef<string | null>(null)

  const cancelRefresh = useCallback(() => {
    dashboardRequest.current?.abort()
    dashboardRequest.current = null
  }, [])

  const applySession = useCallback((next: Session | null) => {
    currentToken.current = next?.access_token ?? null
    setSession(next)
    setReady(true)
    setReconnecting(false)
    if (!next) {
      cancelRefresh()
      setLoading(false)
      setData(null)
    }
  }, [cancelRefresh])

  const onSessionExpired = useCallback((token: string) => {
    if (token !== currentToken.current) return
    applySession(null)
    setMessage('Your session expired. Please sign in again.')
    void supabase?.auth.signOut({ scope: 'local' }).catch(() => {})
  }, [applySession])

  useEffect(() => {
    const client = supabase
    if (!client) { setReady(true); return }
    let disposed = false
    let checking = false
    let needsRestore = true
    let authVersion = 0
    async function restoreSession() {
      if (!client || checking || !needsRestore) return
      checking = true
      const version = authVersion
      try {
        const { data, error } = await client.auth.getSession()
        if (error) throw error
        if (disposed || version !== authVersion) return
        needsRestore = false
        applySession(data.session)
      } catch (error) {
        if (disposed || version !== authVersion) return
        if (isConnectionFailure(error)) {
          setReconnecting(true)
          return
        }
        needsRestore = false
        applySession(null)
      } finally {
        checking = false
      }
    }
    const {data: sub} = client.auth.onAuthStateChange((event, sessionValue) => {
      if (event === 'INITIAL_SESSION') return
      if (!sessionValue && event !== 'SIGNED_OUT') return
      authVersion++
      needsRestore = false
      applySession(sessionValue)
    })
    const restore = () => { void restoreSession() }
    restore()
    window.addEventListener('online', restore)
    const timer = window.setInterval(restore, 30_000)
    return () => {
      disposed = true
      window.clearInterval(timer)
      window.removeEventListener('online', restore)
      sub.subscription.unsubscribe()
    }
  }, [applySession])

  const refresh = useCallback(async (accessToken: string, selectedRange: DashboardRange) => {
    if (dashboardRequest.current || currentToken.current !== accessToken) return
    const controller = new AbortController()
    const { signal } = controller
    dashboardRequest.current = controller
    setLoading(true)
    try {
      const json = await getDashboardJson<DashboardStats>(`/api/dashboard?range=${selectedRange}`, accessToken, signal)
      if (signal.aborted || accessToken !== currentToken.current) return
      setData(json)
      setMessage('')
    } catch (err) {
      if (signal.aborted || accessToken !== currentToken.current) return
      if (err instanceof DashboardRequestError && err.status === 401) {
        onSessionExpired(accessToken)
        return
      }
      if (err instanceof DashboardRequestError && err.status === 403) setData(null)
      setMessage(isConnectionFailure(err) ? 'Dashboard connection interrupted. Retrying on the next refresh.' :
        err instanceof DashboardRequestError ? err.message : 'Could not load dashboard')
    } finally {
      if (dashboardRequest.current === controller) {
        dashboardRequest.current = null
        setLoading(false)
      }
    }
  }, [onSessionExpired])

  function changeRange(nextRange: DashboardRange) {
    if (nextRange === range) return
    cancelRefresh()
    setRange(nextRange)
  }

  useEffect(() => {
    if (!session) return
    const reload = () => { void refresh(session.access_token, range) }
    reload()
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') reload()
    }, 30_000)
    window.addEventListener('online', reload)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('online', reload)
      cancelRefresh()
    }
  }, [session, refresh, range, cancelRefresh])

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setBusy(true)
    setMessage('')
    const {error} = await supabase.auth.signInWithPassword({email, password})
    setPassword('')
    if (error) setMessage(error.message)
    setBusy(false)
  }

  if (!url || !key) return <div className={`${styles.center} ${manrope.className}`}>Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in admin/.env.local, then restart Next.js.</div>
  if (!ready) return <div className={`${styles.center} ${manrope.className}`} role="status">
    {reconnecting ? 'Connection interrupted. Reconnecting to THi Dashboard…' : 'Loading THi Dashboard…'}
  </div>
  if (!session) return (
    <main className={`${styles.center} ${manrope.className}`}>
      <form onSubmit={signIn} className={styles.signin}>
        <h1>THi Sales Dashboard</h1>
        <p>Authorized staff sign-in</p>
        <label htmlFor="thi-email">Email</label>
        <input id="thi-email" type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required />
        <label htmlFor="thi-password">Password</label>
        <input id="thi-password" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required />
        <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {message && <div role="alert" className={styles.error}>{message}</div>}
      </form>
    </main>
  )

  return (
    <div className={manrope.className}>
      <DashboardStep2 liveData={data} isLoading={loading} range={range} onRangeChange={changeRange}
        accessToken={session.access_token} onSent={() => void refresh(session.access_token, range)}
        onRefresh={() => void refresh(session.access_token, range)}
        onSignOut={() => void supabase?.auth.signOut()} onSessionExpired={onSessionExpired} statusMessage={message} />
    </div>
  )
}
