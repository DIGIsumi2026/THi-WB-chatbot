'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, MessageCircle, Search, Send } from 'lucide-react'
import styles from './LiveInbox.module.css'

export type InboxItem = {
  customer_id: string
  inquiry_id: string
  display_name: string | null
  phone: string | null
  status: string
  product_interest: string | null
  last_message: string | null
  last_message_at: string
  unread_count: number
}
type ChatMessage = {
  id: string
  body: string
  direction: string
  source: string
  media_type: string | null
  whatsapp_at: string | null
  observed_at: string
  delivery_status: string
}

async function readResponse<T>(response: Response): Promise<T> {
  const result: unknown = await response.json()
  if (!response.ok) {
    const problem = result as { error?: string }
    throw new Error(problem.error || 'Request failed')
  }
  return result as T
}

export function useLiveInbox(accessToken: string) {
  const [items, setItems] = useState<InboxItem[]>([])
  const [totalUnread, setTotalUnread] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const request = useRef(0)

  const refresh = useCallback(async () => {
    const id = ++request.current
    try {
      const response = await fetch('/api/inbox', {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
      })
      const result = await readResponse<{ items: InboxItem[]; totalUnread: number }>(response)
      if (request.current === id) {
        setItems(result.items)
        setTotalUnread(result.totalUnread)
        setError('')
      }
    } catch (cause) {
      if (request.current === id) setError(cause instanceof Error ? cause.message : 'Inbox unavailable')
    } finally {
      if (request.current === id) setLoading(false)
    }
  }, [accessToken])

  useEffect(() => {
    void refresh()
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 10000)
    return () => { window.clearInterval(interval); request.current += 1 }
  }, [refresh])

  return { items, totalUnread, error, loading, refresh }
}

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit',
})
const day = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo', day: '2-digit', month: 'short', year: 'numeric',
})

export default function LiveInbox({ accessToken, inbox, onSent }: {
  accessToken: string
  inbox: ReturnType<typeof useLiveInbox>
  onSent: () => void
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [chatError, setChatError] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const sequence = useRef(0)
  const readCursor = useRef<string | null>(null)
  const sendKey = useRef<string | null>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const shouldFollow = useRef(true)
  const selected = inbox.items.find(item => item.customer_id === selectedId)

  const markRead = useCallback(async (customerId: string, last: ChatMessage) => {
    if (readCursor.current === last.id || document.visibilityState !== 'visible') return
    try {
      const response = await fetch(`/api/inbox/${customerId}/read`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: last.id }),
      })
      await readResponse<{ success: boolean }>(response)
      if (selectedId === customerId) readCursor.current = last.id
      void inbox.refresh()
    } catch (cause) {
      if (selectedId === customerId) setChatError(cause instanceof Error ? cause.message : 'Could not mark read')
    }
  }, [accessToken, inbox.refresh, selectedId])

  const loadLatest = useCallback(async (customerId: string, initial: boolean) => {
    const request = ++sequence.current
    if (initial) setLoadingMessages(true)
    try {
      const response = await fetch(`/api/inbox/${customerId}/messages`, {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
      })
      const result = await readResponse<{ messages: ChatMessage[]; hasMore: boolean }>(response)
      if (request !== sequence.current) return
      setMessages(previous => {
        if (initial) return result.messages
        const combined = new Map(previous.map(message => [message.id, message]))
        for (const message of result.messages) combined.set(message.id, message)
        return [...combined.values()].sort((a, b) =>
          a.observed_at.localeCompare(b.observed_at) || a.id.localeCompare(b.id))
      })
      if (initial) setHasMore(result.hasMore)
      setChatError('')
      const newest = result.messages.at(-1)
      if (newest && document.visibilityState === 'visible') void markRead(customerId, newest)
      if (shouldFollow.current) requestAnimationFrame(() => {
        transcript.current?.scrollTo({ top: transcript.current.scrollHeight, behavior: initial ? 'instant' : 'smooth' })
      })
    } catch (cause) {
      if (request === sequence.current) setChatError(cause instanceof Error ? cause.message : 'Could not load chat')
    } finally {
      if (initial && request === sequence.current) setLoadingMessages(false)
    }
  }, [accessToken, markRead])

  useEffect(() => {
    sequence.current += 1
    setMessages([])
    setHasMore(false)
    setChatError('')
    setDraft('')
    sendKey.current = null
    readCursor.current = null
    shouldFollow.current = true
    if (!selectedId) return
    void loadLatest(selectedId, true)
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadLatest(selectedId, false)
    }, 5000)
    return () => { window.clearInterval(interval); sequence.current += 1 }
  }, [selectedId, loadLatest])

  // returning to a backgrounded tab should reveal and acknowledge new messages
  useEffect(() => {
    if (!selectedId) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadLatest(selectedId, false)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [selectedId, loadLatest])

  async function loadOlder() {
    if (!selectedId || !hasMore || loadingOlder || !messages.length) return
    setLoadingOlder(true)
    const request = sequence.current
    const box = transcript.current
    const oldHeight = box?.scrollHeight ?? 0
    const oldest = messages[0]
    const params = new URLSearchParams({ before: oldest.observed_at, beforeId: oldest.id })
    try {
      const response = await fetch(`/api/inbox/${selectedId}/messages?${params}`, {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
      })
      const result = await readResponse<{ messages: ChatMessage[]; hasMore: boolean }>(response)
      if (request !== sequence.current) return
      setMessages(previous => {
        const combined = new Map(previous.map(message => [message.id, message]))
        for (const message of result.messages) combined.set(message.id, message)
        return [...combined.values()].sort((a, b) =>
          a.observed_at.localeCompare(b.observed_at) || a.id.localeCompare(b.id))
      })
      setHasMore(result.hasMore)
      shouldFollow.current = false
      requestAnimationFrame(() => { if (box) box.scrollTop += box.scrollHeight - oldHeight })
    } catch (cause) {
      setChatError(cause instanceof Error ? cause.message : 'Could not load older messages')
    } finally { setLoadingOlder(false) }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = draft.trim()
    if (!selected || selected.status === 'bot_active' || selected.status === 'resolved' || !text || sending) return
    sendKey.current ??= crypto.randomUUID()
    setSending(true)
    setChatError('')
    try {
      const response = await fetch(`/api/conversations/${selected.inquiry_id}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, idempotencyKey: sendKey.current }),
      })
      const result = await readResponse<{ success?: boolean; error?: string }>(response)
      if (!result.success) throw new Error(result.error || 'Could not send message')
      sendKey.current = null
      setDraft('')
      shouldFollow.current = true
      await loadLatest(selected.customer_id, false)
      void inbox.refresh()
      onSent()
    } catch (cause) {
      setChatError(cause instanceof Error ? cause.message : 'Reply status unknown. Refresh before trying again.')
    } finally { setSending(false) }
  }

  const rows = inbox.items.filter(item =>
    `${item.display_name || ''} ${item.phone || ''}`.toLowerCase().includes(filter.trim().toLowerCase()))

  return (
    <section className={styles.inbox} aria-label="Live Inbox">
      <aside className={`${styles.contacts} ${selectedId ? styles.mobileHidden : ''}`}>
        <div className={styles.contactsHeader}>
          <h2>Live Inbox</h2>
          <small>{inbox.totalUnread ? `${inbox.totalUnread} unread messages` : 'All caught up'}</small>
        </div>
        <label className={styles.search}><Search size={17} aria-hidden="true" />
          <span className={styles.srOnly}>Find a customer</span>
          <input value={filter} onChange={event => setFilter(event.target.value)} placeholder="Search customers or phone" />
        </label>
        <div className={styles.contactList}>
          {rows.map(item => <button type="button" key={item.customer_id}
            className={`${styles.contact} ${selectedId === item.customer_id ? styles.active : ''}`}
            onClick={() => setSelectedId(item.customer_id)} aria-label={`Open ${item.display_name || item.phone || 'customer'}${item.unread_count ? `, ${item.unread_count} unread` : ''}`}>
            <span className={styles.avatar}>{(item.display_name || item.phone || 'C').slice(0, 1).toUpperCase()}</span>
            <span className={styles.contactText}>
              <strong>{item.display_name || item.phone || 'Customer'}</strong>
              <small>{item.last_message || 'No messages yet'}</small>
            </span>
            <span className={styles.contactMeta}>
              <time>{item.last_message_at ? clock.format(new Date(item.last_message_at)) : ''}</time>
              {item.unread_count > 0 && <b className={styles.badge}>{item.unread_count > 99 ? '99+' : item.unread_count}</b>}
            </span>
          </button>)}
          {inbox.loading && !rows.length && <p className={styles.listNote}>Loading chats…</p>}
          {!inbox.loading && !rows.length && <p className={styles.listNote}>No conversations found.</p>}
          {inbox.error && <p className={styles.error} role="alert">{inbox.error} <button type="button" onClick={() => void inbox.refresh()}>Retry</button></p>}
        </div>
      </aside>

      <div className={`${styles.chat} ${!selectedId ? styles.mobileHidden : ''}`}>
        {!selected ? <div className={styles.empty}>
          <MessageCircle size={38} /><h2>Choose a customer</h2>
          <p>Messages sent from the sales phone and this dashboard appear in the same conversation.</p>
        </div> : <>
          <header className={styles.chatHeader}>
            <button type="button" className={styles.back} aria-label="Back to customers" onClick={() => setSelectedId(null)}><ArrowLeft size={21} /></button>
            <span className={styles.avatar}>{(selected.display_name || selected.phone || 'C').slice(0,1).toUpperCase()}</span>
            <div className={styles.chatIdentity}><strong>{selected.display_name || 'Customer'}</strong>
              <small>{selected.phone || 'Number unavailable'} · {selected.status.replaceAll('_',' ')}</small></div>
            {selected.product_interest && <span className={styles.interest} title={selected.product_interest}>{selected.product_interest}</span>}
          </header>
          <div className={styles.transcript} ref={transcript} role="log" aria-live="polite"
            aria-label="Customer messages" onScroll={event => {
              const box = event.currentTarget
              shouldFollow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80
            }}>
            {hasMore && <button type="button" className={styles.loadMore} disabled={loadingOlder} onClick={() => void loadOlder()}>
              {loadingOlder ? 'Loading…' : 'Load older messages'}
            </button>}
            {loadingMessages && <p className={styles.listNote}>Loading messages…</p>}
            {!loadingMessages && messages.length === 0 && <p className={styles.listNote}>No messages recorded yet.</p>}
            {messages.map((message, index) => {
              const previous = messages[index - 1]
              const date = day.format(new Date(message.whatsapp_at || message.observed_at))
              const previousDate = previous && day.format(new Date(previous.whatsapp_at || previous.observed_at))
              return <div key={message.id}>
                {date !== previousDate && <div className={styles.dayLabel}>{date}</div>}
                <div className={`${styles.bubble} ${message.direction === 'outbound' ? styles.outbound : styles.inbound}`}>
                  <span>{message.body || (message.media_type ? '[Media message]' : 'Message')}</span>
                  <small>{message.direction === 'inbound' ? 'Customer' : message.source === 'bot' ? 'Bot' : message.source === 'manual_phone' ? 'Sales · phone' : message.source === 'manual_dashboard' ? 'Sales · dashboard' : 'Outgoing'} · {clock.format(new Date(message.whatsapp_at || message.observed_at))}</small>
                </div>
              </div>
            })}
          </div>
          <form className={styles.composer} onSubmit={send}>
            <label className={styles.srOnly} htmlFor="thi-inbox-draft">Reply to customer</label>
            <input id="thi-inbox-draft" value={draft} maxLength={3000}
              onChange={event => { setDraft(event.target.value); sendKey.current = null; setChatError('') }}
              disabled={sending || selected.status === 'bot_active' || selected.status === 'resolved'}
              placeholder={selected.status === 'bot_active' ? 'Customer is using /bot' : selected.status === 'resolved' ? 'This inquiry is resolved' : 'Type a text reply…'} />
            <button type="submit" disabled={sending || !draft.trim() || selected.status === 'bot_active' || selected.status === 'resolved'}>
              <Send size={17} /> {sending ? 'Sending…' : 'Send'}
            </button>
          </form>
          {chatError && <p className={styles.error} role="alert">{chatError} <button type="button" onClick={() => void loadLatest(selected.customer_id, false)}>Refresh chat</button></p>}
          <p className={styles.notice}>Text only. Sent replies also appear in the linked WhatsApp chat.</p>
        </>}
      </div>
    </section>
  )
}
