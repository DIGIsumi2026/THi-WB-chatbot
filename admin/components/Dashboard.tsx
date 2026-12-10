"use client";

import { useEffect, useState, type CSSProperties } from "react";
import type { DashboardRange, DashboardStats } from "../app/lib/dashboard-types";
import type { LucideIcon } from "lucide-react";
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, BarChart3,
  CalendarDays, CheckCircle2, Clock3, Headphones, LayoutDashboard,
  Menu, MessageCircle, MessagesSquare, Package, Settings2,
  ShieldCheck, Timer, UsersRound, WifiOff, X,
} from "lucide-react";
import styles from "./Dashboard.module.css";

type Section = "overview" | "inbox" | "customers" | "team" | "sla" | "products" | "settings";
type NavItem = { key: Section; label: string; icon: LucideIcon; count?: number };

const navigation: NavItem[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "inbox", label: "Live Inbox", icon: MessagesSquare, count: 8 },
  { key: "customers", label: "Customers", icon: UsersRound },
  { key: "team", label: "Sales Team", icon: Headphones },
  { key: "sla", label: "SLA Analytics", icon: BarChart3 },
  { key: "products", label: "Products", icon: Package },
  { key: "settings", label: "Bot & Settings", icon: Settings2 },
];

const metrics: {
  label: string;
  value: string;
  detail: string;
  icon: LucideIcon;
  tone: "mint" | "blue" | "peach" | "lavender";
  movement?: "up" | "down";
}[] = [
  { label: "Today's Inquiries", value: "42", detail: "+20% vs yesterday", icon: MessageCircle, tone: "mint", movement: "up" },
  { label: "Total Inquiries", value: "1,284", detail: "+12% this month", icon: BarChart3, tone: "blue", movement: "up" },
  { label: "Pending Human Replies", value: "8", detail: "Requires sales response", icon: Clock3, tone: "peach" },
  { label: "Unique Customers", value: "31", detail: "+15% vs yesterday", icon: UsersRound, tone: "mint", movement: "up" },
  { label: "Average Human Reply", value: "6m 24s", detail: "2m 11s faster", icon: Timer, tone: "mint", movement: "down" },
  { label: "SLA Met", value: "92%", detail: "Target: 90% (≤ 15 min)", icon: ShieldCheck, tone: "lavender" },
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

function Sidebar({ active, onSelect, mobileOpen, onClose }: {
  active: Section;
  onSelect: (section: Section) => void;
  mobileOpen: boolean;
  onClose: () => void;
}) {
  return (
    <>
      {mobileOpen && <button className={styles.backdrop} aria-label="Close navigation" onClick={onClose} />}
      <aside className={`${styles.sidebar} ${mobileOpen ? styles.sidebarOpen : ""}`}>
        <div className={styles.brandArea}>
          <div className={styles.brandLogo}>TH<span>i</span><b>.</b></div>
          <div className={styles.brandCaption}>WhatsApp Sales Dashboard</div>
        </div>
        <nav className={styles.navigation} aria-label="Dashboard navigation">
          {navigation.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.key} type="button"
                className={`${styles.navItem} ${active === item.key ? styles.navActive : ""}`}
                aria-current={active === item.key ? "page" : undefined}
                onClick={() => { onSelect(item.key); onClose(); }}>
                <Icon size={20} strokeWidth={2} aria-hidden="true" />
                <span>{item.label}</span>
                {item.count !== undefined && <span className={styles.navCount}>{item.count}</span>}
              </button>
            );
          })}
        </nav>
        <div className={styles.sidebarFooter}>
          <div className={styles.profileAvatar}>A</div>
          <div><strong>THi Admin</strong><small>Interface preview</small></div>
        </div>
      </aside>
    </>
  );
}

function Header({ title, onOpenNav }: { title: string; onOpenNav: () => void }) {
  const [date, setDate] = useState("—");
  useEffect(() => {
    setDate(new Intl.DateTimeFormat("en-GB", {
      day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Colombo",
    }).format(new Date()));
  }, []);

  return (
    <header className={styles.header}>
      <div className={styles.headerTitleWrap}>
        <button type="button" className={styles.mobileMenu} onClick={onOpenNav} aria-label="Open navigation">
          <Menu size={23} />
        </button>
        <div>
          <div className={styles.eyebrow}>THi / Dashboard</div>
          <h1>{title}</h1>
          <p>WhatsApp inquiries, customer engagement and sales response performance.</p>
        </div>
      </div>
      <div className={styles.headerActions}>
        <span className={styles.dateChip}><CalendarDays size={17} /> {date}</span>
        <span className={styles.demoChip}><WifiOff size={17} /> Read-only data</span>
        <span className={styles.botChip}><Activity size={17} /> Bot trigger: /bot</span>
      </div>
    </header>
  );
}

function KpiCards({ liveData }: { liveData: DashboardStats | null }) {
  const averageMinutes = liveData?.averageHumanSeconds == null
    ? null
    : Math.round(Math.max(0, liveData.averageHumanSeconds) / 60);
  const cards = liveData ? [
    { ...metrics[0], value: liveData.today.toLocaleString(), detail: "Inquiries with messages today · SL" },
    { ...metrics[1], value: liveData.total.toLocaleString(), detail: "All recorded inquiries" },
    { ...metrics[2], value: liveData.pending.toLocaleString(), detail: "New, pending and assigned" },
    { ...metrics[3], value: liveData.uniqueCustomers.toLocaleString(), detail: "Customers who messaged today" },
    { ...metrics[4], value: averageMinutes === null ? "—" : `${averageMinutes.toLocaleString()} min`, detail: "Avg. completed human-response wait" },
    { ...metrics[5], value: liveData.slaPercent === null ? "—" : `${liveData.slaPercent}%`, detail: "Answered ≤ 15 min · pending excluded" },
  ] : metrics.map(m => ({...m,value:"—",detail:"Live data not loaded"}));
  return (
    <section className={styles.kpiGrid} aria-label="Dashboard summary, recorded data">
      {cards.map((metric) => {
        const Icon = metric.icon;
        return (
          <article key={metric.label} className={`${styles.kpiCard} ${styles[`tone_${metric.tone}`]}`}>
            <div className={styles.kpiHead}><Icon size={24} strokeWidth={2.15} /><span>{metric.label}</span></div>
            <div className={styles.kpiValue}>{metric.value}</div>
            <div className={styles.kpiDetail}>
              {metric.movement === "up" && <ArrowUpRight size={16} />}
              {metric.movement === "down" && <ArrowDownRight size={16} />}
              {metric.detail}
            </div>
          </article>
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

function OverviewPreview({ liveData, isLoading, nowMs, range, onRangeChange }: {
  liveData: DashboardStats | null;
  isLoading?: boolean;
  nowMs: number | null;
  range: DashboardRange;
  onRangeChange: (range: DashboardRange) => void;
}) {
  const chart = liveData?.range === range ? liveData.daily : [];
  const maxChart = Math.max(0, ...chart.map(x => x.count));
  const roughStep = Math.ceil(Math.max(1, maxChart) * 1.08 / 5);
  const tickStep = roughStep <= 5 ? roughStep : Math.ceil(roughStep / 5) * 5;
  const axisTop = tickStep * 5;
  const ticks = Array.from({length: 6}, (_, index) => (5 - index) * tickStep);
  const statuses = liveData?.status ?? {bot:0,human:0,pending:0,resolved:0};
  const statusTotal = Object.values(statuses).reduce((sum,value)=>sum+value,0);
  const pct = (value:number) => statusTotal ? Math.round(1000*value/statusTotal)/10 : 0;
  const split1 = pct(statuses.bot);
  const split2 = split1+pct(statuses.human);
  const split3 = split2+pct(statuses.pending);
  const statusGradient = statusTotal === 0 ? "#e5edf2" : `conic-gradient(#22af65 0 ${split1}%,#4b90f6 ${split1}% ${split2}%,#f4c044 ${split2}% ${split3}%,#9c75d4 ${split3}% 100%)`;
  const pendingList = liveData?.pendingItems ?? [];
  return (
    <>
      <KpiCards liveData={liveData} />
      <div className={styles.analyticsGrid}>
        <section className={styles.panel}>
          <div className={`${styles.panelHeading} ${styles.chartHeading}`}>
            <h2><BarChart3 size={21} /> Daily Inquiries</h2>
            <div className={styles.chartFilters} role="group" aria-label="Daily inquiries date range">
              {chartRanges.map(option => (
                <button key={option.value} type="button" className={`${styles.chartFilter} ${range === option.value ? styles.chartFilterActive : ''}`}
                  aria-pressed={range === option.value} onClick={() => onRangeChange(option.value)}>
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <p className={styles.chartSubtitle}>Inquiries with customer messages · Colombo time</p>
          {chart.length ? (
            <div className={styles.chartFrame} role="group" aria-label={`Daily inquiries for ${chartRanges.find(option => option.value === range)?.label}`}>
              <div className={styles.chartYAxis} aria-hidden="true">{ticks.map(value => <span key={value}>{value}</span>)}</div>
              <div className={styles.chartViewport}>
                <div className={styles.chartPlot} style={range === '7d' ? undefined : {minWidth: `${Math.max(720, chart.length * 34)}px`}}>
                  <div className={styles.chartBarsArea}>
                    <div className={styles.chartGridLines} aria-hidden="true">{ticks.map(value => <span key={value} />)}</div>
                    <div key={`${range}:${chart[0].date}:${chart.length}`} className={styles.chartColumns}
                      style={{gridTemplateColumns: `repeat(${chart.length}, minmax(0, 1fr))`}}>
                      {chart.map(({count,date}, index) => {
                        const height = `${Math.max(0, Math.min(100, count / axisTop * 100))}%`;
                        const showValue = range === '7d' || index % 5 === 0 || index === chart.length - 1;
                        const barStyle = {'--bar-height': height, '--bar-delay': `${Math.min(index, 12) * 28}ms`} as CSSProperties;
                        return (
                          <div className={styles.chartColumn} key={date} style={barStyle}
                            role="img" aria-label={`${shortChartDate(date)}: ${count} inquiries`} title={`${date}: ${count} inquiries`}>
                            {showValue && <span className={styles.chartCount}>{count}</span>}
                            <span className={`${styles.chartBar} ${index === chart.length - 1 ? styles.chartBarLast : ''}`} />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className={styles.chartXLabels} style={{gridTemplateColumns: `repeat(${chart.length}, minmax(0, 1fr))`}} aria-hidden="true">
                    {chart.map(({date,label}, index) => (
                      <div className={styles.chartXLabel} key={date}>
                        {(range === '7d' || index === 0 || index % 5 === 0 || index === chart.length - 1) && (
                          <><span>{range === '7d' ? label : shortChartDate(date)}</span>{range === '7d' && <span>{shortChartDate(date)}</span>}</>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : <div className={styles.chartEmpty}>{isLoading ? 'Loading live daily inquiries…' : 'Daily inquiries unavailable.'}</div>}
        </section>
        <section className={styles.panel}>
          <div className={styles.panelHeading}><h2><Activity size={21} /> Inquiry Status</h2><span className={styles.panelHint}>All recorded inquiries</span></div>
          <div className={styles.donutRow}>
            <div className={styles.donutChart} style={{background:statusGradient}}><div className={styles.donutCenter}><strong>{statusTotal.toLocaleString()}</strong><span>Inquiries</span></div></div>
            <div className={styles.legend}>
              <div><i className={styles.dotGreen} />Bot active <b>{pct(statuses.bot)}%</b></div>
              <div><i className={styles.dotBlue} />Human active <b>{pct(statuses.human)}%</b></div>
              <div><i className={styles.dotAmber} />Pending <b>{pct(statuses.pending)}%</b></div>
              <div><i className={styles.dotPurple} />Resolved <b>{pct(statuses.resolved)}%</b></div>
            </div>
          </div>
        </section>
      </div>
      <div className={styles.lowerGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHeading}><h2><Clock3 size={21} /> Pending Sales Replies</h2><span className={styles.panelHint}>Longest waiting first</span></div>
          <div className={styles.tableScroll}>
            <table className={styles.previewTable}>
              <thead><tr><th>Customer</th><th>Contact number</th><th>Pending message</th><th>Waiting since (SL)</th><th>Status</th><th>Contact</th></tr></thead>
              <tbody>{pendingList.map((item) => {
                const waitStarted = Date.parse(item.startedAt);
                const urgent = nowMs !== null && Number.isFinite(waitStarted) && nowMs - waitStarted > 15 * 60_000;
                const contactUrl = whatsappContactUrl(item.phone);
                return (
                  <tr key={item.id}>
                    <td><span className={styles.customerAvatar}>{item.name.slice(0,1).toUpperCase()}</span>{item.name}</td>
                    <td className={styles.customerPhone}>{item.phone || 'Number unavailable'}</td>
                    <td className={styles.messageCell}>
                      {item.product !== 'General inquiry' && <strong className={styles.productInterest}>{item.product}</strong>}
                      <span className={styles.pendingMessage}>{item.pendingMessage || 'Customer message unavailable'}</span>
                    </td>
                    <td className={styles.waiting}>{new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Colombo',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(item.startedAt))}</td>
                    <td><span className={urgent ? styles.urgentTag : styles.pendingTag}>{urgent ? 'urgent' : 'pending'}</span></td>
                    <td>{contactUrl ? (
                      <a className={styles.contactLink} href={contactUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open WhatsApp chat with ${item.name}`}>
                        <MessageCircle size={15} aria-hidden="true" /> Open chat
                      </a>
                    ) : <span className={styles.contactUnavailable}>—</span>}</td>
                  </tr>
                );
              })}{pendingList.length===0 && <tr><td colSpan={6}>No pending inquiry records.</td></tr>}</tbody>
            </table>
          </div>
        </section>
        <section className={styles.panel}>
          <div className={styles.panelHeading}><h2><MessagesSquare size={21} /> Live Conversation</h2><span className={styles.panelHint}>Coming in Step 3</span></div>
          <div className={styles.chatPlaceholder}>
            <div className={styles.chatIcon}><MessageCircle size={27} /></div>
            <strong>Customer conversations</strong>
            <p>We'll add the live inbox, message history, manual reply composer and Take Over controls next.</p>
          </div>
        </section>
      </div>
    </>
  );
}

export default function DashboardStep2({ liveData, isLoading, range, onRangeChange }: {
  liveData: DashboardStats | null;
  isLoading?: boolean;
  range: DashboardRange;
  onRangeChange: (range: DashboardRange) => void;
}) {
  const [active, setActive] = useState<Section>("overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    const updateClock = () => setNowMs(Date.now());
    updateClock();
    const timer = window.setInterval(updateClock, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const currentLabel = active === "overview" ? "Sales Overview" : navigation.find((x) => x.key === active)?.label || "Dashboard";

  return (
    <div className={styles.shell}>
      <Sidebar active={active} onSelect={setActive} mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <main className={styles.main}>
        <Header title={currentLabel} onOpenNav={() => setMobileOpen(true)} />
        <div className={styles.demoNotice}><CheckCircle2 size={16} /> {isLoading ? "Updating read-only statistics..." : liveData ? `Live Supabase records · refreshed ${new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Colombo",hour:"2-digit",minute:"2-digit"}).format(new Date(liveData.refreshedAt))} SL time` : "No authorized data loaded. No sample statistics are shown."}</div>
        {active === "overview" ? <OverviewPreview liveData={liveData} isLoading={isLoading} nowMs={nowMs} range={range} onRangeChange={onRangeChange} /> : (
          <section className={styles.emptyPage}>
            <div className={styles.emptyPageIcon}><ArrowRight size={28} /></div>
            <h2>{currentLabel}</h2>
            <p>This section will be implemented in the next development steps. The navigation is ready.</p>
            <button type="button" onClick={() => setActive("overview")}>Back to Overview</button>
          </section>
        )}
      </main>
    </div>
  );
}
