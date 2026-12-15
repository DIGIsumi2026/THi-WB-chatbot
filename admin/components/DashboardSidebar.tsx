"use client";

import { useState } from "react";
import Image from "next/image";
import { motion } from "motion/react";
import {
  BarChart3, Headphones, LayoutDashboard,
  LogOut, MessagesSquare, Package, PanelLeft, PanelLeftDashed, Settings2, UsersRound,
  type LucideIcon,
} from "lucide-react";
import { imageAssets } from "../assets/imageassets";
import styles from "./DashboardSidebar.module.css";

export type DashboardSection =
  | "overview" | "inbox" | "customers" | "team" | "sla" | "products" | "settings";

type NavItem = { key: DashboardSection; label: string; icon: LucideIcon };

export const dashboardNavigation: NavItem[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "inbox", label: "Live Inbox", icon: MessagesSquare },
  { key: "customers", label: "Customers", icon: UsersRound },
  { key: "team", label: "Sales Team", icon: Headphones },
  { key: "sla", label: "SLA Analytics", icon: BarChart3 },
  { key: "products", label: "Products", icon: Package },
  { key: "settings", label: "Bot & Settings", icon: Settings2 },
];

export default function DashboardSidebar({
  active, onSelect, mobileOpen, onClose, onSignOut, collapsed, onToggle, inboxUnread,
}: {
  active: DashboardSection;
  onSelect: (section: DashboardSection) => void;
  mobileOpen: boolean;
  onClose: () => void;
  onSignOut: () => void;
  collapsed: boolean;
  onToggle: () => void;
  inboxUnread: number;
}) {
  // clicking the toggle while hovered should collapse it immediately.
  const [hoverLock, setHoverLock] = useState(false);

  return (
    <>
      {mobileOpen && <button type="button" className={styles.backdrop}
        aria-label="Close navigation" onClick={onClose} />}
      <aside
        className={`${styles.sidebar} ${collapsed ? styles.sidebarCompact : ""} ${mobileOpen ? styles.sidebarOpen : ""} ${hoverLock ? styles.hoverLock : ""}`}
        onMouseLeave={() => setHoverLock(false)}
      >
        <div className={styles.brandArea}>
          <Image src={imageAssets.thiLogo} alt="THi" width={233} height={135} className={styles.brandLogo} priority />
          <span className={styles.brandCaption}>WhatsApp Sales Dashboard</span>
        </div>

        <nav className={styles.navigation} aria-label="Dashboard navigation">
          {dashboardNavigation.map(({ key, label, icon: Icon }) => (
            <button key={key} type="button"
              className={`${styles.navItem} ${active === key ? styles.navActive : ""}`}
              aria-label={label} aria-current={active === key ? "page" : undefined}
              title={collapsed ? label : undefined}
              onClick={() => { onSelect(key); onClose(); }}>
              <Icon size={20} strokeWidth={2} aria-hidden="true" />
              <span className={styles.navLabel}>{label}</span>
              {key === "inbox" && inboxUnread > 0 && (
                <span className={styles.navCount}>{inboxUnread > 99 ? "99+" : inboxUnread}</span>
              )}
            </button>
          ))}
        </nav>

        <div className={styles.sidebarFooter}>
          <button type="button" className={`${styles.footerButton} ${styles.toggleButton}`}
            onClick={() => { setHoverLock(true); onToggle(); }}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            <span className={styles.toggleIcon} aria-hidden="true">
              <PanelLeft size={20} className={styles.collapseIcon} />
              <PanelLeftDashed size={20} className={styles.expandIcon} />
            </span>
            <span className={styles.footerLabel}>{collapsed ? "Expand sidebar" : "Collapse sidebar"}</span>
          </button>
          <div className={styles.profileRow} title={collapsed ? "THi Admin" : undefined}>
            <div className={styles.profileAvatar} aria-hidden="true">A</div>
            <div className={styles.profileDetails}><strong>THi Admin</strong><small>Sales dashboard</small></div>
          </div>
          <motion.button type="button" className={`${styles.footerButton} ${styles.signOutButton}`}
            aria-label="Sign out" title={collapsed ? "Sign out" : undefined}
            onClick={onSignOut} whileTap={{ scale: 0.97 }}>
            <LogOut size={19} aria-hidden="true" />
            <span className={styles.footerLabel}>Sign out</span>
          </motion.button>
        </div>
      </aside>
    </>
  );
}
