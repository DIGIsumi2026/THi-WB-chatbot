"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ArcElement, CategoryScale, Chart as ChartJS, Filler, LinearScale, LineElement, PointElement, Tooltip, type ChartOptions, type Plugin } from "chart.js";
import { Doughnut, Line } from "react-chartjs-2";
import GooeyNav from "./GooeyNav";
import EmojiPicker from "./emoji-picker/EmojiPicker";
import { PENDING_PREVIEW_LIMIT, type DashboardRange, type DashboardStats } from "../app/lib/dashboard-types";
import { motion, MotionConfig, useAnimate, useReducedMotion } from "motion/react";
import type { LucideIcon } from "lucide-react";
import {
  Activity, AlertCircle, ArrowDownRight, ArrowRight, ArrowUpRight, BarChart3,
  CalendarDays, CheckCircle2, Clock3, LoaderCircle, Menu, MessageCircle,
  ShieldCheck, Timer, UsersRound, X, SendHorizontal, RefreshCw,
} from "lucide-react";
import DashboardSidebar, { dashboardNavigation, type DashboardSection } from "./DashboardSidebar";
import { useDashboardRole } from "./useDashboardRole";
import styles from "./Dashboard.module.css";

//live-chat
import LiveInbox, {useLiveInbox, type InboxItem} from "./live-inbox/LiveInbox";

//customer-page
import CustomersPage, {type CustomerChatTarget} from "./customers/CustomersPage";

//sales-page
import SalesTeamPage from "./sales-team/SalesTeamPage";

//sla-page
import SlaAnalyticsPage from "./sla-analytics/SlaAnalyticsPage";

//products-page
import ProductsPage from "./products/ProductsPage";

//settings page
import BotSettingsPage from "./bot-settings/BotSettingsPage";


const metrics: {
  label: string;
  detail: string;
  icon: LucideIcon;
  tone: "mint" | "blue" | "peach" | "lavender";
  movement?: "up" | "down";
}[] = [
  { label: "Today's Inquiries", detail: "+20% vs yesterday", icon: MessageCircle, tone: "mint", movement: "up" },
  { label: "Total Inquiries", detail: "+12% this month", icon: BarChart3, tone: "blue", movement: "up" },
  { label: "Pending Human Replies", detail: "Requires sales response", icon: Clock3, tone: "peach" },
  { label: "Unique Customers", detail: "+15% vs yesterday", icon: UsersRound, tone: "mint", movement: "up" },
  { label: "Average Human Reply", detail: "2m 11s faster", icon: Timer, tone: "mint", movement: "down" },
  { label: "SLA Met", detail: "Target: 90% (≤ 15 min)", icon: ShieldCheck, tone: "lavender" },
];

const chartRanges: {value: DashboardRange; label: string}[] = [
  {value: '7d', label: '7 Days'},
  {value: '30d', label: '30 Days'},
  {value: 'month', label: 'This Month'},
];

function shortChartDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {day: '2-digit', month: 'short', timeZone: 'UTC'})
    .format(new Date(`${date}T00:00:00Z`));
}

ChartJS.register(ArcElement, CategoryScale, Filler, LinearScale, LineElement, PointElement, Tooltip);

const chartMotionQuery = "(prefers-reduced-motion: reduce)";

function subscribeToChartMotion(onChange: () => void) {
  const preference = window.matchMedia(chartMotionQuery);
  preference.addEventListener("change", onChange);
  return () => preference.removeEventListener("change", onChange);
}

function useChartReducedMotion() {
  return useSyncExternalStore(subscribeToChartMotion, () => window.matchMedia(chartMotionQuery).matches, () => true);
}

const inquiryCountFormat = new Intl.NumberFormat("en-US");
const inquiryLabelFont = "600 11px Arial, sans-serif";
const inquiryLabelsByChart = new WeakMap<ChartJS<"line">, ({ text: string; inset: number } | null)[]>();

const inquiryCountLabels: Plugin<"line"> = {
  id: "inquiry-count-labels",
  afterDatasetsDraw(chart) {
    const { ctx } = chart;
    ctx.save();
    ctx.font = inquiryLabelFont;
    ctx.fillStyle = "#173b2d";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";

    let labels = inquiryLabelsByChart.get(chart);
    if (!labels) {
      labels = chart.data.datasets[0].data.map(count => {
        if (typeof count !== "number" || count === 0) return null;
        const text = inquiryCountFormat.format(count);
        return { text, inset: ctx.measureText(text).width / 2 + 2 };
      });
      inquiryLabelsByChart.set(chart, labels);
    }

    chart.getDatasetMeta(0).data.forEach((point, index) => {
      const label = labels[index];
      if (!label) return;
      const { x, y } = point.getProps(["x", "y"]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;

      const { text, inset } = label;
      const labelX = Math.min(Math.max(x, inset), chart.width - inset);
      ctx.fillText(text, labelX, y - 7);
    });

    ctx.restore();
  },
};

const DailyInquiriesChart = memo(function DailyInquiriesChart({ daily, range }: {
  daily: DashboardStats["daily"];
  range: DashboardRange;
}) {
  const reducedMotion = useChartReducedMotion();
  const weekly = range === "7d";
  const dates = daily.map(({ date }) => shortChartDate(date));
  const labels = daily.map(({ label }, index) => weekly ? [label, dates[index]] : [dates[index]]);
  const counts = daily.map(({ count }) => count);
  const delay = 800 / daily.length;
  const options: ChartOptions<"line"> = {
    maintainAspectRatio: false,
    layout: { padding: { right: 10, top: 20 } },
    interaction: { mode: "index", intersect: false },
    animation: reducedMotion ? false : { duration: 800 },
    transitions: {
      resize: { animation: { duration: 0 } },
      default: {
        animations: {
          x: {
            type: "number",
            easing: "linear",
            duration: delay,
            from: NaN,
            delay: context => context.type === "data" ? context.dataIndex * delay : 0,
          },
          y: {
            type: "number",
            easing: "linear",
            duration: delay,
            from: context => context.type === "data" && context.dataIndex > 0
              ? context.chart.getDatasetMeta(context.datasetIndex).data[context.dataIndex - 1].getProps(["y"], true).y
              : context.chart.scales.y.getBasePixel(),
            delay: context => context.type === "data" ? context.dataIndex * delay : 0,
          },
        },
      },
    },
    plugins: { tooltip: { callbacks: { title: items => dates[items[0].dataIndex] } } },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          autoSkip: false,
          maxRotation: 0,
          font: { size: 10 },
          callback: (_, index) => weekly || index % 5 === 0 || index === dates.length - 1 ? labels[index] : null,
        },
      },
      y: {
        beginAtZero: true,
        border: { display: false },
        grid: { color: "#e0e6eb" },
        ticks: { precision: 0, maxTicksLimit: 6 },
      },
    },
  };
  const rangeLabel = chartRanges.find(option => option.value === range)?.label;
  const summary = daily.map(({ date, count }) => `${date}: ${count.toLocaleString("en-US")}`).join("; ");

  return (
    <div className={styles.chartViewport}>
      <div className={styles.chartPlot} style={weekly ? undefined : { minWidth: Math.max(720, daily.length * 34) }}>
        <Line key={JSON.stringify(daily.map(({ date, count }) => [date, count]))} options={options} plugins={[inquiryCountLabels]}
          role="img" aria-label={`Daily inquiries, ${rangeLabel}, Colombo time. ${summary}`}
          data={{
            labels,
            datasets: [{
              label: "Inquiries", data: counts, borderColor: "#008746", backgroundColor: "rgba(13, 167, 105, 0.12)",
              fill: "origin", tension: 0.3, borderWidth: 2, pointRadius: weekly ? 3 : 2, pointHoverRadius: 5,
            }],
          }} />
      </div>
    </div>
  );
}, (previous, next) => previous.range === next.range && previous.daily.length === next.daily.length
  && previous.daily.every(({ date, label, count }, index) => {
    const point = next.daily[index];
    return date === point.date && label === point.label && count === point.count;
  }));

const statusLabels = ["Bot active", "Human active", "Pending", "Resolved"];

const InquiryStatusChart = memo(function InquiryStatusChart({ bot, human, pending, resolved }: DashboardStats["status"]) {
  const reducedMotion = useChartReducedMotion();
  const counts = [bot, human, pending, resolved];
  const total = bot + human + pending + resolved;
  const percentages = counts.map(count => total ? Math.round(1000 * count / total) / 10 : 0);
  const dots = [styles.dotGreen, styles.dotBlue, styles.dotAmber, styles.dotPurple];
  const summary = statusLabels.map((label, index) => `${label}: ${counts[index]} (${percentages[index]}%)`).join("; ");

  return (
    <div className={styles.donutRow} role="img" aria-label={`Inquiry status. ${total} inquiries. ${summary}`}>
      <div className={`${styles.donutChart} ${total === 0 ? styles.donutEmpty : ""}`} aria-hidden="true">
        {total > 0 && (
          <div className={styles.donutCanvas}>
            <Doughnut key={counts.join(":")}
              options={{
                maintainAspectRatio: false,
                cutout: "67%",
                animation: reducedMotion ? false : { duration: 800, animateRotate: true },
                transitions: { resize: { animation: { duration: 0 } } },
              }}
              data={{
                labels: statusLabels,
                datasets: [{
                  data: counts, backgroundColor: ["#22af65", "#4b90f6", "#f4c044", "#9c75d4"], borderWidth: 0,
                }],
              }} />
          </div>
        )}
        <div className={styles.donutCenter}><strong>{total.toLocaleString("en-US")}</strong><span>Inquiries</span></div>
      </div>
      <div className={styles.legend} aria-hidden="true">
        {statusLabels.map((label, index) => (
          <div key={label}><i className={dots[index]} />{label} <b>{percentages[index]}%</b></div>
        ))}
      </div>
    </div>
  );
});

function Header({ title, compact, hideSubtitle, onOpenNav, onRefresh, refreshing }: {
  title: string; compact: boolean; hideSubtitle: boolean; onOpenNav: () => void; onRefresh: () => void; refreshing: boolean;
}) {
  const [date, setDate] = useState("—");
  useEffect(() => {
    const format = new Intl.DateTimeFormat("en-GB", {
      day: "2-digit", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hour12: false, timeZone: "Asia/Colombo",
    });
    const update = () => setDate(format.format(new Date()));
    update();
    const clock = window.setInterval(update, 1000);
    return () => window.clearInterval(clock);
  }, []);

  return (
    <header className={compact ? `${styles.header} ${styles.inboxHeader}` : styles.header}>
      <div className={styles.headerTitleWrap}>
        <button type="button" className={styles.mobileMenu} onClick={onOpenNav} aria-label="Open navigation">
          <Menu size={23} />
        </button>
        {!compact && <div>
          <h1>{title}</h1>
          {!hideSubtitle && <p>WhatsApp inquiries | Customer engagement | Sales response performance</p>}
        </div>}
      </div>
      <div className={styles.headerActions}>
        <time className={styles.dateChip}><CalendarDays size={17} aria-hidden="true" /> {date}</time>
        <span className={styles.botChip}><Activity size={17} /> Bot trigger: /bot</span>
        <motion.button type="button" className={styles.refreshButton} onClick={onRefresh}
          whileHover={{ scale: 1.06 }} whileTap={{ scale: 0.92 }}
          disabled={refreshing} aria-label={refreshing ? "Refreshing dashboard" : "Refresh dashboard"}
          title="Refresh dashboard">
          <RefreshCw size={18} className={refreshing ? styles.refreshSpinning : undefined} aria-hidden="true" />
        </motion.button>
      </div>
    </header>
  );
}

type KpiFormat = "count" | "minutes" | "percent";

function formatKpi(value: number | null, format: KpiFormat): string {
  if (value === null) return "—";
  if (format === "minutes") return `${Math.round(Math.max(0, value) / 60).toLocaleString("en-US")} min`;
  if (format === "percent") return `${value}%`;
  return value.toLocaleString("en-US");
}

function KpiValue({ value, format = "count" }: { value: number | null; format?: KpiFormat }) {
  const [displayed, setDisplayed] = useState(0);
  const current = useRef(0);

  useLayoutEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const update = (next: number) => {
      current.current = next;
      setDisplayed(next);
    };
    const stopForReducedMotion = () => {
      if (preference.matches) {
        window.cancelAnimationFrame(frame);
        update(value ?? 0);
      }
    };

    if (value === null || preference.matches) {
      update(value ?? 0);
      return;
    }

    const from = current.current;
    if (from === value) return;
    const start = performance.now();
    const tick = (time: number) => {
      const progress = Math.min(Math.max(time - start, 0) / 800, 1);
      update(progress === 1 ? value : from + (value - from) * progress);
      if (progress < 1) frame = window.requestAnimationFrame(tick);
    };

    preference.addEventListener("change", stopForReducedMotion);
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
      preference.removeEventListener("change", stopForReducedMotion);
    };
  }, [value]);

  const finalText = formatKpi(value, format);
  let visualValue = displayed;
  if (displayed !== value) {
    if (format === "count") visualValue = Math.round(displayed);
    if (format === "percent") visualValue = Math.round(displayed * 100) / 100;
  }

  return (
    <div className={styles.kpiValue}>
      <span aria-hidden="true">{value === null ? finalText : formatKpi(visualValue, format)}</span>
      <span className={styles.srOnly}>{finalText}</span>
    </div>
  );
}

function KpiCards({ liveData }: { liveData: DashboardStats | null }) {
  const cards: (typeof metrics[number] & { value: number | null; format?: KpiFormat })[] = liveData ? [
    { ...metrics[0], value: liveData.today, detail: "Inquiries with messages today · SL" },
    { ...metrics[1], value: liveData.total, detail: "All recorded inquiries" },
    { ...metrics[2], value: liveData.pending, detail: "New, pending and assigned" },
    { ...metrics[3], value: liveData.uniqueCustomers, detail: "Customers who messaged today" },
    { ...metrics[4], value: liveData.averageHumanSeconds, detail: "Avg. completed human-response wait", format: "minutes" },
    { ...metrics[5], value: liveData.slaPercent, detail: "Answered ≤ 15 min · pending excluded", format: "percent" },
  ] : metrics.map(m => ({ ...m, value: null, detail: "Live data not loaded" }));
  return (
    <section className={styles.kpiGrid} aria-label="Dashboard summary, recorded data">
      {cards.map((metric, index) => {
        const Icon = metric.icon;
        return (
          <motion.article key={metric.label} className={`${styles.kpiCard} ${styles[`tone_${metric.tone}`]}`}
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.38, delay: index * 0.045, ease: 'easeOut' }}>
            <div className={styles.kpiHead}><Icon size={24} strokeWidth={2.15} /><span>{metric.label}</span></div>
            <KpiValue value={metric.value} format={metric.format} />
            <div className={styles.kpiDetail}>
              {metric.movement === "up" && <ArrowUpRight size={16} />}
              {metric.movement === "down" && <ArrowDownRight size={16} />}
              {metric.detail}
            </div>
          </motion.article>
        );
      })}
    </section>
  );
}

function whatsappContactUrl(phone: string | null): string | null {
  if (!phone || phone.includes('@')) return null;
  let digits = phone.trim().replace(/[\s()+.\-]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith('0') && digits.length === 10) digits = `94${digits.slice(1)}`;
  return /^[1-9]\d{7,14}$/.test(digits) ? `https://wa.me/${digits}` : null;
}

type Conversation = {
  inquiry: {
    id: string; status: string; product_interest: string | null; started_at: string;
    thi_customers: { jid: string; phone: string | null; display_name: string | null } |
      Array<{ jid: string; phone: string | null; display_name: string | null }> | null;
  };
  messages: Array<{
    id: string; body: string; direction: string; source: string;
    media_type: string | null; whatsapp_at: string | null;
    observed_at: string; delivery_status: string;
  }>;
};

const chatRevealSpring = { type: "spring", stiffness: 430, damping: 31, mass: 0.7 } as const;
const chatBottomThreshold = 48;

function LiveConversation({ inquiryId, accessToken, onSent }: {
  inquiryId: string | null; accessToken: string; onSent: () => void;
}) {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [draft, setDraft] = useState('');
  const draftInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  const sendId = useRef<string | null>(null);
  const [messageArea, animateBubble] = useAnimate<HTMLDivElement>();
  const reducedMotion = useReducedMotion();
  const seenMessageIds = useRef<Set<string> | null>(null);
  const nearBottom = useRef(true);
  const lastScrollTop = useRef(0);
  const pendingReply = useRef<{
    text: string; confirmed: boolean; appeared: boolean; follow: boolean; expiresAt: number;
  } | null>(null);
  const fetchedMessages = conversation?.messages;
  const messages = useMemo(() => fetchedMessages && Array.from(
    new Map(fetchedMessages.map(message => [message.id, message])).values(),
  ), [fetchedMessages]);

  useLayoutEffect(() => {
    const area = messageArea.current;
    if (!area || !messages) return;
    const initialLoad = seenMessageIds.current === null;
    const seen = seenMessageIds.current ?? new Set<string>();
    const arrivals = new Set<string>();
    if (pendingReply.current && performance.now() > pendingReply.current.expiresAt) pendingReply.current = null;
    const reply = pendingReply.current;

    for (const message of messages) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      if (initialLoad) continue;
      arrivals.add(message.id);
      // the send response and history use different IDs. Match the confirmed text only against new dashboard replies
      if (reply && message.direction === "outbound" && message.source === "manual_dashboard" && message.body === reply.text) {
        reply.appeared = true;
      }
    }
    seenMessageIds.current = seen;

    if (!reducedMotion && arrivals.size) {
      for (const bubble of area.querySelectorAll<HTMLElement>("[data-message-id]")) {
        if (arrivals.has(bubble.dataset.messageId ?? "")) {
          void animateBubble(bubble, { opacity: [0.82, 1], scale: [0.97, 1], y: [5, 0] }, chatRevealSpring);
        }
      }
    }

    const confirmedReplyAppeared = reply?.confirmed && reply.appeared;
    if (confirmedReplyAppeared) pendingReply.current = null;
    if (initialLoad || (confirmedReplyAppeared && reply.follow) || (arrivals.size > 0 && nearBottom.current)) {
      area.scrollTo({ top: area.scrollHeight, behavior: initialLoad || reducedMotion ? "instant" : "smooth" });
      lastScrollTop.current = area.scrollTop;
    }
  }, [messages, messageArea, animateBubble, reducedMotion]);

  const reload = useCallback(async () => {
    if (!inquiryId) return;
    const id = ++requestId.current;
    setLoading(true);
    try {
      const response = await fetch(`/api/conversations/${inquiryId}`, {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
      });
      const data: Conversation | {error: string} = await response.json();
      if (!response.ok || 'error' in data) throw new Error('error' in data ? data.error : 'Unable to load chat');
      if (id === requestId.current) {
        setConversation(data);
        if (!sendId.current) setError('');
      }
    } catch (cause) {
      if (id === requestId.current) setError(cause instanceof Error ? cause.message : 'Unable to load chat');
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [inquiryId, accessToken]);

  useEffect(() => {
    if (!inquiryId) return;
    void reload();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, 5000);
    return () => { window.clearInterval(interval); requestId.current += 1; };
  }, [inquiryId, reload]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!inquiryId || !text || sending) return;
    sendId.current ??= crypto.randomUUID();
    const reply = { text, confirmed: false, appeared: false, follow: true, expiresAt: performance.now() + 30_000 };
    pendingReply.current = reply;
    setSending(true);
    setError('');
    try {
      const response = await fetch(`/api/conversations/${inquiryId}`, {
        method: 'POST', headers: {
          Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text, idempotencyKey: sendId.current }),
      });
      const data: { success?: boolean; error?: string } = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Could not send reply');
      reply.confirmed = true;
      sendId.current = null;
      setDraft('');
      await reload();
      onSent();
    } catch (cause) {
      if (pendingReply.current === reply) pendingReply.current = null;
      setError(cause instanceof Error ? cause.message : 'Reply status unknown. Refresh the chat.');
    } finally { setSending(false); }
  }

  const customer = conversation && (Array.isArray(conversation.inquiry.thi_customers)
    ? conversation.inquiry.thi_customers[0] : conversation.inquiry.thi_customers);
  const blocked = conversation?.inquiry.status === 'bot_active' || conversation?.inquiry.status === 'resolved';
  return (
    <motion.section id="live-conversation" className={styles.panel} aria-label="Live Conversation"
      initial={inquiryId && !reducedMotion ? { opacity: 0.82, y: 8, scale: 0.985 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }} transition={chatRevealSpring}>
      <div className={styles.panelHeading}>
        <h2><MessageCircle size={21} /> Live Conversation</h2>
        <span className={styles.panelHint}>{inquiryId ? 'Recent messages · live updates' : 'Choose a pending chat'}</span>
      </div>
      {!inquiryId ? (
        <div className={styles.chatPlaceholder}>
          <div className={styles.chatIcon}><MessageCircle size={27} /></div>
          <strong>Customer conversations</strong>
          <p>Click Open chat on a pending inquiry to view messages and send a text reply.</p>
        </div>
      ) : (
        <div className={styles.liveChat}>
          <div className={styles.chatCustomer}>
            <span className={styles.customerAvatar}>{(customer?.display_name || 'C').slice(0,1).toUpperCase()}</span>
            <div><strong>{customer?.display_name || 'Customer'}</strong><small>{customer?.phone || 'Number unavailable'}</small></div>
            <span className={styles.chatMode}>{conversation?.inquiry.status === 'bot_active' ? 'Bot active' : conversation?.inquiry.status === 'resolved' ? 'Resolved' : 'Human conversation'}</span>
          </div>
          {conversation?.inquiry.product_interest && <p className={styles.chatInterest}>Interest: {conversation.inquiry.product_interest}</p>}
          <div ref={messageArea} className={styles.chatMessages} role="log" aria-live="polite" aria-label="Recent WhatsApp messages"
            onScroll={({ currentTarget: area }) => {
              const top = area.scrollTop;
              nearBottom.current = area.scrollHeight - area.clientHeight - top <= chatBottomThreshold;
              if (pendingReply.current && !nearBottom.current && Math.abs(top - lastScrollTop.current) > 1) {
                pendingReply.current.follow = false;
              }
              lastScrollTop.current = top;
            }}>
            {messages?.map(message => (
              <div key={message.id} data-message-id={message.id} className={`${styles.chatBubble} ${message.direction === 'outbound' ? styles.chatOutgoing : styles.chatIncoming}`}>
                <div>{message.body || (message.media_type ? `[${message.media_type}]` : 'Message')}</div>
                <small>{message.direction === 'outbound' ? message.source === 'bot' ? 'Bot' : message.source === 'manual_phone' ? 'Sales · phone' : message.source === 'manual_dashboard' ? 'Sales · dashboard' : 'Outgoing' : 'Customer'} · {new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit' }).format(new Date(message.whatsapp_at || message.observed_at))}</small>
              </div>
            ))}
            {loading && !conversation && <p className={styles.chatFeedback}>Loading messages…</p>}
            {conversation?.messages.length === 0 && <p className={styles.chatFeedback}>No messages recorded for this inquiry.</p>}
          </div>
          <form onSubmit={send} className={styles.chatComposer}>
            <label className={styles.srOnly} htmlFor="thi-chat-reply">Text reply to customer</label>
            <EmojiPicker key={String(inquiryId) + String(!conversation || blocked || sending)} inputRef={draftInput} draft={draft}
              disabled={!conversation || blocked || sending} onChange={value => { setDraft(value); sendId.current = null; setError(''); }} />
            <input ref={draftInput} id="thi-chat-reply" value={draft} maxLength={3000} placeholder={blocked ? 'Customer is using the bot or chat is resolved' : 'Reply to customer…'}
              disabled={!conversation || blocked || sending} onChange={event => { setDraft(event.target.value); sendId.current = null; setError(''); }} />
            <button type="submit" aria-label="Send message" title={sending ? 'Sending…' : 'Send message'}
              disabled={!conversation || blocked || sending || !draft.trim()}>
              {sending ? <LoaderCircle size={18} aria-hidden="true" /> : <SendHorizontal size={18} aria-hidden="true" />}
            </button>
            <span className={styles.srOnly} role="status">{sending ? 'Sending message…' : ''}</span>
          </form>
          {error && <p className={styles.chatError} role="alert">{error} <button type="button" onClick={() => void reload()}>Refresh chat</button></p>}
          <p className={styles.chatNotice}>Text only. Replies are sent through the linked WhatsApp account and recorded in this chat.</p>
        </div>
      )}
    </motion.section>
  );
}

function OverviewPreview({ liveData, isLoading, nowMs, range, onRangeChange, selectedInquiryId, accessToken, onOpenChat, onOpenInbox, onSent }: {
  liveData: DashboardStats | null;
  isLoading?: boolean;
  nowMs: number | null;
  range: DashboardRange;
  onRangeChange: (range: DashboardRange) => void;
  selectedInquiryId: string | null;
  accessToken: string;
  onOpenChat: (id: string) => void;
  onOpenInbox: () => void;
  onSent: () => void;
}) {
  const chart = liveData?.range === range ? liveData.daily : [];
  const statuses = liveData?.status ?? { bot: 0, human: 0, pending: 0, resolved: 0 };
  const pendingList = liveData?.pendingItems.slice(0, PENDING_PREVIEW_LIMIT) ?? [];
  const pendingOverflow = liveData?.pendingOverflow;
  const queueOrder = pendingList.map(item => item.id).join(",");
  const reducedMotion = useReducedMotion();
  return (
    <>
      <KpiCards liveData={liveData} />
      <motion.div className={styles.analyticsGrid} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: 0.15 }}>
        <section className={styles.panel}>
          <div className={`${styles.panelHeading} ${styles.chartHeading}`}>
            <h2><BarChart3 size={21} /> Daily Inquiries</h2>
            <GooeyNav items={chartRanges} activeIndex={chartRanges.findIndex(option => option.value === range)}
              onChange={index => onRangeChange(chartRanges[index].value)} ariaLabel="Daily inquiries date range"
              className={styles.chartFilters} theme="light" size="md" frame color="#007e43" activeTextColor="#fff"
              particleCount={15} spread={56} animationTime={600} timeVariance={300}
              gooeyness={0.5} wobble={0.5} hoverEffect />
          </div>
          <p className={styles.chartSubtitle}>Inquiries with customer messages</p>
          {chart.length ? (
            <DailyInquiriesChart daily={chart} range={range} />
          ) : <div className={styles.chartEmpty}>{isLoading ? 'Loading live daily inquiries…' : 'Daily inquiries unavailable.'}</div>}
        </section>
        <section className={styles.panel}>
          <div className={styles.panelHeading}><h2><Activity size={21} /> Inquiry Status</h2><span className={styles.panelHint}>All recorded inquiries</span></div>
          <InquiryStatusChart {...statuses} />
        </section>
      </motion.div>
      <div className={styles.lowerGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHeading}><h2><Clock3 size={21} /> Pending Sales Replies</h2><span className={styles.panelHint}>Longest waiting first</span></div>
          <motion.div className={styles.tableScroll} layoutScroll>
            <table className={styles.previewTable}>
              <thead><tr><th>Customer</th><th>Contact number</th><th>Pending message</th><th>Waiting since (SL)</th><th>Status</th><th>Contact</th></tr></thead>
              <tbody>{pendingList.map((item, index) => {
                const waitStarted = Date.parse(item.startedAt);
                const urgent = nowMs !== null && Number.isFinite(waitStarted) && nowMs - waitStarted > 15 * 60_000;
                const contactUrl = whatsappContactUrl(item.phone);
                const pinned = index === 0;
                return (
                  <motion.tr key={item.id} className={pinned ? `${styles.pendingRow} ${styles.pinnedRow}` : styles.pendingRow}
                    layout={pinned || reducedMotion ? false : "position"} layoutDependency={queueOrder}
                    initial={pinned || reducedMotion ? false : { opacity: 0, y: 6, filter: "blur(2px)" }}
                    animate={{ opacity: 1, y: 0, filter: "none", transitionEnd: { filter: "none" } }}
                    transition={{ duration: pinned || reducedMotion ? 0 : 0.24, ease: "easeOut" }}>
                    <td><span className={styles.customerAvatar}>{item.name.slice(0,1).toUpperCase()}</span>{item.name}</td>
                    <td className={styles.customerPhone}>{item.phone || 'Number unavailable'}</td>
                    <td className={styles.messageCell}>
                      {item.product !== 'General inquiry' && <strong className={styles.productInterest}>{item.product}</strong>}
                      <span className={styles.pendingMessage}>{item.pendingMessage || 'Customer message unavailable'}</span>
                    </td>
                    <td className={styles.waiting}>{new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Colombo',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(item.startedAt))}</td>
                    <td><span className={urgent ? styles.urgentTag : styles.pendingTag}>{urgent ? 'urgent' : 'pending'}</span></td>
                    <td>
                      <div className={styles.contactActions}>
                        <button className={styles.contactLink} type="button" title="Open chat" onClick={() => {
                          onOpenChat(item.id);
                          document.getElementById('live-conversation')?.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'nearest' });
                        }} aria-label={`Open dashboard chat with ${item.name}`}>
                          <MessageCircle size={16} aria-hidden="true" />
                        </button>
                        {contactUrl && (
                          <a href={contactUrl} target="_blank" rel="noopener noreferrer" className={styles.contactLink}
                            title="WhatsApp" aria-label={`Open WhatsApp chat with ${item.name}`}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                              <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.1-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.4-.2-2.9.8.8-2.8-.3-.5a8.2 8.2 0 1 1 7 3.9Z" />
                              <path d="M16.9 14.1c-.3-.1-1.7-.8-1.9-.9-.3-.1-.5-.1-.7.2l-.9 1c-.2.2-.3.2-.6.1a7.7 7.7 0 0 1-3.4-3c-.2-.3 0-.4.1-.6l.7-.8c.1-.2.1-.4 0-.6l-.9-2.1c-.1-.4-.3-.4-.5-.4h-.5c-.2 0-.5.1-.8.4a2.7 2.7 0 0 0-.8 2c0 1.2.8 2.3.9 2.5.1.2 1.7 2.7 4.3 3.9 2.2 1 2.7.8 3.2.7.5-.1 1.6-.6 1.8-1.3.2-.6.2-1 .1-1.1Z" />
                            </svg>
                          </a>
                        )}
                      </div>
                    </td>
                  </motion.tr>
                );
              })}{pendingList.length===0 && <tr><td colSpan={6}>No pending inquiry records.</td></tr>}</tbody>
            </table>
          </motion.div>
          {pendingOverflow && (
            <div className={styles.pendingOverflow}>
              <div className={styles.pendingOverflowText}>
                <strong>{pendingOverflow.count.toLocaleString()} more {pendingOverflow.count === 1 ? "inquiry" : "inquiries"}</strong>
                {pendingOverflow.newest && (
                  <p>Newest: {pendingOverflow.newest.name} · {pendingOverflow.newest.pendingMessage || "Customer message unavailable"}</p>
                )}
              </div>
              <button type="button" className={styles.showMorePending} onClick={onOpenInbox}>Show more <ArrowRight size={14} aria-hidden="true" /></button>
            </div>
          )}
        </section>
        <motion.div className={styles.conversationPanelSlot} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: 0.23 }}>
          <LiveConversation key={selectedInquiryId ?? 'empty'} inquiryId={selectedInquiryId} accessToken={accessToken} onSent={onSent} />
        </motion.div>
      </div>
    </>
  );
}

export default function DashboardStep2({ liveData, isLoading, range, onRangeChange, accessToken, onSent, onRefresh, onSignOut, onSessionExpired, statusMessage }: {
  liveData: DashboardStats | null;
  isLoading?: boolean;
  range: DashboardRange;
  onRangeChange: (range: DashboardRange) => void;
  accessToken: string;
  onSent: () => void;
  onRefresh: () => void;
  onSignOut: () => void;
  onSessionExpired?: (token: string) => void;
  statusMessage?: string;
}) {
  const { role: dashboardRole, error: dashboardAccessError } = useDashboardRole(accessToken);
  const [active, setActive] = useState<DashboardSection | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [selectedInquiryId, setSelectedInquiryId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [customersRefresh, setCustomersRefresh] = useState(0);
  const [salesTeamRefresh, setSalesTeamRefresh] = useState(0);
  const [slaRefresh, setSlaRefresh] = useState(0);
  const [targetCustomer, setTargetCustomer] = useState<InboxItem | null>(null);

  //products-page
  const [productsRefresh, setProductsRefresh] = useState(0);

  //settings-page
  const [settingsRefresh, setSettingsRefresh] = useState(0);

  //live-chat
  const inbox = useLiveInbox(accessToken, onSessionExpired);

  useEffect(() => {
    const restoreSection = () => {
      const section = new URLSearchParams(window.location.search).get("section");
      const requested = dashboardNavigation.find(item => item.key === section)?.key ?? "overview";
      if (dashboardRole === "manager" && requested === "settings") {
        const url = new URL(window.location.href);
        url.searchParams.set("section", "overview");
        window.history.replaceState(null, "", url);
        setActive("overview");
      } else {
        setActive(requested);
      }
      if (section !== "inbox") setTargetCustomer(null);
    };
    restoreSection();
    window.addEventListener("popstate", restoreSection);
    return () => window.removeEventListener("popstate", restoreSection);
  }, [dashboardRole]);

  function selectSection(section: DashboardSection) {
    if (dashboardRole === "manager" && section === "settings") return;
    if (section === active) return;
    const url = new URL(window.location.href);
    url.searchParams.set("section", section);
    window.history.pushState(null, "", url);
    setActive(section);
  }

  function openCustomerChat(target: CustomerChatTarget) {
    setTargetCustomer({
      customer_id: target.customerId,
      inquiry_id: target.inquiryId,
      display_name: target.displayName,
      phone: target.phone,
      status: target.status ?? "resolved",
      product_interest: null,
      last_message: target.lastMessage,
      last_message_at: target.lastMessageAt ?? "",
      unread_count: 0,
      pending_requested_at: target.pendingRequestedAt,
    });
    selectSection("inbox");
  }
  
  useEffect(() => {
    const updateClock = () => setNowMs(Date.now());
    updateClock();
    const timer = window.setInterval(updateClock, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    try { setSidebarCollapsed(window.localStorage.getItem('thi-sidebar-collapsed') === 'true'); }
    catch { /* storage may be unavailable in private browsing */ }
  }, []);
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    try { window.localStorage.setItem('thi-sidebar-collapsed', String(next)); }
    catch { /* the sidebar still works without persistence */ }
  };
  const currentLabel = active === "overview" ? "Sales Overview" : dashboardNavigation.find((x) => x.key === active)?.label || "Dashboard";
  const showInbox = active === "inbox";

  //customer-page
  const showCustomers = active === "customers";
  if (dashboardAccessError) return <div className={styles.shell} role="alert">{dashboardAccessError}</div>;
  if (active === null || !dashboardRole || (dashboardRole === "manager" && active === "settings"))
    return <div className={styles.shell} aria-busy="true" />;

  //sales-page
  const showTeam = active === "team";

  //SLA-page
  const showSla = active === "sla";
  const showProducts = active === "products";
  const showSettings = active === "settings";

  return (
  <MotionConfig reducedMotion="user">
    <div className={styles.shell}>
      <DashboardSidebar
        active={active}
        role={dashboardRole}
        onSelect={section => {
          if (section !== "inbox") setTargetCustomer(null);
          selectSection(section);
        }}
        mobileOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        onSignOut={onSignOut}
        collapsed={sidebarCollapsed}
        onToggle={toggleSidebar}
        inboxUnread={inbox.totalUnread}
      />

      <main className={showInbox ? `${styles.main} ${styles.inboxMain}` : styles.main}>
        <Header
          title={currentLabel}
          compact={showInbox}
          hideSubtitle={showCustomers || showTeam || showProducts || showSettings}
          onOpenNav={() => setMobileOpen(true)}
          onRefresh={() => {
            if (showInbox) void inbox.refresh();

            //customer-page
            if (showCustomers) setCustomersRefresh(value => value + 1);

            //sla-page
            if (showSla) setSlaRefresh(value => value + 1);

            //products-page
            if (showProducts) setProductsRefresh(value => value + 1);

            //sales-team 
            if (showTeam) setSalesTeamRefresh(value => value + 1);

            //settings-page
            if (showSettings) setSettingsRefresh(value => value + 1);

            onRefresh();
          }}
          refreshing={!!isLoading}
        />

        {!showInbox && !showCustomers && !showTeam && !showSla && !showProducts && !showSettings && <div
          className={`${styles.demoNotice} ${statusMessage ? styles.noticeError : ""}`}
          role={statusMessage ? "alert" : "status"}
        >
          {statusMessage ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
          {statusMessage ||
            (isLoading
              ? "Updating live statistics..."
              : liveData
                ? `Live Supabase records · refreshed ${new Intl.DateTimeFormat("en-GB", {
                    timeZone: "Asia/Colombo",
                    hour: "2-digit",
                    minute: "2-digit",
                  }).format(new Date(liveData.refreshedAt))} SL time`
                : "No authorized data loaded. No sample statistics are shown.")}
        </div>}

        {active === "overview" ? (
          <OverviewPreview
            liveData={liveData}
            isLoading={isLoading}
            nowMs={nowMs}
            range={range}
            onRangeChange={onRangeChange}
            selectedInquiryId={selectedInquiryId}
            accessToken={accessToken}
            onOpenChat={setSelectedInquiryId}
            onOpenInbox={() => selectSection("inbox")}
            onSent={onSent}
          />
        ) : showInbox ? (
          <div className={styles.inboxContent}>
            {(inbox.error || statusMessage) && (
              <p className={styles.inboxRetry} role="status">
                {inbox.error || statusMessage}{" "}
                <button type="button" onClick={() => { void inbox.refresh(); onRefresh(); }}>Retry</button>
              </p>
            )}
            <LiveInbox accessToken={accessToken} inbox={inbox} nowMs={nowMs}
              targetCustomer={targetCustomer} onSent={onSent} />
          </div>

          //customers-page
        ) : showCustomers ? (
          <CustomersPage accessToken={accessToken} nowMs={nowMs} refreshSignal={customersRefresh}
            onOpenChat={openCustomerChat} />

          //sales-page
        ) : showTeam ? (
          <SalesTeamPage accessToken={accessToken} refreshSignal={salesTeamRefresh} />

          //SLA page
        ) : showSla ? (
          <SlaAnalyticsPage accessToken={accessToken} refreshSignal={slaRefresh}
          nowMs={nowMs} onOpenChat={openCustomerChat}
          onOpenInbox={() => selectSection("inbox")} />
        
          //products-page
        ) : showProducts ? (
          <ProductsPage accessToken={accessToken} refreshSignal={productsRefresh} />

          //settins-page
        ) : showSettings && dashboardRole === "admin" ? (
           <BotSettingsPage accessToken={accessToken} refreshSignal={settingsRefresh} />
           
        ) : (
          <section className={styles.emptyPage}>
            <div className={styles.emptyPageIcon}><ArrowRight size={28} /></div>
            <h2>{currentLabel}</h2>
            <p>This section will be implemented in the next development steps. The navigation is ready.</p>
            <button type="button" onClick={() => selectSection("overview")}>Back to Overview</button>
          </section>
        )}
      </main>
    </div>
  </MotionConfig>
);
}
