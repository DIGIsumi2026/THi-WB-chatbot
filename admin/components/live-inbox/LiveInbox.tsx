'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowLeft, LoaderCircle, MessageCircle, Search, SendHorizontal } from 'lucide-react'
import { motion, useAnimate, useReducedMotion } from 'motion/react'
import { DashboardRequestError, getDashboardJson, isConnectionFailure } from '../../app/lib/request-retry'
import styles from './LiveInbox.module.css'
import EmojiPicker from '../emoji-picker/EmojiPicker'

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
  pending_requested_at: string | null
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

export function useLiveInbox(accessToken: string, onSessionExpired?: (token: string) => void) {
  const [items, setItems] = useState<InboxItem[]>([])
  const [totalUnread, setTotalUnread] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const request = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    if (request.current) return
    const controller = new AbortController()
    const { signal } = controller
    request.current = controller
    try {
      const result = await getDashboardJson<{ items: InboxItem[]; totalUnread: number }>('/api/inbox', accessToken, signal)
      if (!signal.aborted) {
        setItems(result.items)
        setTotalUnread(result.totalUnread)
        setError('')
      }
    } catch (cause) {
      if (signal.aborted) return
      if (cause instanceof DashboardRequestError && (cause.status === 401 || cause.status === 403)) {
        setItems([])
        setTotalUnread(0)
        if (cause.status === 401) onSessionExpired?.(accessToken)
      }
      setError(isConnectionFailure(cause) ? 'Inbox connection interrupted. Retrying on the next refresh.' :
        cause instanceof DashboardRequestError ? cause.message : 'Inbox unavailable')
    } finally {
      if (request.current === controller) {
        request.current = null
        setLoading(false)
      }
    }
  }, [accessToken, onSessionExpired])

  useEffect(() => {
    void refresh()
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 10000)
    const onOnline = () => { void refresh() }
    window.addEventListener('online', onOnline)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('online', onOnline)
      request.current?.abort()
      request.current = null
    }
  }, [refresh])

  return { items, totalUnread, error, loading, refresh }
}

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit',
})
const day = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo', day: '2-digit', month: 'short', year: 'numeric',
})
// apply the starting keyframe during the stagger without retaining animation styles
const contactEntrance = { duration: 200, easing: 'ease-out', fill: 'backwards' } as const
const bubbleEntrance = { type: 'spring', visualDuration: 0.24, bounce: 0 } as const

export default function LiveInbox({ accessToken, inbox, nowMs, targetCustomer, onSent }: {
  accessToken: string
  inbox: ReturnType<typeof useLiveInbox>
  nowMs: number | null
  targetCustomer: InboxItem | null
  onSent: () => void
}) {
  const [selectedId, setSelectedId] = useState<string | null>(targetCustomer?.customer_id ?? null)
  const [filter, setFilter] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [chatError, setChatError] = useState('')
  const [draft, setDraft] = useState('')
  const draftInput = useRef<HTMLInputElement>(null)
  const [sending, setSending] = useState(false)
  const [showLatest, setShowLatest] = useState(false)
  const sequence = useRef(0)
  const latestFetch = useRef<AbortController | null>(null)
  const readCursor = useRef<string | null>(null)
  const sendKey = useRef<string | null>(null)
  const reducedMotion = useReducedMotion()
  const contactList = useRef<HTMLDivElement>(null)
  const [transcript, animateMessage] = useAnimate<HTMLDivElement>()
  const seenContacts = useRef<Set<string> | null>(null)
  const unreadContacts = useRef(new Set<string>())
  const seenMessages = useRef<Set<string> | null>(null)
  const arrivingMessages = useRef(new Set<string>())
  const shouldFollow = useRef(true)
  const scrollOnLoad = useRef(false)
  const lastMessageId = useRef<string | undefined>(undefined)
  const sentReply = useRef<{
    customerId: string; text: string; knownIds: Set<string>; confirmed: boolean; expiresAt: number
  } | null>(null)
  // Keep a direct link available when the selected customer is outside the inbox's recent list.
  const contacts = useMemo(() => targetCustomer && !inbox.items.some(item => item.customer_id === targetCustomer.customer_id)
    ? [targetCustomer, ...inbox.items] : inbox.items, [inbox.items, targetCustomer])
  const selected = contacts.find(item => item.customer_id === selectedId)
  const contactOrder = contacts.map(item => item.customer_id).join(',')

  useEffect(() => {
    if (targetCustomer) {
      setFilter('')
      setSelectedId(targetCustomer.customer_id)
    }
  }, [targetCustomer])

  useLayoutEffect(() => {
    const list = contactList.current
    if (!list || (inbox.loading && !inbox.items.length)) return
    const initial = seenContacts.current === null
    const seen = seenContacts.current ?? new Set<string>()
    const unread = new Set(contacts.filter(item => item.unread_count > 0).map(item => item.customer_id))

    if (!reducedMotion) {
      const viewport = list.getBoundingClientRect()
      list.querySelectorAll<HTMLButtonElement>('[data-contact-id]').forEach((row, index) => {
        const id = row.dataset.contactId ?? ''
        const newContact = !seen.has(id)
        const newBadge = unread.has(id) && !unreadContacts.current.has(id)
        if ((!newContact && !newBadge) || !viewport.height) return
        const bounds = row.getBoundingClientRect()
        if (bounds.bottom <= viewport.top || bounds.top >= viewport.bottom) return

        const delay = initial ? Math.min(index * 30, 180) : 0
        if (newContact) {
          row.animate?.(
            [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
            { ...contactEntrance, delay },
          )
        }
        const badge = newBadge && row.querySelector<HTMLElement>('[data-unread-badge]')
        if (badge) {
          badge.animate?.(
            [{ transform: 'scale(.88)' }, { transform: 'scale(1.08)' }, { transform: 'none' }],
            { ...contactEntrance, delay },
          )
        }
      })
    }

    for (const item of contacts) seen.add(item.customer_id)
    seenContacts.current = seen
    unreadContacts.current = unread
  }, [contacts, inbox.loading, reducedMotion])

  const updateScrollState = useCallback((box: HTMLDivElement) => {
    shouldFollow.current = box.scrollHeight - box.scrollTop - box.clientHeight <= 8
    setShowLatest(!shouldFollow.current)
  }, [])

  const scrollToLatest = useCallback((instant: boolean) => {
    const box = transcript.current
    if (!box) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    box.scrollTo({ top: box.scrollHeight, behavior: instant || reducedMotion ? 'instant' : 'smooth' })
    updateScrollState(box)
  }, [updateScrollState])

  useLayoutEffect(() => {
    const box = transcript.current
    if (!box) return
    const newestId = messages.at(-1)?.id
    const newTail = newestId !== undefined && newestId !== lastMessageId.current
    lastMessageId.current = newestId
    const initial = scrollOnLoad.current
    scrollOnLoad.current = false
    const reply = sentReply.current
    const replyExpired = reply !== null && performance.now() > reply.expiresAt
    // chat history exposes database IDs, so match this reply against new dashboard messages with the sent text
    const matchingReply = reply !== null && !replyExpired && reply.customerId === selectedId ? messages.find(message =>
      !reply.knownIds.has(message.id) && message.direction === 'outbound' &&
      message.source === 'manual_dashboard' && message.body === reply.text) : undefined
    const replyAppeared = Boolean(reply?.confirmed && matchingReply)
    if (replyAppeared || replyExpired) sentReply.current = null

    const arrivals = arrivingMessages.current
    if (!reducedMotion && (arrivals.size || replyAppeared)) {
      for (const bubble of box.querySelectorAll<HTMLElement>('[data-message-id]')) {
        const id = bubble.dataset.messageId
        if (!id || (id === matchingReply?.id ? !replyAppeared : !arrivals.has(id))) continue
        const x = bubble.dataset.outbound === 'true' ? 10 : -10
        void animateMessage(bubble, { x: [x, 0], y: [4, 0], opacity: [0, 1], scale: [0.97, 1] }, bubbleEntrance)
      }
    }
    arrivals.clear()

    if (initial || replyAppeared || (newTail && shouldFollow.current)) scrollToLatest(initial)
    else updateScrollState(box)
  }, [messages, selectedId, scrollToLatest, updateScrollState, transcript, animateMessage, reducedMotion])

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
    if (latestFetch.current) return
    const controller = new AbortController()
    latestFetch.current = controller
    const request = ++sequence.current
    if (initial) setLoadingMessages(true)
    try {
      const result = await getDashboardJson<{ messages: ChatMessage[]; hasMore: boolean }>(
        `/api/inbox/${customerId}/messages`, accessToken, controller.signal,
      )
      if (request !== sequence.current) return
      const seen = seenMessages.current ?? new Set<string>()
      for (const message of result.messages) {
        if (seenMessages.current && !initial && !seen.has(message.id)) arrivingMessages.current.add(message.id)
        seen.add(message.id)
      }
      seenMessages.current = seen
      setMessages(previous => {
        if (initial) return result.messages
        const combined = new Map(previous.map(message => [message.id, message]))
        for (const message of result.messages) combined.set(message.id, message)
        return [...combined.values()].sort((a, b) =>
          a.observed_at.localeCompare(b.observed_at) || a.id.localeCompare(b.id))
      })
      if (initial) {
        scrollOnLoad.current = true
        setHasMore(result.hasMore)
      }
      setChatError('')
      const newest = result.messages.at(-1)
      if (newest && document.visibilityState === 'visible') void markRead(customerId, newest)
    } catch (cause) {
      if (!controller.signal.aborted && request === sequence.current) {
        setChatError(isConnectionFailure(cause) ? 'Chat connection interrupted. Retrying on the next refresh.' :
          cause instanceof Error ? cause.message : 'Could not load chat')
      }
    } finally {
      if (latestFetch.current === controller) latestFetch.current = null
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
    seenMessages.current = null
    arrivingMessages.current.clear()
    scrollOnLoad.current = false
    lastMessageId.current = undefined
    sentReply.current = null
    setShowLatest(false)
    if (!selectedId) return
    void loadLatest(selectedId, true)
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadLatest(selectedId, false)
    }, 5000)
    return () => {
      window.clearInterval(interval)
      latestFetch.current?.abort()
      latestFetch.current = null
      sequence.current += 1
    }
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
      for (const message of result.messages) seenMessages.current?.add(message.id)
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
    const reply = {
      customerId: selected.customer_id, text, knownIds: new Set(messages.map(message => message.id)),
      confirmed: false, expiresAt: performance.now() + 30_000,
    }
    sentReply.current = reply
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
      reply.confirmed = true
      reply.expiresAt = performance.now() + 30_000
      await loadLatest(selected.customer_id, false)
      void inbox.refresh()
      onSent()
    } catch (cause) {
      if (sentReply.current === reply) sentReply.current = null
      setChatError(cause instanceof Error ? cause.message : 'Reply status unknown. Refresh before trying again.')
    } finally { setSending(false) }
  }

  const rows = contacts.filter(item =>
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
        <motion.div ref={contactList} layoutScroll className={styles.contactList} tabIndex={0} role="region" aria-label="Customer conversations">
          {rows.map(item => {
            const pendingSince = item.pending_requested_at ? Date.parse(item.pending_requested_at) : NaN
            const urgent = nowMs !== null && Number.isFinite(pendingSince) && nowMs - pendingSince > 15 * 60_000 &&
              (item.status === 'new' || item.status === 'pending' || item.status === 'assigned')
            return <motion.div key={item.customer_id} layout={reducedMotion ? false : 'position'} layoutDependency={contactOrder}
              transition={{ layout: bubbleEntrance }}>
              <button type="button" data-contact-id={item.customer_id}
                className={`${styles.contact} ${selectedId === item.customer_id ? styles.active : ''} ${urgent ? styles.urgent : ''}`}
                onClick={() => setSelectedId(item.customer_id)}
                aria-label={`Open ${item.display_name || item.phone || 'customer'}${urgent ? ', urgent: human reply waiting more than 15 minutes' : ''}${item.unread_count ? `, ${item.unread_count} unread` : ''}`}>
                <span className={styles.avatar}>{(item.display_name || item.phone || 'C').slice(0, 1).toUpperCase()}</span>
                <span className={styles.contactText}>
                  <strong>{item.display_name || item.phone || 'Customer'}</strong>
                  <small>{item.last_message || 'No messages yet'}</small>
                </span>
                <span className={styles.contactMeta}>
                  <time>{item.last_message_at ? clock.format(new Date(item.last_message_at)) : ''}</time>
                  {item.unread_count > 0 && <b className={styles.badge} data-unread-badge>{item.unread_count > 99 ? '99+' : item.unread_count}</b>}
                </span>
              </button>
            </motion.div>
          })}
          {inbox.loading && !rows.length && <p className={styles.listNote}>Loading chats…</p>}
          {!inbox.loading && !rows.length && <p className={styles.listNote}>No conversations found.</p>}
        </motion.div>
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
          <div className={styles.transcriptPane}>
            <div className={styles.transcript} ref={transcript} role="log" aria-live="polite" tabIndex={0}
              aria-label="Customer messages" onScroll={event => updateScrollState(event.currentTarget)}>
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
                  <div data-message-id={message.id} data-outbound={message.direction === 'outbound'}
                    className={`${styles.bubble} ${message.direction === 'outbound' ? styles.outbound : styles.inbound}`}>
                    <span>{message.body || (message.media_type ? '[Media message]' : 'Message')}</span>
                    <small>{message.direction === 'inbound' ? 'Customer' : message.source === 'bot' ? 'Bot' : message.source === 'manual_phone' ? 'Sales · phone' : message.source === 'manual_dashboard' ? 'Sales · dashboard' : 'Outgoing'} · {clock.format(new Date(message.whatsapp_at || message.observed_at))}</small>
                  </div>
                </div>
              })}
            </div>
            {showLatest && <button type="button" className={styles.jumpToLatest} aria-label="Scroll to latest message"
              title="Scroll to latest message" onClick={() => {
                transcript.current?.focus({ preventScroll: true })
                scrollToLatest(false)
              }}><ArrowDown size={19} aria-hidden="true" /></button>}
          </div>
          <form className={styles.composer} onSubmit={send}>
            <label className={styles.srOnly} htmlFor="thi-inbox-draft">Reply to customer</label>
            <EmojiPicker key={selected.customer_id + String(sending || selected.status === 'bot_active' || selected.status === 'resolved')}
              inputRef={draftInput} draft={draft} disabled={sending || selected.status === 'bot_active' || selected.status === 'resolved'}
              onChange={value => { setDraft(value); sendKey.current = null; setChatError('') }} />
            <input ref={draftInput} id="thi-inbox-draft" value={draft} maxLength={3000}
              onChange={event => { setDraft(event.target.value); sendKey.current = null; setChatError('') }}
              disabled={sending || selected.status === 'bot_active' || selected.status === 'resolved'}
              placeholder={selected.status === 'bot_active' ? 'Customer is using /bot' : selected.status === 'resolved' ? 'This inquiry is resolved' : 'Type a text reply…'} />
            <button type="submit" aria-label="Send message" title={sending ? 'Sending…' : 'Send message'}
              disabled={sending || !draft.trim() || selected.status === 'bot_active' || selected.status === 'resolved'}>
              {sending ? <LoaderCircle size={18} aria-hidden="true" /> : <SendHorizontal size={18} aria-hidden="true" />}
            </button>
            <span className={styles.srOnly} role="status">{sending ? 'Sending message…' : ''}</span>
          </form>
          {chatError && <p className={styles.error} role="alert">{chatError} <button type="button" onClick={() => void loadLatest(selected.customer_id, false)}>Refresh chat</button></p>}
          <p className={styles.notice}>Text only. Sent replies also appear in the linked WhatsApp chat.</p>
        </>}
      </div>
    </section>
  )
}
