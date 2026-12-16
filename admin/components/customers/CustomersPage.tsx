'use client'

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, Tooltip, type ChartOptions } from 'chart.js'
import { Bar } from 'react-chartjs-2'
import { CalendarDays, ChevronLeft, ChevronRight, MessageCircle, Search, UsersRound } from 'lucide-react'
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react'
import GooeyNav from '../GooeyNav'
import overviewStyles from '../Dashboard.module.css'
import styles from './CustomersPage.module.css'

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip)

type Range = '7d' | '30d' | 'month'
type Customer = {
  customer_id: string
  display_name: string | null
  phone: string | null
  first_seen_at: string
  last_seen_at: string
  inquiry_id: string | null
  last_inquiry: string | null
  last_inquiry_at: string | null
  inquiry_status: string | null
  pending_requested_at: string | null
}
export type CustomerChatTarget = {
  customerId: string
  inquiryId: string
  displayName: string | null
  phone: string | null
  status: string | null
  lastMessage: string | null
  lastMessageAt: string | null
  pendingRequestedAt: string | null
}
type PageData = {
  range: Range
  totalCustomers: number
  todayCustomers: number
  matchingCustomers: number
  page: number
  pageSize: number
  daily: Array<{ date: string; count: number }>
  items: Customer[]
}

const rangeOptions: { key: Range; label: string }[] = [
  { key: '7d', label: '7 Days' },
  { key: '30d', label: '30 Days' },
  { key: 'month', label: 'This Month' },
]
const localDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo', day: '2-digit', month: 'short', year: 'numeric',
})

function Status({ row, nowMs }: { row: Customer; nowMs: number | null }) {
  const waiting = row.inquiry_status === 'pending' || row.inquiry_status === 'new' || row.inquiry_status === 'assigned'
  const pendingAt = row.pending_requested_at ? Date.parse(row.pending_requested_at) : NaN
  const urgent = waiting && nowMs !== null && Number.isFinite(pendingAt) && nowMs - pendingAt > 15 * 60_000
  const label = urgent ? 'Urgent' : waiting ? 'Pending'
    : row.inquiry_status === 'resolved' ? 'Resolved'
    : row.inquiry_status === 'bot_active' ? 'Bot active'
    : row.inquiry_status === 'human_active' ? 'Human active' : 'No inquiry'
  const tone = urgent ? styles.urgent : waiting ? styles.pending : row.inquiry_status === 'resolved' ? styles.resolved : styles.active
  return <span className={`${styles.status} ${tone}`}>{label}</span>
}

function TodayCount({ value, reduceMotion }: { value: number | null; reduceMotion: boolean }) {
  const count = useMotionValue(0)
  const displayed = useTransform(count, current => Math.round(current).toLocaleString('en-US'))

  useLayoutEffect(() => {
    if (value === null || reduceMotion) {
      count.jump(value ?? 0)
      return
    }
    const animation = animate(count, value, { duration: 0.8, ease: 'linear' })
    return () => animation.stop()
  }, [count, value, reduceMotion])

  const finalValue = value?.toLocaleString('en-US') ?? '—'
  return <strong>
    <motion.span aria-hidden="true">{value === null || reduceMotion ? finalValue : displayed}</motion.span>
    <span className={styles.srOnly}>{finalValue}</span>
  </strong>
}

const GrowthChart = memo(function GrowthChart({ daily, range, reduceMotion }: {
  daily: PageData['daily']; range: Range; reduceMotion: boolean
}) {
  const format = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
  const labels = daily.map(({ date }, index) => {
    if (range === '30d' && index % 5 !== 0 && index !== daily.length - 1) return ''
    return format.format(new Date(`${date}T00:00:00Z`))
  })
  const options: ChartOptions<'bar'> = {
    responsive: true, maintainAspectRatio: false,
    animation: reduceMotion ? false : { duration: 650 },
    plugins: { legend: { display: false }, tooltip: {
      callbacks: { title: items => daily[items[0].dataIndex]?.date ?? '' },
    } },
    scales: {
      x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: false, font: { size: 10 } } },
      y: { beginAtZero: true, ticks: { precision: 0, maxTicksLimit: 5 }, grid: { color: '#dfe9ec' } },
    },
  }
  return <div className={styles.chartScroll}>
    <div className={styles.chartCanvas} style={range === '30d' ? { minWidth: 760 } : undefined}>
      <Bar data={{ labels, datasets: [{ label: 'New customers', data: daily.map(row => row.count),
        backgroundColor: '#36b980', hoverBackgroundColor: '#008a50', borderRadius: 6, maxBarThickness: 40 }] }}
        options={options} updateMode="none" role="img"
        aria-label={`New customers per day, Asia/Colombo: ${daily.map(row => `${row.date}: ${row.count}`).join('; ')}`} />
    </div>
  </div>
}, (prev, next) => prev.range === next.range && prev.reduceMotion === next.reduceMotion && prev.daily.length === next.daily.length &&
  prev.daily.every((entry, index) => entry.date === next.daily[index].date && entry.count === next.daily[index].count))

export default function CustomersPage({ accessToken, nowMs, refreshSignal = 0, onOpenChat }: {
  accessToken: string
  nowMs: number | null
  refreshSignal?: number
  onOpenChat: (target: CustomerChatTarget) => void
}) {
  const [range, setRange] = useState<Range>('7d')
  const [page, setPage] = useState(1)
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [data, setData] = useState<PageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const reduceMotion = useReducedMotion() === true
  const request = useRef<AbortController | null>(null)

  const cancelRequest = useCallback(() => {
    request.current?.abort()
    request.current = null
  }, [])

  useEffect(() => {
    const nextSearch = input.trim()
    if (nextSearch === search) return
    const timer = window.setTimeout(() => {
      cancelRequest()
      setPage(1)
      setSearch(nextSearch)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [input, search, cancelRequest])

  const load = useCallback(async (signal: AbortSignal) => {
    const params = new URLSearchParams({ range, page: String(page), q: search })
    const response = await fetch(`/api/customers?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store', signal,
    })
    const payload: PageData | { error: string } = await response.json()
    if (!response.ok || 'error' in payload) {
      throw new Error('error' in payload ? payload.error : 'Could not load customers')
    }
    return payload
  }, [range, page, search, accessToken])

  useEffect(() => {
    async function refresh() {
      if (request.current) return
      const controller = new AbortController()
      request.current = controller
      setLoading(true)
      try {
        const result = await load(controller.signal)
        if (controller.signal.aborted) return
        setData(result)
        setError('')
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load customers')
      } finally {
        if (request.current === controller) {
          request.current = null
          setLoading(false)
        }
      }
    }
    void refresh()
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 30000)
    return () => { window.clearInterval(interval); cancelRequest() }
  }, [load, refreshSignal, cancelRequest])

  const matched = data?.matchingCustomers ?? 0
  const pages = data ? Math.max(1, Math.ceil(matched / data.pageSize)) : 1
  const shownPage = data?.page ?? page
  const cardInitial = reduceMotion ? false : { opacity: 0, y: 14 }
  const cardVisible = { opacity: 1, y: 0 }

  function selectPage(nextPage: number) {
    if (nextPage === page) return
    cancelRequest()
    setPage(nextPage)
  }

  return <div className={styles.page}>
    {error && <p className={styles.error} role="status">{error} · Retaining the last loaded customer data.</p>}
    <div className={styles.summaryGrid}>
      <motion.section className={styles.todayCard} aria-label="New customers today"
        initial={reduceMotion ? false : { opacity: 0, y: 12 }} animate={cardVisible}
        transition={{ duration: 0.38, ease: 'easeOut' }}>
        <span className={styles.cardIcon}><UsersRound size={25} aria-hidden="true" /></span>
        <h2>New Customers Today</h2>
        <TodayCount value={data?.todayCustomers ?? null} reduceMotion={reduceMotion} />
        <p>First seen today</p>
      </motion.section>
      <motion.section className={styles.growthCard} initial={cardInitial} animate={cardVisible}
        transition={{ duration: 0.45, delay: 0.15 }}>
        <div className={styles.cardHead}>
          <div><h2>Customer Growth</h2></div>
          <GooeyNav items={rangeOptions} activeIndex={rangeOptions.findIndex(option => option.key === range)}
            onChange={index => { cancelRequest(); setRange(rangeOptions[index].key) }}
            ariaLabel="Customer growth range" className={overviewStyles.chartFilters}
            theme="light" size="md" frame color="#007e43" activeTextColor="#fff"
            particleCount={15} spread={56} animationTime={600} timeVariance={300}
            gooeyness={0.5} wobble={0.5} hoverEffect />
        </div>
        {data?.range === range && data.daily.length ? <GrowthChart key={data.range} daily={data.daily} range={range} reduceMotion={reduceMotion} />
          : <div className={styles.chartEmpty}>{loading ? 'Loading growth…' : 'Growth data unavailable'}</div>}
      </motion.section>
    </div>

    <motion.section className={styles.directory} aria-label="Customer directory"
      initial={cardInitial} animate={cardVisible} transition={{ duration: 0.45, delay: 0.23 }}>
      <header className={styles.directoryHead}>
        <div><h2>All Customers</h2><p>{data ? `${data.totalCustomers.toLocaleString('en-US')} recorded contacts` : 'Loading contacts…'}</p></div>
        <label className={styles.search}><Search size={17} aria-hidden="true" />
          <span className={styles.srOnly}>Search customers by name or number</span>
          <input value={input} onChange={event => setInput(event.target.value)} placeholder="Search name or phone" maxLength={80} />
        </label>
      </header>
        <table role="table" aria-label="Customer records">
          <thead role="rowgroup"><tr role="row">
            <th role="columnheader" scope="col">Customer</th><th role="columnheader" scope="col">Mobile number</th>
            <th role="columnheader" scope="col">Last inquiry</th><th role="columnheader" scope="col">Status</th>
            <th role="columnheader" scope="col">Chat</th>
          </tr></thead>
          <motion.tbody role="rowgroup" key={data?.page ?? 'loading'}
            initial={data && !reduceMotion ? { opacity: 0, x: -8 } : false}
            animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.22, ease: 'easeOut' }}>
            {(data?.items ?? []).map(row => <tr role="row" key={row.customer_id}>
              <td role="cell"><div className={styles.customerName}><span className={styles.avatar}>{(row.display_name || row.phone || 'C').slice(0, 1).toUpperCase()}</span><span>{row.display_name?.trim() || 'Customer'}</span></div></td>
              <td role="cell">{row.phone || 'Number unavailable'}</td>
              <td role="cell"><span className={styles.lastInquiry} title={row.last_inquiry ?? undefined}>{row.last_inquiry || 'No inquiry recorded'}</span>
                {row.last_inquiry_at && <small><CalendarDays size={13} aria-hidden="true" /> {localDate.format(new Date(row.last_inquiry_at))}</small>}</td>
              <td role="cell"><Status row={row} nowMs={nowMs} /></td>
              <td role="cell">
                <button type="button" className={overviewStyles.contactLink}
                  disabled={!row.inquiry_id} title={row.inquiry_id ? 'Open chat' : 'No chat recorded'}
                  aria-label={`Open Live Inbox chat with ${row.display_name || row.phone || 'customer'}`}
                  onClick={() => {
                    if (!row.inquiry_id) return
                    onOpenChat({ customerId: row.customer_id, inquiryId: row.inquiry_id,
                      displayName: row.display_name, phone: row.phone, status: row.inquiry_status,
                      lastMessage: row.last_inquiry, lastMessageAt: row.last_inquiry_at,
                      pendingRequestedAt: row.pending_requested_at })
                  }}>
                  <MessageCircle size={16} aria-hidden="true" />
                </button>
              </td>
            </tr>)}
            {data && data.items.length === 0 && <tr role="row"><td role="cell" colSpan={5}>No customers match your search.</td></tr>}
            {!data && <tr role="row"><td role="cell" colSpan={5}>Loading customers…</td></tr>}
          </motion.tbody>
        </table>
      <footer className={styles.directoryFooter}>
        <span>{data ? `${matched.toLocaleString('en-US')} matching customers` : '—'}{loading ? ' · Updating…' : ''}</span>
        <div><button type="button" aria-label="Previous page" disabled={page <= 1 || loading}
          onClick={() => selectPage(page - 1)}><ChevronLeft size={17} /></button>
          <span>Page {shownPage} of {pages}</span>
          <button type="button" aria-label="Next page" disabled={page >= pages || loading}
            onClick={() => selectPage(page + 1)}><ChevronRight size={17} /></button></div>
      </footer>
    </motion.section>
  </div>
}
