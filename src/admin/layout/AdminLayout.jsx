import { useEffect, useRef, useState } from "react";
import { COMPANY } from "../../data/company.js";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import Logo from "../../components/brand/Logo.jsx";
import Icon from "../../components/ui/Icon.jsx";
import ModeLegend from "../components/ModeLegend.jsx";
import AdminSearch from "./AdminSearch.jsx";
import { UndoProvider } from "../components/UndoToast.jsx";
import { NAV_GROUPS, navCounter } from "../lib/adminNav.js";
import { OverviewContext, useAdminSession } from "../lib/adminSession.js";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { useMinWidth } from "../lib/adminHooks.js";
import styles from "./AdminLayout.module.css";

/**
 * The panel's frame (spec §3, §6.4, D10): the customer Shell's dark top bar,
 * a 248px dark sidebar from 1024px, a "תפריט" drawer below that. No bottom
 * tab bar — the product has none, and the owner did not recognise the old
 * panel as his product (7.12).
 *
 * admin_overview() is polled here once a minute while the tab is visible and
 * shared through OverviewContext: the sidebar's red counters and the overview
 * screen read the same answer (D9 — one poll, not two).
 */
export default function AdminLayout() {
  const session = useAdminSession();
  const overview = useAdminQuery("admin_overview", {}, { pollMs: 60_000 });
  const wide = useMinWidth(1024);
  const tablet = useMinWidth(768);
  const [drawer, setDrawer] = useState(false);
  const menuBtn = useRef(null);
  const location = useLocation();

  // A route change closes the drawer (the link inside it was the way out).
  const [path, setPath] = useState(location.pathname);
  if (path !== location.pathname) {
    setPath(location.pathname);
    if (drawer) setDrawer(false);
  }
  // Growing past 1024px with the drawer open: the sidebar takes over.
  if (wide && drawer) setDrawer(false);

  return (
    <OverviewContext.Provider value={overview}>
      <UndoProvider>
        <div className={styles.root}>
          <a href="#admin-main" className={styles.skip}>דילוג לתוכן</a>
          <header className={styles.topbar}>
            {!wide && (
              <button ref={menuBtn} type="button" className={styles.menuBtn} onClick={() => setDrawer(true)}
                aria-expanded={drawer} aria-controls="admin-drawer">
                <Icon name="list" size={20} />
                <span>תפריט</span>
              </button>
            )}
            <Link to="/admin/dashboard" className={styles.brand} aria-label={`${COMPANY.name} · ניהול — לסקירה`}>
              <Logo tone="dark" className={styles.logo} decorative />
              <span className={styles.brandSub}>ניהול</span>
            </Link>
            {tablet ? <AdminSearch /> : <span className={styles.spacer} />}
            {tablet && <span className={styles.spacer} />}
            {!tablet && <AdminSearch compact />}
            {session.email && <bdi dir="ltr" className={styles.who} title={session.email}>{session.email}</bdi>}
            <button type="button" className={styles.signOut} onClick={session.signOut}>יציאה</button>
          </header>
          {!session.migrated && (
            <p className={styles.banner} role="status">
              השרת עוד לא עודכן לגרסה החדשה של הפאנל — חלק מהמסכים יציגו &apos;מחכה לעדכון&apos;.
            </p>
          )}
          <div className={styles.body}>
            {wide && (
              <aside className={styles.sidebar} aria-label="ניווט בפאנל">
                <Nav overview={overview.data} />
                <div className={styles.legend}><ModeLegend tone="dark" /></div>
              </aside>
            )}
            <main id="admin-main" className={styles.main} tabIndex={-1}>
              <Outlet />
            </main>
          </div>
          {!wide && drawer && <Drawer overview={overview.data} onClose={() => setDrawer(false)} returnTo={menuBtn} />}
        </div>
      </UndoProvider>
    </OverviewContext.Provider>
  );
}

function Nav({ overview }) {
  return (
    <nav className={styles.nav}>
      {NAV_GROUPS.map((g, gi) => (
        <div key={g.label ?? gi} className={styles.group}>
          {g.label && <p className={styles.groupLabel}>{g.label}</p>}
          <ul className={styles.items}>
            {g.items.map((item) => {
              const n = navCounter(item, overview);
              return (
                <li key={item.key}>
                  {item.live ? (
                    <NavLink to={item.path} className={({ isActive }) => `${styles.item} ${isActive ? styles.active : ""}`}>
                      <Icon name={item.icon} size={18} />
                      <span className={styles.itemLabel}>{item.label}</span>
                      {n > 0 && <span className={styles.counter} aria-label={`${n.toLocaleString("he-IL")} חדשים`}>{n > 99 ? "99+" : n.toLocaleString("he-IL")}</span>}
                    </NavLink>
                  ) : (
                    <span className={`${styles.item} ${styles.pending}`} aria-disabled="true">
                      <Icon name={item.icon} size={18} />
                      <span className={styles.itemLabel}>{item.label}</span>
                      <span className={styles.badge}>{item.badge}</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/* The menu below 1024px: a modal panel from the inline-start edge. Focus is
   trapped inside, the page under it does not scroll, Esc or a tap on the scrim
   closes it, and focus goes back to the "תפריט" button. */
function Drawer({ overview, onClose, returnTo }) {
  const panel = useRef(null);
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    const back = returnTo?.current;
    panel.current?.querySelector("button, a")?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab") return;
      const f = panel.current?.querySelectorAll("a[href], button:not([disabled])");
      if (!f?.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      html.style.overflow = prev;
      back?.focus?.();
    };
  }, [onClose, returnTo]);
  return (
    <div className={styles.scrim} onClick={onClose} data-testid="drawer-scrim">
      <div id="admin-drawer" ref={panel} className={styles.drawer} role="dialog" aria-modal="true" aria-label="תפריט"
        onClick={(e) => e.stopPropagation()}>
        <div className={styles.drawerHead}>
          <span className={styles.drawerTitle}>תפריט</span>
          <button type="button" className={styles.drawerClose} onClick={onClose} aria-label="סגירת התפריט"><Icon name="close" size={20} /></button>
        </div>
        <Nav overview={overview} />
        <div className={styles.legend}><ModeLegend tone="dark" /></div>
      </div>
    </div>
  );
}
