'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Activity, Bot, CheckCircle2, CircleAlert, Clock3, FlaskConical, History,
  MessageSquareText, RefreshCw, Wifi, WifiOff } from 'lucide-react'
import styles from './BotSettingsPage.module.css'

type Health = {
  status: 'online' | 'offline' | 'connecting' | 'unknown'
  last_connected_at: string | null
  last_event_at: string | null
  last_error: string | null
}
type Message = { id: string; body: string; observed_at: string; display_name: string | null; phone: string | null }
type Event = Message & { source: string; direction: string }
type Snapshot = {
  health: Health | null
  sessions: { active: number; humanPending: number; lastActivity: string | null }
  messages: Message[]
  activity: Event[]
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

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/bot-settings', {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store', signal,
      })
      const result = await jsonResponse<Snapshot>(response)
      if (!signal?.aborted) { setSnapshot(result); setError('') }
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

  return <div className={styles.page} aria-busy={loading}>
    <div className={styles.intro}>
      <div><h2><Bot size={23} /> Bot &amp; Settings</h2>
        <p>Connection records, customer bot sessions and actual messages · Sri Lanka time</p></div>
      <button type="button" onClick={() => { setLoading(true); void load() }} disabled={loading}>
        <RefreshCw size={16} /> Refresh
      </button>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {loading && !snapshot && <p className={styles.loading} role="status">Loading bot diagnostics…</p>}
    {snapshot && <>
      <div className={styles.topGrid}>
        <section className={styles.panel} aria-label="Connection health">
          <h3>{health?.status === 'online' && !stale ? <Wifi size={20} /> : <WifiOff size={20} />} Connection health</h3>
          <div className={styles.stat}><strong className={health?.status === 'online' && !stale ? styles.good : styles.warn}>
            {stale ? 'Online · record may be stale' : healthText}</strong><small>Last reported state</small></div>
          <dl className={styles.facts}>
            <div><dt>Last connected</dt><dd>{dateTime(health?.last_connected_at)}</dd></div>
            <div><dt>Last event</dt><dd>{dateTime(health?.last_event_at)}</dd></div>
            {health?.last_error && <div><dt>Last error</dt><dd>{health.last_error}</dd></div>}
          </dl>
          <p className={styles.note}>Based on the stored WhatsApp connection record. A recent heartbeat is needed to confirm the process is still running.</p>
        </section>
        <section className={styles.panel} aria-label="Bot status">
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
        </section>
      </div>

      <section className={styles.panel} aria-label="Bot messages">
        <div className={styles.sectionHead}><h3><MessageSquareText size={20} /> Messages</h3><span>Most recent recorded bot replies</span></div>
        {snapshot.messages.length ? <div className={styles.messageGrid}>
          {snapshot.messages.map(message => <article key={message.id} className={styles.message}>
            <p>{message.body || 'Media or empty message'}</p>
            <small>{message.display_name || message.phone || 'Customer'} · {dateTime(message.observed_at)}</small>
          </article>)}
        </div> : <p className={styles.empty}>No recorded bot replies yet.</p>}
        <p className={styles.note}>Reply text currently comes from the Node bot. Editing it here would not change the running bot until that service reads dashboard settings.</p>
      </section>

      <section className={styles.panel} aria-label="Testing">
        <div className={styles.sectionHead}><h3><FlaskConical size={20} /> Testing</h3><span>Read-only customer diagnostic</span></div>
        <p className={styles.note}>Enter a contact number to inspect its recorded bot session. This check does not send WhatsApp messages or change the customer’s state.</p>
        <form className={styles.testForm} onSubmit={checkNumber}>
          <label htmlFor="bot-test-phone">Contact number</label>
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
        <p className={styles.note}>For an actual send test, use an allowlisted phone to send <code>/bot</code> and then <code>/stop</code>; check the Live Inbox and the activity below.</p>
      </section>

      <section className={styles.panel} aria-label="Activity history">
        <div className={styles.sectionHead}><h3><History size={20} /> Activity history</h3><span>Latest 30 recorded bot commands and replies</span></div>
        {snapshot.activity.length ? <ol className={styles.timeline}>
          {snapshot.activity.map(event => <li key={event.id}>
            <span className={styles.eventIcon}>{event.direction === 'outbound' ? <Bot size={16} /> : <Clock3 size={16} />}</span>
            <div><strong>{event.direction === 'outbound' ? 'Bot reply sent' : `${event.body.trim().toLowerCase()} received`}</strong>
              <small>{event.display_name || event.phone || 'Customer'} · {dateTime(event.observed_at)}</small>
              {event.direction === 'outbound' && <p>{event.body || 'Media or empty message'}</p>}</div>
          </li>)}
        </ol> : <p className={styles.empty}>No bot activity has been recorded yet.</p>}
      </section>
    </>}
  </div>
}
