import { useState, useEffect, useRef } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth.js";
import { supabase } from "../lib/supabase.js";
import {
  getPlanLabel, getStatusLabel, getPlanLimits,
  PLAN_KEYS, getPlanMeta, getStatusMeta,
} from "../admin/lib/planConfig.js";
import { isPaidPlan, isStripeConfigured } from "../admin/lib/stripeConfig.js";
import { useBilling } from "../hooks/useBilling.js";
import { usePlan } from "../hooks/usePlan.js";
import { useSubscription } from "../hooks/useSubscription.js";
import styles from "./AccountScreen.module.css";
import PageHeader from "../components/ui/PageHeader.jsx";
import Loading from "../components/feedback/Loading.jsx";
import Icon from "../components/ui/Icon.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import { clearAllEventSideKeys } from "../utils/accountLeftovers.js";
import {
  userStorageKey, loadState, clearState, isCloudBacked, cloudHoldsEventData, holdsLocalOnlySketch,
} from "../utils/storage.js";
import { fmtShortDate } from "../utils/dateFormat.js";
import { authErrorMessage, isAuthInputError } from "../utils/authErrors.js";
import { openConsentSettings } from "../utils/consent.js";
import { analyticsConfigured } from "../lib/analytics.js";
import DailyPushSettings from "../components/notifications/DailyPushSettings.jsx";
import DeleteAccount from "../components/account/DeleteAccount.jsx";
import { FREE_RECORDS } from "../utils/packageRecords.js";


// ── Plan card feature rows ────────────────────────────────────────────────────

function planFeatures(key) {
  const l = getPlanLimits(key);
  const human = getPlanMeta(key)?.humanService;
  /* These rows have to DIFFER, and they had stopped: once maxGuests went to
     Infinity on every plan, `pro` and `enterprise` both rendered exactly
     "∞ אירועים" / "∞ אורחים" — byte-identical cards — and `free` differed from
     them in one row. A plan-comparison table that does not distinguish the plans
     is worse than no table on the screen where someone decides to pay.
     So the rows are what actually separates the packages now: the seating
     ceiling, the sketch detection, and the person at the door. */
  const seats = l.maxSeatedSeats === Infinity
    ? "הושבה אוטומטית בלי תקרה"
    : `הושבה אוטומטית עד ${l.maxSeatedSeats} מוזמנים`;
  return [
    {
      // Not "אירועים ללא הגבלה": a paid package is bought for ONE event
      // (Terms §3, per-event entitlement since 28.9) — maxEvents is Infinity
      // because the account may hold many events, not because one payment
      // covers them.
      label:    l.maxEvents === Infinity ? "תשלום אחד — לאירוע אחד" : `${l.maxEvents === 1 ? "אירוע אחד" : `עד ${l.maxEvents} אירועים`}`,
      included: true,
    },
    // 30.12 (195 decisions 24 / 27c): records are per event — 100 on the free
    // package, the number bought on a paid one. Not "ללא הגבלה" any more.
    { label: key === "free" ? `רשימת אורחים — עד ${FREE_RECORDS} רשומות לאירוע` : "רשימת אורחים — לפי מספר הרשומות שבחרתם", included: true },
    { label: seats,                    included: true },
    { label: "זיהוי שולחנות מסקיצת האולם", included: l.aiFeatures },
    /* The human line last, and only on the package that has one. It comes from
       PLAN_META rather than from the limits, and it carries the words "שירות
       בשטח" inside the label — the same honest signal as the pricing page's
       "בשטח" badge, so a person at a door is never presented as a feature the
       software performs. Without it the two paid cards were identical. */
    ...(human ? [{ label: human, included: true }] : []),
  ];
}

// ── Upgrade button label per card (from current plan perspective) ────────────

function cardBtnLabel(cardKey, currentPlanKey) {
  if (cardKey === currentPlanKey) return "החבילה הנוכחית";
  if (cardKey === "free")         return "—";
  /* The ₪690 card cannot start a checkout FROM HERE any more, and that is the
     point of per-event entitlement rather than an oversight: a purchase unlocks
     one event, and this screen is handed `eventCount` — a number — so it has no
     event to buy. It sends the host to the event list, where each event has its
     own package card.

     It used to read "שדרגו ל-Pro" and call billing.startCheckout(key) with no
     event at all, which under the new model would have written an account-wide
     entitlement: one payment, every event unlocked. That is the bug. */
  if (cardKey === "pro")          return "בחרו אירוע לרכישה";
  // Self-serve since 5.10 (it was the person-at-the-door tier, by contact):
  // bought inside an event, exactly like "pro".
  if (cardKey === "enterprise")   return "בחרו אירוע לרכישה";
  return "—";
}

// ── AccountScreen ─────────────────────────────────────────────────────────────

export default function AccountScreen({ events = [], eventCount = 0, showToast }) {
  const { confirm, dialog } = useConfirm();
  const { user, loading, signOut } = useAuth();
  const navigate  = useNavigate();
  const location  = useLocation();
  const billing   = useBilling();
  /* usePlan() with no event — the account-level form, which is only ever right
     where there is genuinely no event in scope. `planFor(e)` then resolves each
     event from the same single query. */
  const { planFor } = usePlan();

  const {
    subscription:    sub,
    planKey,
    statusKey,
    isPaymentFailed,
    isCancelling,
    refresh:         refreshSub,
  } = useSubscription();
  const [signingOut,      setSigningOut]      = useState(false);
  const [signOutError,    setSignOutError]    = useState("");
  const [checkoutResult,  setCheckoutResult]  = useState(null); // "success" | "cancelled" | null
  const [pwForm,          setPwForm]          = useState({ current: "", next: "", confirm: "" });
  const [pwSaving,        setPwSaving]        = useState(false);
  const [pwError,         setPwError]         = useState("");
  // Which field the error is about: "current" | "next" | "confirm" | "" (ACC-09).
  const [pwInvalid,       setPwInvalid]       = useState("");
  const [pwDone,          setPwDone]          = useState(false);
  const [showPw,          setShowPw]          = useState(false);

  // Set while the host signs out ON PURPOSE (192 ACC-07). The session ends
  // before signOut() returns, so this guard — written for someone who reached
  // /account signed out — fired first and sent them to the sign-in page
  // reading "כדי להמשיך לשם צריך להיכנס", as if they had been stopped; and
  // signing back in returned them here rather than to their events.
  const leavingRef = useRef(false);
  useEffect(() => {
    if (!loading && !user && !leavingRef.current) {
      navigate("/login", { replace: true, state: { from: "/account" } });
    }
  }, [loading, user, navigate]);

  // Read and clear the ?checkout= URL param that Stripe appends after redirect.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const result = params.get("checkout");
    if (result === "success" || result === "cancelled") {
      setCheckoutResult(result);
      // Remove the param from the URL so refreshing doesn't re-show the banner.
      params.delete("checkout");
      const newSearch = params.toString();
      window.history.replaceState(null, "", newSearch ? `?${newSearch}` : location.pathname);
      // Re-fetch subscription when returning from a successful checkout —
      // the webhook may have fired by now.
      if (result === "success") {
        refreshSub();
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A sign-out that failed (offline, server down) used to navigate home
  // anyway — it looked exactly like success while the session, and the
  // account's events, stayed on the device (37a). It stays here and says so.
  // The button is aria-disabled rather than disabled while it works, so the
  // keyboard focus is still on it when the error is announced.
  const handleSignOut = async () => {
    if (signingOut) return;
    // An event the cloud does not hold yet stays on this device only — the
    // other devices will not show it (audit ACC-05: the host left believing
    // everything was backed up). Named, and asked, before signing out.
    // Two kinds, as in the local wipe below: an event whose DATA the cloud
    // does not hold, and one whose data it holds but whose hall sketch lives
    // only here (the sketch never syncs). Saying the second "won't appear on
    // your other devices" was untrue — it will, without the sketch.
    const notBacked  = (loadState(userStorageKey(user?.id)).events || []).filter(ev => !isCloudBacked(ev));
    const sketchOnly = notBacked.filter(ev => cloudHoldsEventData(ev) && holdsLocalOnlySketch(ev));
    const pending    = notBacked.filter(ev => !sketchOnly.includes(ev));
    const named = (list) => list.map(ev => ev.name?.trim() || "אירוע ללא שם").join(" · ");
    if (pending.length > 0 || sketchOnly.length > 0) {
      const lines = [];
      if (pending.length > 0) {
        lines.push(pending.length === 1 ? "אירוע אחד עוד לא נשמר בענן:" : `${pending.length} אירועים עוד לא נשמרו בענן:`,
          named(pending),
          "אחרי ההתנתקות הם יישארו רק במכשיר הזה ולא יופיעו במכשירים האחרים שלכם. כדאי לחכות רגע עם חיבור לאינטרנט ולנסות שוב.");
      }
      if (sketchOnly.length > 0) {
        lines.push(sketchOnly.length === 1 ? "שרטוט האולם של האירוע הזה שמור רק במכשיר הזה:" : "שרטוטי האולם של האירועים האלה שמורים רק במכשיר הזה:",
          named(sketchOnly),
          "האירוע עצמו יופיע גם במכשירים האחרים — בלי השרטוט.");
      }
      const ok = await confirm(lines.join("\n"), { confirmLabel: "התנתקו בכל זאת", cancelLabel: "ביטול" });
      if (!ok) return;
    }
    setSigningOut(true);
    setSignOutError("");
    leavingRef.current = true;
    try {
      await signOut();
    } catch {
      leavingRef.current = false;
      setSigningOut(false);
      setSignOutError("ההתנתקות לא הושלמה ואתם עדיין מחוברים. בדקו את החיבור לאינטרנט ונסו שוב.");
      return;
    }
    navigate("/", { replace: true });
  };

  // The deliberate wipe. Signing out already removes everything the cloud
  // provably holds (see the comment in useAuth.js); this is the harder action
  // that also takes the events which exist ONLY on this device — the drafts,
  // the edits that never got pushed. That is unrecoverable, so the dialog names
  // them one by one before asking.
  //
  // The warning used to be passed as a `body` option. ConfirmDialog has no such
  // prop — it splits `message` on newlines — so the sentence about permanent
  // deletion was dropped on the floor and the dialog asked for confirmation of
  // a destructive action with nothing but its headline. Measured in the browser
  // before the fix: the rendered dialog was the title and the two buttons.
  const handleClearLocal = async () => {
    const userKey  = userStorageKey(user?.id);
    const guestKey = userStorageKey(null);
    const onDevice = [
      ...(loadState(userKey).events  || []),
      ...(loadState(guestKey).events || []),
    ];
    // Three kinds, not two (audit 3.10, L1). An event whose data the cloud
    // holds but which carries a floor-plan sketch is neither "already in the
    // cloud" (the sketch never syncs and would not come back) nor "only on this
    // device" (everything else would). Saying either one was untrue.
    const sketchOnly = onDevice.filter(ev => !isCloudBacked(ev) && cloudHoldsEventData(ev) && holdsLocalOnlySketch(ev));
    const doomed     = onDevice.filter(ev => !isCloudBacked(ev) && !sketchOnly.includes(ev));
    const recovers   = onDevice.length - doomed.length - sketchOnly.length;

    const lines = ["למחוק את העותק המקומי של האירועים מהדפדפן הזה?"];
    if (recovers > 0) {
      lines.push(recovers === 1
        ? "אירוע אחד כבר בענן ויחזור בכניסה הבאה."
        : `${recovers} אירועים כבר בענן ויחזרו בכניסה הבאה.`);
    }
    if (sketchOnly.length > 0) {
      lines.push(sketchOnly.length === 1
        ? "אירוע אחד יחזור מהענן, אבל שרטוט האולם שלו שמור רק על המכשיר הזה ויימחק לצמיתות:"
        : `${sketchOnly.length} אירועים יחזרו מהענן, אבל שרטוטי האולם שלהם שמורים רק על המכשיר הזה ויימחקו לצמיתות:`);
      lines.push(sketchOnly.map(ev => ev.name?.trim() || "אירוע ללא שם").join(" · "));
    }
    if (doomed.length > 0) {
      lines.push(doomed.length === 1
        ? "אירוע אחד קיים רק על המכשיר הזה ויימחק לצמיתות:"
        : `${doomed.length} אירועים קיימים רק על המכשיר הזה ויימחקו לצמיתות:`);
      lines.push(doomed.map(ev => ev.name?.trim() || "אירוע ללא שם").join(" · "));
    } else if (onDevice.length > 0 && sketchOnly.length === 0) {
      lines.push("שום דבר לא יאבד — כל מה ששמור כאן קיים גם בענן.");
    } else {
      lines.push("אין כרגע נתונים שמורים על המכשיר הזה.");
    }
    lines.push("החשבון עצמו והעותק בענן לא נמחקים.");

    const ok = await confirm(lines.join("\n"), {
      confirmLabel: "מחקו מהמכשיר",
      danger: true,
    });
    if (!ok) return;
    if (clearState(userKey) && clearState(guestKey)) {
      // The family table's rows and applied RSVPs, kept beside the buckets
      // (audit G1-07): "deleted from this device" has to mean all of it.
      clearAllEventSideKeys();
      showToast?.("הנתונים המקומיים נמחקו מהמכשיר ✓");
      // Reload so nothing in memory writes the data straight back.
      setTimeout(() => window.location.reload(), 400);
    } else {
      showToast?.("לא ניתן היה למחוק — ייתכן שהדפדפן חוסם אחסון מקומי", "err");
    }
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (pwSaving) return;
    setPwError("");
    setPwInvalid("");
    const fail = (msg, field = "") => { setPwError(msg); setPwInvalid(field); };
    if (!pwForm.current) return fail("יש להזין את הסיסמה הנוכחית.", "current");
    if (pwForm.next.length < 6) return fail("הסיסמה החדשה חייבת להכיל לפחות 6 תווים.", "next");
    if (pwForm.next !== pwForm.confirm) return fail("הסיסמאות אינן תואמות.", "confirm");
    setPwSaving(true);
    // Re-authenticate to verify current password before allowing the change.
    // Only a refusal of what was TYPED is "wrong password" (192 ACC-08): offline
    // and rate-limited said the same, so a host with the right password was
    // told it was wrong — and went on to reset it.
    let authErr, error;
    try {
      ({ error: authErr } = await supabase.auth.signInWithPassword({
        email: user.email, password: pwForm.current,
      }));
    } catch (err) { authErr = err; }
    if (authErr) {
      setPwSaving(false);
      if (isAuthInputError(authErr)) fail("הסיסמה הנוכחית שגויה.", "current");
      else fail(authErrorMessage(authErr, "changePassword"));
      return;
    }
    try {
      ({ error } = await supabase.auth.updateUser({ password: pwForm.next }));
    } catch (err) { error = err; }
    setPwSaving(false);
    if (error) {
      fail(authErrorMessage(error, "changePassword"), isAuthInputError(error) ? "next" : "");
    } else {
      setPwDone(true);
      setPwForm({ current: "", next: "", confirm: "" });
    }
  };

  if (loading || !user) return null;

  /* `planMeta` stood here, colouring a single account-wide plan badge. That
     badge is gone — packages are per event, and the list below names each one —
     so the colours it carried have no element left to colour. getPlanMeta is
     still used by planFeatures for the humanService line. */
  const statusMeta = getStatusMeta(statusKey);

  /* Inside the app's frame since 1.11 (136 stage D): it was a card alone in
     the middle of an empty page, with its own logo and its own title, and no
     bar to get back by — the one host screen that looked like a sign-in form.
     The frame holds the page's main landmark; this is its content, under the
     same PageHeader every other screen has. */
  return (
    <div className={styles.page}>
      <PageHeader title="החשבון שלי" mark="account" sub="פרטי ההתחברות, האירועים והחבילות שלהם, והגדרות." />
      <div className={styles.card}>

        {/* ── User info ── */}
        <section className={styles.section}>
          <h2 className={styles.sectionLabel}>פרטי חשבון</h2>
          <div className={styles.infoRow}>
            <span className={styles.infoKey}>אימייל</span>
            <span className={styles.infoVal} dir="ltr">{user.email}</span>
          </div>
          <div className={styles.infoRow}>
            <span className={styles.infoKey}>מזהה משתמש</span>
            <span className={styles.infoValMeta} dir="ltr">
              {user.id.slice(0, 8)}…
            </span>
          </div>
        </section>

        {/* ── The evening summary on this phone (166) ── */}
        <DailyPushSettings userId={user.id} email={user.email} sectionClassName={styles.section} labelClassName={styles.sectionLabel} />

        {/* ── Password change ── */}
        {supabase && (
          <section className={styles.section}>
            <h2 className={styles.sectionLabel}>שינוי סיסמה</h2>
            {pwDone ? (
              <p className={styles.successMsg}><Icon name="check" size={14} /> הסיסמה שונתה בהצלחה.</p>
            ) : (
              <form onSubmit={handlePasswordChange} className={styles.pwForm} noValidate>
                {/* Labelled fields (192 ACC-09): the placeholders were their only
                    names, gone the moment typing starts, and nothing announced
                    an error. Each field now has a label, the error is an alert
                    tied to the field it is about, and the eye is reachable by
                    keyboard. */}
                <div className={styles.pwField}>
                  <label className={styles.fieldLabel} htmlFor="acc-pw-current">סיסמה נוכחית</label>
                  <div className={styles.pwFieldWrap}>
                    <input
                      id="acc-pw-current"
                      className={styles.input}
                      type={showPw ? "text" : "password"}
                      value={pwForm.current}
                      onChange={e => setPwForm(p => ({ ...p, current: e.target.value }))}
                      dir="ltr"
                      autoComplete="current-password"
                      readOnly={pwSaving}
                      aria-invalid={pwInvalid === "current" || undefined}
                      aria-describedby={pwError && pwInvalid === "current" ? "acc-pw-error" : undefined}
                      required
                    />
                    <button type="button" className={styles.pwEyeBtn}
                      onClick={() => setShowPw(v => !v)}
                      aria-label={showPw ? "הסתירו סיסמה" : "הציגו סיסמה"}>
                      <Icon name={showPw ? "eyeOff" : "eye"} size={18} />
                    </button>
                  </div>
                </div>
                <div className={styles.pwField}>
                  <label className={styles.fieldLabel} htmlFor="acc-pw-next">סיסמה חדשה</label>
                  <input
                    id="acc-pw-next"
                    className={styles.input}
                    type={showPw ? "text" : "password"}
                    placeholder="לפחות 6 תווים"
                    value={pwForm.next}
                    onChange={e => setPwForm(p => ({ ...p, next: e.target.value }))}
                    dir="ltr"
                    autoComplete="new-password"
                    readOnly={pwSaving}
                    aria-invalid={pwInvalid === "next" || undefined}
                    aria-describedby={pwError && pwInvalid === "next" ? "acc-pw-error" : undefined}
                    required
                  />
                </div>
                <div className={styles.pwField}>
                  <label className={styles.fieldLabel} htmlFor="acc-pw-confirm">אימות סיסמה חדשה</label>
                  <input
                    id="acc-pw-confirm"
                    className={styles.input}
                    type={showPw ? "text" : "password"}
                    value={pwForm.confirm}
                    onChange={e => setPwForm(p => ({ ...p, confirm: e.target.value }))}
                    dir="ltr"
                    autoComplete="new-password"
                    readOnly={pwSaving}
                    aria-invalid={pwInvalid === "confirm" || undefined}
                    aria-describedby={pwError && pwInvalid === "confirm" ? "acc-pw-error" : undefined}
                    required
                  />
                </div>
                {pwError && <p id="acc-pw-error" role="alert" className={styles.errorMsg}>{pwError}</p>}
                <button type="submit" className={styles.pwBtn} disabled={!pwForm.current || !pwForm.next || !pwForm.confirm} aria-disabled={pwSaving || undefined}>
                  {pwSaving ? "מאמת ושומר…" : "שנו סיסמה"}
                </button>
              </form>
            )}
          </section>
        )}

        {/* ── Subscription info ── */}
        <section className={styles.section}>
          {/* "תוכנית ומנוי" — there is no מנוי. One payment per event, decided
              27.7, and the checkout matches it since 27.9. */}
          <h2 className={styles.sectionLabel}>החבילה שלכם</h2>
          {sub === undefined ? (
            <Loading />
          ) : (
            <>
              {/* ONE ROW PER EVENT, because that is what was bought.
                  A single "תוכנית: בלי הפתעות" badge for the account is the
                  per-account model this product moved off: a host can hold a
                  paid wedding and a free bar mitzvah at the same time, and a
                  badge cannot say that. Events with no purchase are listed too
                  — "חינם" is a true answer about an event, and leaving them out
                  would make the screen look like the host owns less than they
                  do. */}
              {events.length > 0 && (
                <ul className={styles.planPerEvent}>
                  {events.map(e => {
                    const p = planFor(e);
                    return (
                      <li key={e.id} className={styles.planPerEventRow}>
                        <span className={styles.planPerEventName}>{e.name || "אירוע בלי שם"}</span>
                        <span className={styles.planPerEventPlan}>
                          {p === "free" ? "חינם" : getPlanLabel(p)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className={styles.infoRow}>
                <span className={styles.infoKey}>סטטוס</span>
                <span
                  className={styles.badge}
                  style={{
                    color:       statusMeta?.color       || "var(--muted)",
                    background:  statusMeta?.bgColor     || "var(--bg)",
                    borderColor: statusMeta?.borderColor || "var(--border)",
                  }}
                >
                  {getStatusLabel(statusKey)}
                </span>
              </div>
              {sub?.started_at && (
                <div className={styles.infoRow}>
                  <span className={styles.infoKey}>תאריך הרכישה</span>
                  <span className={styles.infoVal}>{fmtShortDate(sub.started_at)}</span>
                </div>
              )}
              {/* A "חידוש הבא" row stood here, reading `current_period_end`.
                  There is no next period — that is the product promise, printed
                  on the pricing page twice — and the column is null for every
                  one-time purchase, so the row could only ever have appeared for
                  a subscription we no longer sell. */}
              {isCancelling && sub?.expires_at && (
                <div className={styles.infoRow}>
                  <span className={styles.infoKey}>גישה עד</span>
                  <span className={styles.infoVal}>{fmtShortDate(sub.expires_at)}</span>
                </div>
              )}
              {!sub && (
                <p className={styles.noSubNote}>
                  לא נרכשה חבילה — אתם בחבילת החינם.
                </p>
              )}

              {/* Current usage */}
              {(() => {
                return (
                  <div className={styles.usageSection}>
                    {/* "אירועים בשימוש 2 / 1" stood here (192 ACC-14): the free
                        plan's account-wide maxEvents, under rows that each say
                        "חינם" and above cards that say "תשלום אחד — לאירוע
                        אחד". It read as "over your limit" in a model where a
                        package is per event and an account holds any number.
                        The count alone is what is true. */}
                    <div className={styles.usageRow}>
                      <span className={styles.usageLabel}>אירועים בחשבון</span>
                      <span className={styles.usageVal}>{eventCount}</span>
                    </div>
                    <div className={styles.usageRow}>
                      <span className={styles.usageLabel}>רשומות לאירוע</span>
                      <span className={styles.usageVal}>
                        {planKey === "free" ? `עד ${FREE_RECORDS}` : "לפי החבילה של כל אירוע"}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </section>

        {/* ── Status notices ──
            The product sells a one-time package per event, not a subscription,
            and no checkout is live yet (audit 3.10, C23). These banners said
            "ההרשמה לתוכנית", "לשדרג" and "תוכניות ושדרוג" — the vocabulary
            of a plan you subscribe to and upgrade. They name a purchase for an
            event now, and nothing promises it is live. */}
        {sub && isPaymentFailed && (
          <div className={styles.paymentFailedBanner}>
            {/* No longer written by any webhook — a one-time payment produces no
                invoices, so invoice.payment_failed cannot fire. An admin can
                still set the flag by hand, which is the only way this shows. */}
            <span><Icon name="alert" /> התשלום לא הושלם — אנא בדקו את אמצעי התשלום.</span>
            {isPaidPlan(planKey) && isStripeConfigured && (
              <button
                className={styles.paymentFailedBannerBtn}
                onClick={billing.openPortal}
                disabled={billing.checkoutTarget === "portal"}
              >
                {billing.checkoutTarget === "portal" ? "פותח…" : "עדכנו תשלום ↗"}
              </button>
            )}
          </div>
        )}
        {sub && isCancelling && !isPaymentFailed && (
          <div className={styles.cancellingBanner}>
            {/* Reachable two ways now, and neither is a scheduled cancellation:
                a full refund (charge.refunded sets expires_at to now) or an admin
                setting an end date by hand. */}
            הגישה לחבילת ״{getPlanLabel(planKey)}״ פעילה עד{" "}
            {fmtShortDate(sub.expires_at)}.
          </div>
        )}
        {sub && statusKey === "trialing" && (
          <div className={styles.trialBanner}>
            <span aria-hidden="true">✦</span> החבילה פתוחה לכם לתקופת ניסיון. חבילה לאירוע נרכשת מתוך האירוע עצמו.
          </div>
        )}

        {/* ── Checkout result banners ── */}
        {checkoutResult === "success" && (
          <div className={styles.checkoutSuccessBanner}>
            <Icon name="check" size={14} /> התשלום התקבל. ייתכן שיעברו כמה שניות עד שהחבילה תופיע באירוע.
          </div>
        )}
        {checkoutResult === "cancelled" && (
          <div className={styles.checkoutCancelledBanner}>
            הרכישה בוטלה — לא חויבתם. אפשר לרכוש חבילה מתוך האירוע בכל עת.
          </div>
        )}

        {/* ── Billing error ── */}
        {billing.error && (
          <p className={styles.billingError}>{billing.error}</p>
        )}

        {/* ── Plan comparison cards ── */}
        {sub !== undefined && (
          <section className={styles.section}>
            <h2 className={styles.sectionLabel}>החבילות לאירוע</h2>

            <div className={styles.planGrid}>
              {PLAN_KEYS.map((key) => {
                const meta      = getPlanMeta(key);
                const isCurrent = key === planKey;
                const btnLabel  = cardBtnLabel(key, planKey);
                const noAction  = btnLabel === "—";
                const features  = planFeatures(key);

                // Whether this card's button is in a loading state
                const isThisLoading = billing.checkoutTarget === key;

                /* Clickable whenever it is not the current plan. It no longer
                   depends on Stripe being configured, because it no longer
                   charges anything — it navigates to the event list. The "בקרוב"
                   state belongs on the card inside an event, next to the price,
                   where the purchase actually happens. */
                const isClickable = !isCurrent;

                const handleCardAction = () => {
                  if (isCurrent || billing.checkoutTarget) return;
                  // To the event list, not to Stripe. See cardBtnLabel: there is
                  // no event in scope on this screen, and a purchase belongs to
                  // one. `billing.startCheckout` now requires the event object.
                  navigate("/app");
                };

                return (
                  <div
                    key={key}
                    className={[
                      styles.planCard,
                      isCurrent ? styles.planCardCurrent : "",
                    ].filter(Boolean).join(" ")}
                  >
                    {/* Card header */}
                    <div className={styles.planCardHead}>
                      <span
                        className={styles.planCardIcon}
                        style={{ color: meta?.color || "var(--muted)" }}
                      >
                        <Icon name={key === "free" ? "sparkle" : key === "pro" ? "star" : "diamond"} size={16} />
                      </span>
                      <span className={styles.planCardName}>
                        {getPlanLabel(key)}
                      </span>
                      {isCurrent && (
                        <span
                          className={styles.planCardBadge}
                          style={{
                            color:       meta?.color       || "var(--muted)",
                            background:  meta?.bgColor     || "var(--bg)",
                            borderColor: meta?.borderColor || "var(--border)",
                          }}
                        >
                          פעיל
                        </span>
                      )}
                    </div>

                    {/* Feature list */}
                    <ul className={styles.planCardFeatures}>
                      {features.map((f, i) => (
                        <li
                          key={i}
                          className={[
                            styles.planCardFeature,
                            !f.included ? styles.planCardFeatureMissing : "",
                          ].filter(Boolean).join(" ")}
                        >
                          <span className={styles.planCardMark}>
                            {f.included ? <Icon name="check" size={13} /> : <Icon name="close" size={13} />}
                          </span>
                          <span>{f.label}</span>
                        </li>
                      ))}
                    </ul>

                    {/* Action button */}
                    {!noAction && (
                      <button
                        className={[
                          styles.planCardBtn,
                          isCurrent      ? styles.planCardBtnCurrent :
                          isClickable    ? styles.planCardBtnUpgradeActive :
                          styles.planCardBtnUpgrade,
                        ].filter(Boolean).join(" ")}
                        disabled={isCurrent || isThisLoading}
                        onClick={handleCardAction}
                        title={
                          isCurrent       ? "זוהי החבילה של רוב האירועים שלכם" :
                          `החבילה נרכשת מתוך האירוע — לכל אירוע בנפרד`
                        }
                      >
                        {isCurrent
                          ? "החבילה הנוכחית"
                          : isThisLoading
                          ? "מעבד…"
                          : btnLabel}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Billing management — shown for paid plan holders when Stripe is active */}
            {isPaidPlan(planKey) && (
              <button
                className={[
                  styles.billingBtn,
                  isStripeConfigured ? styles.billingBtnActive : "",
                ].filter(Boolean).join(" ")}
                disabled={!isStripeConfigured || billing.checkoutTarget === "portal"}
                onClick={isStripeConfigured ? billing.openPortal : undefined}
                /* Was "נהלו מנוי, שנו תשלום, או בטלו". Nothing here renews, so
                   there is no מנוי to manage and nothing to cancel — what the
                   Stripe portal is actually good for now is the receipt. */
                title={isStripeConfigured ? "הקבלות ואמצעי התשלום שלכם" : "ניהול חיוב יהיה זמין בקרוב"}
              >
                {billing.checkoutTarget === "portal" ? "פותח…" : "ניהול חיוב ↗"}
              </button>
            )}

            {/* Shown only while Stripe is not configured. Says what is true —
                nothing is charged yet — without the beta label (checklist 23:
                the owner took the beta label off the whole product, 1.10). */}
            {!isStripeConfigured && (
              <div className={styles.inactiveNote}>
                <span className={styles.inactiveNoteIcon} aria-hidden="true">✦</span>
                <span>
                  כרגע הכל זמין ללא תשלום.
                  רכישה תהיה זמינה בקרוב.
                </span>
              </div>
            )}
          </section>
        )}

        {/* ── Actions ── */}
        <div className={styles.actions}>
          <button
            className={styles.signOutBtn}
            onClick={handleSignOut}
            aria-disabled={signingOut || undefined}
            aria-describedby={signOutError ? "account-signout-error" : undefined}
            type="button"
          >
            {signingOut ? "מתנתקים…" : "התנתקות"}
          </button>
          <button
            className={styles.clearLocalBtn}
            onClick={handleClearLocal}
            type="button"
          >
            מחיקת נתונים מקומיים מהמכשיר
          </button>
        </div>
        {signOutError && (
          <p id="account-signout-error" role="alert" className={styles.billingError}>
            {signOutError}
          </p>
        )}
        <p className={styles.clearLocalHint}>
          העותק של האירועים נשמר גם בדפדפן הזה כדי שהאפליקציה תעבוד גם בלי רשת.
          בהתנתקות נמחק מהמכשיר כל מה שכבר מסונכרן לענן; מה שטרם הספיק
          להסתנכרן, ואירוע ששרטוט האולם שלו שמור רק כאן, נשארים כדי שלא ילכו
          לאיבוד. במחשב משותף כדאי למחוק גם אותם.
        </p>

        {/* Was a `mailto:` here (checklist 25). It depended on the reader having
            a mail client configured, it silently did nothing on a lot of phones,
            it arrived with no context about which screen or which browser — and
            until the domain is bought it pointed at a mailbox that does not
            exist, so it went nowhere at all. The form stores a row now, with the
            route and the browser attached. The mail route is still offered on
            that page for anyone who would rather write an email. */}
        <Link to="/feedback" className={styles.feedbackLink}>
          <Icon name="mail" /> שלחו משוב / דווחו על בעיה
        </Link>

        {/* Deleting the whole account: a button since 195.7b (owner 22.12 —
            "שיוכל לעשות בעצמו"), with the word typed to confirm; it was a
            mailto before (owner 2.10). The mail route is still what it
            offers when the server cannot do it. */}
        <div className={styles.deleteAccount}>
          <DeleteAccount className={`${styles.feedbackLink} ${styles.linkButton}`} showToast={showToast} />
        </div>

        {analyticsConfigured && (
          <button type="button" className={`${styles.feedbackLink} ${styles.linkButton}`} onClick={openConsentSettings}>
            הגדרות עוגיות ומדידה
          </button>
        )}

        <Link to="/" className={styles.backLink}><Icon name="arrowRight" size={14} /> חזרה לאפליקציה</Link>

      </div>
      {dialog}
    </div>
  );
}
