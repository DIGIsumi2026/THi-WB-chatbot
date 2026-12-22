'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Activity, Bot, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert,
  FlaskConical, History, MessageSquareText, RefreshCw, Wifi, WifiOff } from 'lucide-react'
import styles from './BotSettingsPage.module.css'

type Health = {
  status: 'online' | 'offline' | 'connecting' | 'unknown'
  last_connected_at: string | null
  last_event_at: string | null
  last_error: string | null
}
type HumanMessage = {
  id: string; customerId: string; customerName: string | null; phone: string | null
  body: string; receivedAt: string; replyBody: string | null; replyAt: string | null
  replySource: 'manual_phone' | 'manual_dashboard' | null
}
type LoginEvent = {
  id: string; created_at: string; action: 'login' | 'logout'
  display_name: string | null; email: string | null; role: string
}
type Snapshot = {
  health: Health | null
  sessions: { active: number; humanPending: number; lastActivity: string | null }
  auditAvailable: boolean
  loginHistory: LoginEvent[]
  humanMessages: HumanMessage[]
}
type Diagnostic = {
  found: boolean; phone: string; name?: string | null; mode?: string
  activeNow?: boolean; expiresAt?: string | null
  lastBotMessageAt?: string | null; lastCustomerMessageAt?: string | null
}

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo', day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit',
})
const historySlide = {
  enter: (direction: number) => ({ x: direction * 100 + '%' }),
  center: { x: '0%' },
  exit: (direction: number) => ({ x: direction * -100 + '%' }),
}
function dateTime(value: string | null | undefined) {
  if (!value || Number.isNaN(Date.parse(value))) return 'No record'
  return `${dateFormat.format(new Date(value))} SL`
}

async function jsonResponse<T>(response: Response): Promise<T> {
  const body: unknown = await response.json()
  if (!response.ok) throw new Error((body as { error?: string })?.error || 'Request failed')
  return body as T
}

export default function BotSettingsPage({ accessToken, refreshSignal }: {
  accessToken: string; refreshSignal: number
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [phone, setPhone] = useState('')
  const [diagnostic, setDiagnostic] = useState<Diagnostic | null>(null)
  const [diagnosticError, setDiagnosticError] = useState('')
  const [checking, setChecking] = useState(false)
  const [messagePage, setMessagePage] = useState(0)
  const [direction, setDirection] = useState(0)
  const sliding = useRef(false)
  const reducedMotion = useReducedMotion()

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/bot-settings', {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store', signal,
      })
      const result = await jsonResponse<Snapshot>(response)
      if (!signal?.aborted) {
        if (!result.humanMessages.length) sliding.current = false
        setSnapshot(result)
        setError('')
      }
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'Could not load bot settings.')
    } finally { if (!signal?.aborted) setLoading(false) }
  }, [accessToken])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    void load(controller.signal)
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(controller.signal)
    }, 15_000)
    return () => { controller.abort(); window.clearInterval(interval) }
  }, [load, refreshSignal])

  async function checkNumber(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (checking) return
    setChecking(true)
    setDiagnostic(null)
    setDiagnosticError('')
    try {
      const response = await fetch('/api/bot-settings', {
        method: 'POST', headers: {
          Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json',
        }, body: JSON.stringify({ phone: phone.trim() }),
      })
      setDiagnostic(await jsonResponse<Diagnostic>(response))
    } catch (cause) {
      setDiagnosticError(cause instanceof Error ? cause.message : 'Could not check this number.')
    } finally { setChecking(false) }
  }

  const health = snapshot?.health
  const healthText = health?.status === 'online' ? 'Online' : health?.status === 'offline' ? 'Offline'
    : health?.status === 'connecting' ? 'Connecting' : 'Unknown'
  const healthAge = health?.last_event_at ? Date.now() - Date.parse(health.last_event_at) : Infinity
  const stale = health?.status === 'online' && healthAge > 5 * 60_000
  const messageCount = snapshot?.humanMessages.length ?? 0
  const totalPages = Math.max(1, Math.ceil(messageCount / 2))
  const page = Math.min(messagePage, totalPages - 1)
  function changeMessagePage(step: number) {
    const next = page + step
    if (sliding.current || next < 0 || next >= totalPages) return
    sliding.current = !reducedMotion
    setDirection(reducedMotion ? 0 : step)
    setMessagePage(next)
  }
  const visibleMessages = snapshot?.humanMessages.slice(page * 2, page * 2 + 2) ?? []
  const panelInitial = reducedMotion ? false : { opacity: 0, y: 14 }
  const panelVisible = { opacity: 1, y: 0 }

  return <div className={styles.page} aria-busy={loading}>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {loading && !snapshot && <p className={styles.loading} role="status">Loading bot diagnostics…</p>}
    {snapshot && <>
      <div className={styles.topGrid}>
        <motion.section className={styles.panel} aria-label="Connection health"
          initial={reducedMotion ? false : { opacity: 0, y: 12 }} animate={panelVisible}
          transition={{ duration: 0.38, ease: 'easeOut' }}>
          <h3>{health?.status === 'online' && !stale ? <Wifi size={20} /> : <WifiOff size={20} />} Connection health</h3>
          <div className={styles.stat}><strong className={health?.status === 'online' && !stale ? styles.good : styles.warn}>
            {stale ? 'Online · record may be stale' : healthText}</strong><small>Last reported state</small></div>
          <dl className={styles.facts}>
            <div><dt>Last connected</dt><dd>{dateTime(health?.last_connected_at)}</dd></div>
            <div><dt>Last event</dt><dd>{dateTime(health?.last_event_at)}</dd></div>
            {health?.last_error && <div><dt>Last error</dt><dd>{health.last_error}</dd></div>}
          </dl>
          <p className={styles.note}>Based on the stored WhatsApp connection record. A recent heartbeat is needed to confirm the process is still running.</p>
        </motion.section>
        <motion.section className={styles.panel} aria-label="Bot status"
          initial={panelInitial} animate={panelVisible} transition={{ duration: 0.45, delay: 0.15 }}>
          <h3><Activity size={20} /> Bot status</h3>
          <div className={styles.statsRow}>
            <div className={styles.stat}><strong>{snapshot.sessions.active}</strong><small>Active /bot sessions</small></div>
            <div className={styles.stat}><strong>{snapshot.sessions.humanPending}</strong><small>Human pending sessions</small></div>
          </div>
          <dl className={styles.facts}>
            <div><dt>Last session activity</dt><dd>{dateTime(snapshot.sessions.lastActivity)}</dd></div>
            <div><dt>Customer commands</dt><dd><code>/bot</code> and <code>/stop</code></dd></div>
          </dl>
          <p className={styles.note}>Active sessions exclude expired entries. These counts do not indicate whether the worker’s BOT_ENABLED setting is on.</p>
        </motion.section>
      </div>

      <motion.section className={styles.panel} aria-label="Testing"
        initial={panelInitial} animate={panelVisible} transition={{ duration: 0.45, delay: 0.23 }}>
        <div className={styles.sectionHead}><h3><FlaskConical size={20} /> Testing</h3></div>
        <p className={styles.note}>Enter a contact number to inspect its recorded bot session. This check does not send WhatsApp messages or change the customer’s state.</p>
        <form className={styles.testForm} onSubmit={checkNumber}>
          <div><input id="bot-test-phone" type="tel" inputMode="tel" value={phone} maxLength={32}
            placeholder="e.g. 0771234567" onChange={event => { setPhone(event.target.value); setDiagnostic(null); setDiagnosticError('') }} />
            <button type="submit" disabled={checking || !phone.trim()}>{checking ? 'Checking…' : 'Check number'}</button></div>
        </form>
        {diagnosticError && <p className={styles.error} role="alert">{diagnosticError}</p>}
        {diagnostic && <div className={styles.result} role="status">
          {diagnostic.found ? <><strong><CheckCircle2 size={17} /> {diagnostic.name || diagnostic.phone}</strong>
            <span>Session: {diagnostic.activeNow ? 'Bot active' : (diagnostic.mode || 'idle').replaceAll('_',' ')}
              {diagnostic.expiresAt ? ` · expires ${dateTime(diagnostic.expiresAt)}` : ''}</span>
            <span>Last customer message: {dateTime(diagnostic.lastCustomerMessageAt)}</span>
            <span>Last recorded bot reply: {dateTime(diagnostic.lastBotMessageAt)}</span>
          </> : <><strong><CircleAlert size={17} /> No customer record</strong>
            <span>No recorded customer matches {diagnostic.phone}. This does not determine whether the number is allowlisted in the bot service.</span></>}
        </div>}
        <p className={styles.note}>For full details check the Live Inbox.</p>
      </motion.section>

      <motion.section className={styles.panel} aria-label="Login history"
        initial={panelInitial} animate={panelVisible} transition={{ duration: 0.45, delay: 0.31 }}>
        <div className={styles.sectionHead}><h3><History size={20} /> Login history</h3>
          <span>Recent login and logout events</span></div>
        {snapshot.loginHistory.length ? <div className={styles.tableScroll}>
          <table className={styles.loginTable}>
            <thead><tr><th scope="col">User</th><th scope="col">Role</th>
              <th scope="col">Date &amp; time (SL)</th><th scope="col">Status</th></tr></thead>
            <tbody>{snapshot.loginHistory.map(event => <tr key={event.id}>
              <td><strong>{event.display_name || event.email || 'Staff member'}</strong>
                {event.display_name && event.email && <small>{event.email}</small>}</td>
              <td>{event.role.charAt(0).toUpperCase() + event.role.slice(1)}</td>
              <td>{dateTime(event.created_at)}</td>
              <td><span className={event.action === 'login' ? styles.loggedIn : styles.loggedOut}>
                {event.action === 'login' ? 'Logged in' : 'Logged out'}</span></td>
            </tr>)}</tbody>
          </table>
        </div> : <p className={styles.empty}>{snapshot.auditAvailable
          ? 'No staff login or logout events are available yet. Check that database audit logging is enabled.'
          : 'Auth audit records are unavailable. Enable database audit logging in Supabase Auth settings.'}</p>}
        <p className={styles.note}>Shows recorded Auth events for staff accounts. The role is the user’s current role, and a logout event does not cover an expired session.</p>
      </motion.section>

      <motion.section className={styles.panel} aria-label="Human sales activity history"
        initial={panelInitial} animate={panelVisible} transition={{ duration: 0.45, delay: 0.39 }}>
        <div className={styles.sectionHead}><h3><MessageSquareText size={20} /> Activity history</h3>
          <span>Latest human sales messages </span></div>
        {messageCount ? <div className={styles.carousel}>
          <button type="button" className={styles.navButton} disabled={page === 0}
            aria-label="Previous messages" onClick={() => changeMessagePage(-1)}>
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <motion.div className={styles.historyViewport} aria-live="polite" layout={reducedMotion ? false : 'size'}
            transition={{ layout: { duration: 0.24, ease: 'easeOut' } }}>
            <AnimatePresence initial={false} custom={reducedMotion ? 0 : direction}>
              <motion.div key={page} className={styles.messageGrid} custom={reducedMotion ? 0 : direction}
                variants={historySlide} initial="enter" animate="center" exit="exit"
                transition={{ duration: reducedMotion ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
                onAnimationComplete={variant => { if (variant === 'center') sliding.current = false }}>
            {visibleMessages.map(message => <article key={message.id} className={styles.message}>
              <div className={styles.messageMeta}><strong>{message.customerName || message.phone || 'Customer'}
                {message.customerName && message.phone && <small className={styles.contactNumber}>{message.phone}</small>}</strong>
                <small>{dateTime(message.receivedAt)}</small></div>
              <p className={styles.bubble}><span>Customer</span>{message.body}</p>
              {message.replyBody ? <p className={`${styles.bubble} ${styles.salesBubble}`}>
                <span>{message.replySource === 'manual_phone' ? 'Sales · phone' : 'Sales · dashboard'}
                  {message.replyAt && ` · ${dateTime(message.replyAt)}`}</span>{message.replyBody}</p>
                : <p className={styles.waitingReply}>No recorded sales reply for this message.</p>}
            </article>)}
              </motion.div>
            </AnimatePresence>
          </motion.div>
          <button type="button" className={styles.navButton} disabled={page >= totalPages - 1}
            aria-label="Next messages" onClick={() => changeMessagePage(1)}>
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </div> : <p className={styles.empty}>No human-directed customer messages have been recorded yet.</p>}
        {messageCount > 0 && <p className={styles.pageCount}>Showing {page * 2 + 1}–{Math.min((page + 1) * 2, messageCount)} of {messageCount} customers</p>}
      </motion.section>
    </>}
  </div>
}
