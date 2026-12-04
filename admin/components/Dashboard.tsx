"use client";

import {useEffect,useState } from "react";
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

const dailyCounts = [36, 28, 41, 38, 45, 39, 42];
const dayLabels = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
const previewInquiries = [
  { name: "Customer A", product: "Samsung Smart TV", waiting: "12 min", status: "Urgent" },
  { name: "Customer B", product: "Bluetooth Speaker", waiting: "7 min", status: "Pending" },
  { name: "Customer C", product: "Air Conditioner", waiting: "4 min", status: "Pending" },
];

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
  
const [date, setDate] = useState("Loading date...");

useEffect(() => {
  const formattedDate = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date());

  setDate(formattedDate);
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
        <span className={styles.demoChip}><WifiOff size={17} /> Demo mode</span>
        <span className={styles.botChip}><Activity size={17} /> Bot trigger: /bot</span>
      </div>
    </header>
  );
}

function KpiCards() {
  return (
    <section className={styles.kpiGrid} aria-label="Dashboard summary, sample data">
      {metrics.map((metric) => {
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
  );1
}

function OverviewPreview() {
  return (
    <>
      <KpiCards />
      <div className={styles.analyticsGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHeading}>
            <h2><BarChart3 size={21} /> Daily Inquiries</h2>
            <span className={styles.panelHint}>Last 7 days · Demo</span>
          </div>
          <div className={styles.barChart} role="img" aria-label="Sample inquiries across seven days">
            {dailyCounts.map((count, i) => (
              <div className={styles.barColumn} key={dayLabels[i]}>
                <span className={styles.barValue}>{count}</span>
                <div className={styles.barTrack}><div className={`${styles.barFill} ${i === 6 ? styles.barLast : ""}`} style={{ height: `${(count / 50) * 100}%` }} /></div>
                <span className={styles.barDay}>{dayLabels[i]}</span>
              </div>
            ))}
          </div>
        </section>
        <section className={styles.panel}>
          <div className={styles.panelHeading}><h2><Activity size={21} /> Inquiry Status</h2><span className={styles.panelHint}>Demo</span></div>
          <div className={styles.donutRow}>
            <div className={styles.donutChart}><div className={styles.donutCenter}><strong>1,284</strong><span>Inquiries</span></div></div>
            <div className={styles.legend}>
              <div><i className={styles.dotGreen} />Bot handled <b>54%</b></div>
              <div><i className={styles.dotBlue} />Human active <b>28%</b></div>
              <div><i className={styles.dotAmber} />Pending <b>6%</b></div>
              <div><i className={styles.dotPurple} />Resolved <b>12%</b></div>
            </div>
          </div>
        </section>
      </div>
      <div className={styles.lowerGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHeading}><h2><Clock3 size={21} /> Pending Sales Replies</h2><span className={styles.panelHint}>Preview · Step 3</span></div>
          <div className={styles.tableScroll}>
            <table className={styles.previewTable}>
              <thead><tr><th>Customer</th><th>Product interest</th><th>Waiting</th><th>Status</th></tr></thead>
              <tbody>{previewInquiries.map((item) => (
                <tr key={item.name}><td><span className={styles.customerAvatar}>{item.name.slice(-1)}</span>{item.name}</td>
                  <td>{item.product}</td><td className={styles.waiting}>{item.waiting}</td>
                  <td><span className={item.status === "Urgent" ? styles.urgentTag : styles.pendingTag}>{item.status}</span></td></tr>
              ))}</tbody>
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

export default function DashboardStep2() {
  const [active, setActive] = useState<Section>("overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const currentLabel = active === "overview" ? "Sales Overview" : navigation.find((x) => x.key === active)?.label || "Dashboard";

  return (
    <div className={styles.shell}>
      <Sidebar active={active} onSelect={setActive} mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <main className={styles.main}>
        <Header title={currentLabel} onOpenNav={() => setMobileOpen(true)} />
        <div className={styles.demoNotice}><CheckCircle2 size={16} /> Step 2 preview — all numbers below are sample data. No WhatsApp or Supabase messages are sent.</div>
        {active === "overview" ? <OverviewPreview /> : (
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
