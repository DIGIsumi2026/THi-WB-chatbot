'use client'

import { memo, useCallback, useEffect, useState } from 'react'
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, Tooltip, type ChartOptions } from 'chart.js'
import { Bar } from 'react-chartjs-2'
import { CalendarDays, ChevronLeft, ChevronRight, Search, UsersRound } from 'lucide-react'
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

const GrowthChart = memo(function GrowthChart({ daily, range }: { daily: PageData['daily']; range: Range }) {
  const [reduceMotion, setReduceMotion] = useState(true)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduceMotion(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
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
        options={options} role="img"
        aria-label={`New customers per day, Asia/Colombo: ${daily.map(row => `${row.date}: ${row.count}`).join('; ')}`} />
    </div>
  </div>
}, (prev, next) => prev.range === next.range && prev.daily.length === next.daily.length &&
  prev.daily.every((entry, index) => entry.date === next.daily[index].date && entry.count === next.daily[index].count))

export default function CustomersPage({ accessToken, nowMs, refreshSignal = 0 }: {
  accessToken: string
  nowMs: number | null
  refreshSignal?: number
}) {
  const [range, setRange] = useState<Range>('7d')
  const [page, setPage] = useState(1)
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [data, setData] = useState<PageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(1); setSearch(input.trim()) }, 300)
    return () => window.clearTimeout(timer)
  }, [input])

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
    let current: AbortController | null = null
    let pending = false
    async function refresh() {
      if (pending) return
      pending = true
      const controller = new AbortController()
      current = controller
      setLoading(true)
      try {
        const result = await load(controller.signal)
        if (controller.signal.aborted) return
        setData(result)
        setError('')
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load customers')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
        pending = false
      }
    }
    void refresh()
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 30000)
    return () => { window.clearInterval(interval); current?.abort() }
  }, [load, refreshSignal])

  const matched = data?.matchingCustomers ?? 0
  const pages = Math.max(1, Math.ceil(matched / (data?.pageSize ?? 20)))
  return <div className={styles.page}>
    {error && <p className={styles.error} role="status">{error} · Retaining the last loaded customer data.</p>}
    <div className={styles.summaryGrid}>
      <section className={styles.todayCard} aria-label="New customers today">
        <span className={styles.cardIcon}><UsersRound size={25} aria-hidden="true" /></span>
        <h2>New Customers Today</h2>
        <strong>{data ? data.todayCustomers.toLocaleString('en-US') : '—'}</strong>
        <p>First seen today</p>
      </section>
      <section className={styles.growthCard}>
        <div className={styles.cardHead}>
          <div><h2>Customer Growth</h2></div>
          <div className={styles.filters} aria-label="Customer growth range">
            {rangeOptions.map(option => <button key={option.key} type="button" aria-pressed={range === option.key}
              className={range === option.key ? styles.selected : undefined}
              onClick={() => setRange(option.key)}>{option.label}</button>)}
          </div>
        </div>
        {data?.range === range && data.daily.length ? <GrowthChart daily={data.daily} range={range} />
          : <div className={styles.chartEmpty}>{loading ? 'Loading growth…' : 'Growth data unavailable'}</div>}
      </section>
    </div>

    <section className={styles.directory} aria-label="Customer directory">
      <header className={styles.directoryHead}>
        <div><h2>All Customers</h2><p>{data ? `${data.totalCustomers.toLocaleString('en-US')} recorded contacts` : 'Loading contacts…'}</p></div>
        <label className={styles.search}><Search size={17} aria-hidden="true" />
          <span className={styles.srOnly}>Search customers by name or number</span>
          <input value={input} onChange={event => setInput(event.target.value)} placeholder="Search name or phone" maxLength={80} />
        </label>
      </header>
      <div className={styles.tableScroll}>
        <table><thead><tr><th>Customer</th><th>Mobile number</th><th>Last inquiry</th><th>Status</th></tr></thead>
          <tbody>{(data?.items ?? []).map(row => <tr key={row.customer_id}>
            <td><span className={styles.avatar}>{(row.display_name || row.phone || 'C').slice(0, 1).toUpperCase()}</span><span>{row.display_name?.trim() || 'Customer'}</span></td>
            <td>{row.phone || 'Number unavailable'}</td>
            <td><span className={styles.lastInquiry}>{row.last_inquiry || 'No inquiry recorded'}</span>
              {row.last_inquiry_at && <small><CalendarDays size={13} aria-hidden="true" /> {localDate.format(new Date(row.last_inquiry_at))}</small>}</td>
            <td><Status row={row} nowMs={nowMs} /></td>
          </tr>)}
          {data && data.items.length === 0 && <tr><td colSpan={4}>No customers match your search.</td></tr>}
          {!data && <tr><td colSpan={4}>Loading customers…</td></tr>}</tbody>
        </table>
      </div>
      <footer className={styles.directoryFooter}>
        <span>{data ? `${matched.toLocaleString('en-US')} matching customers` : '—'}{loading ? ' · Updating…' : ''}</span>
        <div><button type="button" aria-label="Previous page" disabled={page <= 1 || loading}
          onClick={() => setPage(p => p - 1)}><ChevronLeft size={17} /></button>
          <span>Page {page} of {pages}</span>
          <button type="button" aria-label="Next page" disabled={page >= pages || loading}
            onClick={() => setPage(p => p + 1)}><ChevronRight size={17} /></button></div>
      </footer>
    </section>
  </div>
}
