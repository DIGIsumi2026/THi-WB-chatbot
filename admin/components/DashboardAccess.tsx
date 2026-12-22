'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import Image from 'next/image'
import { createClient, type Session } from '@supabase/supabase-js'
import { Manrope } from 'next/font/google'
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react'
import { imageAssets } from '../assets/imageassets'
import DashboardStep2 from './Dashboard'
import type { DashboardRange, DashboardStats } from '../app/lib/dashboard-types'
import { DashboardRequestError, getDashboardJson, isConnectionFailure } from '../app/lib/request-retry'
import styles from './DashboardAccess.module.css'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const supabase = url && key ? createClient(url, key) : null
const manrope = Manrope({ subsets: ['latin'], display: 'swap' })
const EXIT_DURATION = 480

export default function DashboardAccess() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [shake, setShake] = useState(false)
  const [holdLogin, setHoldLogin] = useState(false)
  const [leavingLogin, setLeavingLogin] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [data, setData] = useState<DashboardStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [range, setRange] = useState<DashboardRange>('7d')
  const dashboardRequest = useRef<AbortController | null>(null)
  const currentToken = useRef<string | null>(null)
  const dashboardScreen = useRef<HTMLDivElement>(null)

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
      setHoldLogin(false)
      setLeavingLogin(false)
    }
  }, [cancelRefresh])

  useEffect(() => {
    const client = supabase
    const screen = dashboardScreen.current
    if (!signingOut || !client || !screen) return
    let cancelled = false

    const finishSignOut = async () => {
      // Wait for the committed CSS animation. Reduced motion has no animation to wait for.
      await Promise.allSettled(screen.getAnimations().map(animation => animation.finished))
      if (cancelled || !currentToken.current) return
      try {
        const { error } = await client.auth.signOut()
        if (error) throw error
        if (!cancelled) applySession(null)
      } catch {
        if (cancelled || !currentToken.current) return
        setSigningOut(false)
        setMessage('Could not sign out. Please try again.')
      }
    }
    void finishSignOut()
    return () => { cancelled = true }
  }, [signingOut, applySession])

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
    const { data: sub } = client.auth.onAuthStateChange((event, sessionValue) => {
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

  useEffect(() => {
    if (!session || !holdLogin) return
    const motionDisabled = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (motionDisabled) {
      setHoldLogin(false)
      return
    }
    setLeavingLogin(true)
    const timer = window.setTimeout(() => {
      setHoldLogin(false)
      setLeavingLogin(false)
    }, EXIT_DURATION)
    return () => window.clearTimeout(timer)
  }, [session, holdLogin])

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

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || busy) return
    setSigningOut(false)
    setBusy(true)
    setShake(false)
    setMessage('')
    setHoldLogin(true)
    try {
      const { data: signInData, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) throw error
      // The Auth listener normally supplies the session. Handle a late listener as well.
      if (signInData.session && currentToken.current !== signInData.session.access_token) {
        applySession(signInData.session)
      }
    } catch (error) {
      setHoldLogin(false)
      setMessage(error instanceof Error ? error.message : 'Could not sign in. Please try again.')
      setShake(true)
    } finally {
      setPassword('')
      setBusy(false)
    }
  }

  if (!url || !key) return <div className={`${styles.center} ${manrope.className}`}>
    Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in admin/.env.local, then restart Next.js.
  </div>
  if (!ready) return <div className={`${styles.center} ${manrope.className}`} role="status">
    {reconnecting ? 'Connection interrupted. Reconnecting to THi Dashboard…' : 'Loading THi Dashboard…'}
  </div>
  if (!session || holdLogin) return (
    <main className={`${styles.loginPage} ${leavingLogin ? styles.screenLeaving : signingOut ? styles.loginEnter : ''} ${manrope.className}`}>
      <Image src={imageAssets.loginBackground} alt="" fill priority sizes="100vw" className={styles.backgroundImage} />
      <div className={styles.backgroundShade} aria-hidden="true" />
      <div className={styles.loginContent}>
        <form onSubmit={signIn} className={`${styles.signin} ${shake ? styles.shake : ''}`}
          onAnimationEnd={event => { if (event.target === event.currentTarget) setShake(false) }}>
          <h1>Welcome back</h1>
          <p className={styles.description}>Sign in to your THi sales dashboard</p>

          <label htmlFor="thi-email">Email address</label>
          <div className={styles.inputWrap}>
            <Mail size={18} aria-hidden="true" />
            <input id="thi-email" type="email" autoComplete="username" value={email}
              onChange={event => setEmail(event.target.value)} placeholder="Enter Email Adress" required disabled={busy} />
          </div>

          <label htmlFor="thi-password">Password</label>
          <div className={styles.inputWrap}>
            <LockKeyhole size={18} aria-hidden="true" />
            <input id="thi-password" type={showPassword ? 'text' : 'password'}
              autoComplete="current-password" value={password} placeholder="Enter your password"
              onChange={event => setPassword(event.target.value)} required disabled={busy} />
            <button type="button" className={styles.showPassword} disabled={busy}
              onClick={() => setShowPassword(value => !value)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}>
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>

          {message && <div role="alert" className={styles.error}>{message}</div>}
          <button type="submit" className={styles.submit} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
            {!busy && <ArrowRight size={18} aria-hidden="true" />}
          </button>
          <small className={styles.cardFooter}>Authorized THi team members only</small>
        </form>
      </div>
    </main>
  )

  function signOut() {
    if (!supabase || signingOut) return
    setSigningOut(true)
    setMessage('')
  }

  return (
    <div ref={dashboardScreen} className={`${manrope.className} ${signingOut ? styles.screenLeaving : styles.dashboardEnter}`} inert={signingOut}>
      <DashboardStep2 liveData={data} isLoading={loading} range={range} onRangeChange={changeRange}
        accessToken={session.access_token} onSent={() => void refresh(session.access_token, range)}
        onRefresh={() => void refresh(session.access_token, range)}
        onSignOut={signOut} onSessionExpired={onSessionExpired} statusMessage={message} />
    </div>
  )
}
