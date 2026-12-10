'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient, type Session } from '@supabase/supabase-js'
import { Manrope } from 'next/font/google'
import DashboardStep2 from './Dashboard'
import type { DashboardRange, DashboardStats } from '../app/lib/dashboard-types'
import styles from './DashboardAccess.module.css'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const supabase = url && key ? createClient(url,key) : null
const manrope = Manrope({ subsets: ['latin'], display: 'swap' })

export default function DashboardAccess() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [data, setData] = useState<DashboardStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [range, setRange] = useState<DashboardRange>('7d')
  const latestRequest = useRef(0)

  useEffect(() => {
    if (!supabase) { setReady(true); return }
    void supabase.auth.getSession().then(({data}) => {
      setSession(data.session)
      setReady(true)
    }).catch(() => setReady(true))
    const {data: sub} = supabase.auth.onAuthStateChange((_event, sessionValue) => {
      setSession(sessionValue)
      if (!sessionValue) {
        latestRequest.current += 1
        setData(null)
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const refresh = useCallback(async (accessToken: string, selectedRange: DashboardRange) => {
    const requestId = ++latestRequest.current
    setLoading(true)
    try {
      const res = await fetch(`/api/dashboard?range=${selectedRange}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      })
      const json: DashboardStats | {error: string} = await res.json()
      if (!res.ok || 'error' in json) throw new Error('error' in json ? json.error : 'Unable to fetch data')
      if (requestId !== latestRequest.current) return
      setData(json)
      setMessage('')
    } catch (err) {
      if (requestId !== latestRequest.current) return
      setData(null)
      setMessage(err instanceof Error ? err.message : 'Could not load dashboard')
    } finally {
      if (requestId === latestRequest.current) setLoading(false)
    }
  }, [])

  function changeRange(nextRange: DashboardRange) {
    if (nextRange === range) return
    latestRequest.current += 1
    setRange(nextRange)
  }

  useEffect(() => {
    if (!session) return
    void refresh(session.access_token, range)
    // Refresh only while visible; no duplicate polling from background tabs.
    const interval = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void supabase?.auth.getSession().then(({data}) => {
        if (data.session) void refresh(data.session.access_token, range)
      })
    }, 30000)
    return () => clearInterval(interval)
  }, [session, refresh, range])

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
  if (!ready) return <div className={`${styles.center} ${manrope.className}`}>Loading THi Dashboard…</div>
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
        onSignOut={() => void supabase?.auth.signOut()} statusMessage={message} />
    </div>
  )
}
