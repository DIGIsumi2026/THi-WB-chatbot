'use client'

import { useCallback, useEffect, useState } from 'react'
import { createClient, type Session } from '@supabase/supabase-js'
import DashboardStep2 from './DashboardStep2'
import type { DashboardStats } from '../../admin/app/lib/dashboard-types'
import styles from './DashboardAccess.module.css'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const supabase = url && key ? createClient(url,key) : null

export default function DashboardAccess() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [data, setData] = useState<DashboardStats | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!supabase) { setReady(true); return }
    void supabase.auth.getSession().then(({data}) => {
      setSession(data.session)
      setReady(true)
    }).catch(() => setReady(true))
    const {data: sub} = supabase.auth.onAuthStateChange((_event, sessionValue) => {
      setSession(sessionValue)
      if (!sessionValue) setData(null)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const refresh = useCallback(async (accessToken: string) => {
    setLoading(true)
    try {
      const res = await fetch('/api/dashboard', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      })
      const json: DashboardStats | {error: string} = await res.json()
      if (!res.ok || 'error' in json) throw new Error('error' in json ? json.error : 'Unable to fetch data')
      setData(json)
      setMessage('')
    } catch (err) {
      setData(null)
      setMessage(err instanceof Error ? err.message : 'Could not load dashboard')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    if (!session) return
    void refresh(session.access_token)
    // Refresh only while visible; no duplicate polling from background tabs.
    const interval = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void supabase?.auth.getSession().then(({data}) => {
        if (data.session) void refresh(data.session.access_token)
      })
    }, 30000)
    return () => clearInterval(interval)
  }, [session, refresh])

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

  if (!url || !key) return <div className={styles.center}>Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in admin/.env.local, then restart Next.js.</div>
  if (!ready) return <div className={styles.center}>Loading THi Dashboard…</div>
  if (!session) return (
    <main className={styles.center}>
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
    <>
      <div className={styles.toolbar}>
        <span>{loading ? 'Refreshing live data…' : data ? 'Live Supabase data' : 'Data unavailable'}</span>
        {message && <span role="alert" className={styles.error}>{message}</span>}
        <button onClick={()=>void refresh(session.access_token)} disabled={loading}>Refresh</button>
        <button onClick={()=>void supabase?.auth.signOut()}>Sign out</button>
      </div>
      <DashboardStep2 liveData={data} isLoading={loading} />
    </>
  )
}
