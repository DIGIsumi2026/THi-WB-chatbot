'use client'

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BarElement, CategoryScale, Chart as ChartJS, Filler, LinearScale, LineElement, PointElement, Tooltip, type ChartOptions } from 'chart.js'
import { Bar, Line } from 'react-chartjs-2'
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react'
import { AlertTriangle, BarChart3, ChevronLeft, ChevronRight, Clock3, MessageCircle, ShieldCheck } from 'lucide-react'
import GooeyNav from '../GooeyNav'
import type { CustomerChatTarget } from '../customers/CustomersPage'
import customerStyles from '../customers/CustomersPage.module.css'
import overviewStyles from '../Dashboard.module.css'
import styles from './SlaAnalyticsPage.module.css'
import HumanInquiryExport from './HumanInquiryExport'

ChartJS.register(BarElement, CategoryScale, Filler, LinearScale, LineElement, PointElement, Tooltip)

type Range = '7d' | '30d' | 'month'
type WaitingItem = {
  inquiryId: string
  customerId: string
  name: string
  phone: string | null
  pendingMessage: string | null
  requestedAt: string
  status: string
}
type SlaResponse = {
  range: Range
  answered: number
  met: number
  medianSeconds: number | null
  totalWaiting: number
  waitingNow: number
  urgentNow: number
  page: number
  pageSize: number
  daily: Array<{ date: string; answered: number; met: number; percent: number | null }>
  buckets: { under5: number; fiveTo15: number; over15: number }
  waitingItems: WaitingItem[]
}

const ranges: { key: Range; label: string }[] = [
  { key: '7d', label: '7 Days' }, { key: '30d', label: '30 Days' }, { key: 'month', label: 'This Month' },
]
const dayLabel = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
const waitDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
})

function duration(seconds: number | null) {
  if (seconds === null) return '—'
  if (seconds < 60) return `${Math.round(seconds)} sec`
  return `${Math.round(seconds / 60)} min`
}

function formatElapsed(elapsedMs: number | null) {
  if (elapsedMs === null) return '—'
  const minutes = Math.floor(elapsedMs / 60_000)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

const countFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const formatPercent = (value: number) => `${Math.round(value * 10) / 10}%`

function SlaCount({ value, format, reduced }: {
  value: number | null; format: (value: number) => string; reduced: boolean
}) {
  const count = useMotionValue(0)
  const displayed = useTransform(count, format)

  useLayoutEffect(() => {
    if (value === null || reduced) {
      count.jump(value ?? 0)
      return
    }
    const animation = animate(count, value, { duration: 0.8, ease: 'linear' })
    return () => animation.stop()
  }, [count, value, reduced])

  const finalValue = value === null ? '—' : format(value)
  return <strong>
    <motion.span aria-hidden="true">{value === null || reduced ? finalValue : displayed}</motion.span>
    <span className={customerStyles.srOnly}>{finalValue}</span>
  </strong>
}

const TrendChart = memo(function TrendChart({ daily, range, reduced }: {
  daily: SlaResponse['daily']; range: Range; reduced: boolean
}) {
  const labels = daily.map(item => dayLabel.format(new Date(`${item.date}T00:00:00Z`)))
  const options: ChartOptions<'line'> = {
    responsive: true, maintainAspectRatio: false,
    animation: reduced ? false : { duration: 750 },
    plugins: { legend: { display: false }, tooltip: { callbacks: {
      title: items => daily[items[0].dataIndex]?.date ?? '',
      label: item => {
        const row = daily[item.dataIndex]
        return row?.answered ? `${row.met} of ${row.answered} replied within 15 min` : 'No answered waits'
      },
    } } },
    scales: {
      x: { grid: { display: false }, ticks: { autoSkip: range !== '7d', maxTicksLimit: 8, maxRotation: 0, font: { size: 10 } } },
      y: { min: 0, max: 100, ticks: { callback: value => `${value}%` }, grid: { color: '#dfe7ed' } },
    },
  }
  return <div className={styles.chartScroll}>
    <div className={styles.chartCanvas} style={range === '30d' ? { minWidth: 760 } : undefined}>
      <Line role="img" aria-label={`Daily on-time replies: ${daily.map(item => `${item.date}: ${item.met} of ${item.answered}`).join('; ')}`}
        options={options} data={{ labels, datasets: [{ label: 'SLA met', data: daily.map(item => item.percent),
          borderColor: '#008746', backgroundColor: 'rgba(15, 164, 98, .12)', fill: 'origin',
          tension: .32, borderWidth: 2, pointRadius: range === '7d' ? 3 : 2 }] }} />
    </div>
  </div>
}, (previous, next) => previous.range === next.range && previous.reduced === next.reduced &&
  previous.daily.length === next.daily.length && previous.daily.every((item, index) => {
    const other = next.daily[index]
    return item.date === other.date && item.answered === other.answered && item.met === other.met
  }))

const BreakdownChart = memo(function BreakdownChart({ buckets, reduced }: {
  buckets: SlaResponse['buckets']; reduced: boolean
}) {
  const counts = [buckets.under5, buckets.fiveTo15, buckets.over15]
  const options: ChartOptions<'bar'> = {
    responsive: true, maintainAspectRatio: false,
    animation: reduced ? false : { duration: 700 },
    plugins: { legend: { display: false } },
    scales: {
      x: { grid: { display: false } },
      y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#dfe7ed' } },
    },
  }
  return <div className={styles.breakdownCanvas}>
    <Bar role="img" aria-label={`Human replies: ${counts[0]} under 5 minutes, ${counts[1]} in 5–15 minutes, ${counts[2]} over 15 minutes`}
      options={options} data={{ labels: ['Under 5 min', '5–15 min', 'Over 15 min'], datasets: [{
        label: 'Human replies', data: counts, backgroundColor: ['#32b77a', '#f0c24d', '#ec7476'],
        borderRadius: 7, maxBarThickness: 65,
      }] }} />
  </div>
}, (a, b) => a.reduced === b.reduced && Object.keys(a.buckets).every(key =>
  a.buckets[key as keyof SlaResponse['buckets']] === b.buckets[key as keyof SlaResponse['buckets']]))

export default function SlaAnalyticsPage({ accessToken, refreshSignal, nowMs, onOpenChat, onOpenInbox }: {
  accessToken: string
  refreshSignal: number
  nowMs: number | null
  onOpenChat: (target: CustomerChatTarget) => void
  onOpenInbox: () => void
}) {
  const [range, setRange] = useState<Range>('7d')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<SlaResponse | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const reduced = useReducedMotion() === true
  const request = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    let inFlight = false
    async function load() {
      if (inFlight) return
      inFlight = true
      try {
        const response = await fetch(`/api/sla-analytics?range=${range}&page=${page}`, {
          headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store', signal: controller.signal,
        })
        if (!(response.headers.get('content-type') ?? '').includes('application/json')) throw new Error('SLA API is unavailable.')
        const result = await response.json() as SlaResponse | { error: string }
        if (!response.ok || 'error' in result) throw new Error('error' in result ? result.error : 'Unable to load SLA analytics.')
        if (controller.signal.aborted) return
        const lastPage = Math.max(1, Math.ceil(result.totalWaiting / result.pageSize))
        if (page > lastPage) {
          controller.abort()
          setPage(lastPage)
          return
        }
        setData(result)
        setError('')
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load SLA analytics.')
      } finally {
        inFlight = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 15_000)
    return () => { window.clearInterval(timer); controller.abort() }
  }, [accessToken, range, page, refreshSignal])

  const visible = data?.range === range ? data : null
  const percentage = data?.answered ? Math.round(1000 * data.met / data.answered) / 10 : null
  const pages = data ? Math.max(1, Math.ceil(data.totalWaiting / data.pageSize)) : 1
  const cards = [
    { label: 'SLA met', value: percentage, format: formatPercent, note: data ? `${data.met} of ${data.answered} answered waits` : 'Loading answered waits', icon: ShieldCheck, tone: styles.green },
    { label: 'Median human reply', value: data?.answered ? data.medianSeconds : null, format: duration, note: 'Answered waits in selected range', icon: Clock3, tone: styles.blue },
    { label: 'Waiting now', value: data?.waitingNow ?? null, format: countFormat.format, note: 'Open waits of 15 min or less', icon: MessageCircle, tone: styles.amber },
    { label: 'Urgent now', value: data?.urgentNow ?? null, format: countFormat.format, note: 'Waiting longer than 15 min', icon: AlertTriangle, tone: styles.red },
  ]

  function selectPage(next: number) {
    request.current?.abort()
    setLoading(true)
    setPage(next)
  }

  return <div className={styles.page}>
    {error && <p className={styles.error} role="alert">{error}{data && ' · Showing last loaded data.'}</p>}
    <div className={styles.kpis}>
      {cards.map((card, index) => <motion.section key={card.label} className={`${styles.kpi} ${card.tone}`}
        initial={reduced ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
        transition={{ duration: .38, delay: reduced ? 0 : index * .045 }} aria-label={card.label}>
        <span className={styles.kpiLabel}><card.icon size={20} aria-hidden="true" />{card.label}</span>
        <SlaCount value={card.value} format={card.format} reduced={reduced} /><small>{card.note}</small>
      </motion.section>)}
    </div>

    <div className={styles.charts}>
      <section className={styles.panel}>
        <div className={styles.heading}><h2><BarChart3 size={20} /> SLA trend</h2>
          <GooeyNav items={ranges} activeIndex={ranges.findIndex(item => item.key === range)}
            onChange={index => { request.current?.abort(); setRange(ranges[index].key) }} ariaLabel="SLA date range"
            className={overviewStyles.chartFilters} theme="light" size="md" frame
            color="#007e43" activeTextColor="#fff" particleCount={15} spread={56}
            animationTime={600} timeVariance={300} gooeyness={.5} wobble={.5} hoverEffect />
        </div>
        <p className={styles.caption}>Share of answered sales waits within 15 minutes</p>
        {visible?.answered ? <TrendChart daily={visible.daily} range={range} reduced={reduced} />
          : <div className={styles.emptyChart}>{loading ? 'Loading trend…' : 'No completed sales waits in this range.'}</div>}
      </section>
      <section className={styles.panel}>
        <div className={styles.heading}><h2><Clock3 size={20} /> Reply times</h2></div>
        <p className={styles.caption}>Completed human replies · selected range</p>
        {visible?.answered ? <BreakdownChart buckets={visible.buckets} reduced={reduced} />
          : <div className={styles.emptyChart}>{loading ? 'Loading reply times…' : 'No completed sales waits in this range.'}</div>}
      </section>

      
    </div>

    <section className={styles.panel} aria-label="Waiting for sales replies">
      <div className={styles.heading}><h2><AlertTriangle size={20} /> Waiting for sales</h2>
        <span className={styles.hint}>Longest waiting first · live queue</span>
        </div>
      <div className={styles.tableScroll}>
        <table><thead><tr><th>Customer</th><th>Pending message</th><th>Waiting since (SL)</th>
          <th>Elapsed</th><th>Status</th><th>Chat</th></tr></thead>
          <motion.tbody key={data?.page ?? 'loading'}
            initial={data && !reduced ? { opacity: 0, x: -8 } : false}
            animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.22, ease: 'easeOut' }}>
          {(data?.waitingItems ?? []).map(item => {
            const elapsedMs = nowMs === null ? null : Math.max(0, nowMs - Date.parse(item.requestedAt))
            const urgent = elapsedMs !== null && elapsedMs > 15 * 60_000
            const approaching = elapsedMs !== null && elapsedMs >= 10 * 60_000 && !urgent
            return <tr key={item.inquiryId}>
              <td><span className={styles.avatar}>{item.name.slice(0, 1).toUpperCase()}</span>{item.name}</td>
              <td className={styles.message}>{item.pendingMessage || 'Customer message unavailable'}</td>
              <td>{waitDate.format(new Date(item.requestedAt))}</td>
              <td>{formatElapsed(elapsedMs)}</td>
              <td><span className={`${styles.status} ${urgent ? styles.urgent : approaching ? styles.approaching : styles.waiting}`}>
                {urgent ? 'Urgent' : approaching ? 'Approaching' : 'Waiting'}</span></td>
              <td><button type="button" className={overviewStyles.contactLink} title="Open chat"
                aria-label={`Open Live Inbox chat with ${item.name}`} onClick={() => onOpenChat({
                  customerId: item.customerId, inquiryId: item.inquiryId, displayName: item.name,
                  phone: item.phone, status: item.status, lastMessage: item.pendingMessage,
                  lastMessageAt: item.requestedAt, pendingRequestedAt: item.requestedAt,
                })}><MessageCircle size={16} aria-hidden="true" /></button></td>
            </tr>
          })}
          {!data && <tr><td colSpan={6}>Loading waiting cases…</td></tr>}
          {data?.waitingItems.length === 0 && <tr><td colSpan={6}>No sales replies are waiting.</td></tr>}
          </motion.tbody></table>
      </div>
      <footer className={customerStyles.directoryFooter}>
        <div className={styles.queueSummary}>
          <span>{data ? `Showing ${countFormat.format(data.waitingItems.length)} of ${countFormat.format(data.totalWaiting)} waiting cases` : '—'}{loading ? ' · Updating…' : ''}</span>
          {data && data.totalWaiting > data.pageSize && <button className={styles.inboxLink} type="button" onClick={onOpenInbox}>View all in Live Inbox</button>}
        </div>
        <div>
          <button type="button" aria-label="Previous page" disabled={page <= 1 || loading}
            onClick={() => selectPage(page - 1)}><ChevronLeft size={17} aria-hidden="true" /></button>
          <span>Page {data?.page ?? page} of {pages}</span>
          <button type="button" aria-label="Next page" disabled={page >= pages || loading}
            onClick={() => selectPage(page + 1)}><ChevronRight size={17} aria-hidden="true" /></button>   
        </div>
      </footer>
    </section>

    {/*export csv, xlx*/}
      <HumanInquiryExport accessToken={accessToken} />
  </div>
}
