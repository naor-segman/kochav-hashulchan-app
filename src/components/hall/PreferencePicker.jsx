import { useMemo } from "react";
import InfoTip from "../ui/InfoTip.jsx";
import { getSideLabels } from "../../utils/eventHelpers.js";
import { PREFERENCE_HELP } from "../../utils/tablePreference.js";
import { preferenceOf, matchesPreference } from "../../logic/seating.js";
import styles from "./PreferencePicker.module.css";

/**
 * "מי הייתם רוצים שישב כאן?" — a table's seating preference (159/160, owner
 * 8.12: "פה אנחנו מעדיפים שישבו הורי הכלה, פה חברים, פה משפחה רחוקה. רק
 * העדפות"). A group from the guest list, a side, or both. The auto-seating
 * seats them here first and fills the rest; a table left blank is open to
 * anyone. What it IS — a wish, not a placement, and that no table has to have
 * one — is said once, behind the ⓘ, where it does not shout.
 */
export default function PreferencePicker({ table, ev, onChange }) {
  const pref = preferenceOf(table) || { group: null, side: null };
  const sides = getSideLabels(ev);
  const guests = useMemo(() => (ev.guests || []).filter(g => g.rsvp !== "declined"), [ev.guests]);
  const seatsOf = (p) => guests.filter(g => matchesPreference(g, p)).reduce((n, g) => n + (g.count || 1), 0);

  // The groups the guest list actually has — a chip for a group with nobody
  // in it would be a preference that can never be honoured.
  const groups = useMemo(() => {
    const seen = new Map();
    for (const g of guests) {
      const k = (g.group || "").trim();
      if (k) seen.set(k, (seen.get(k) || 0) + 1);
    }
    return [...seen.keys()].sort((a, b) => a.localeCompare(b, "he"));
  }, [guests]);

  const set = (next) => {
    const p = { group: next.group ?? null, side: next.side ?? null };
    onChange(p.group || p.side ? p : null);
  };

  const chosen = pref.group || pref.side ? seatsOf(pref) : 0;
  const over = chosen - table.capacity;

  return (
    <div className={styles.wrap} data-tour="tables.prefer">
      <p className={styles.head}>
        מי הייתם רוצים שישב כאן? <span className={styles.optional}>(רשות)</span>
        <InfoTip text={PREFERENCE_HELP} />
      </p>

      <div className={styles.chips} role="group" aria-label="צד">
        {[[null, "שני הצדדים"], ["bride", sides.bride], ["groom", sides.groom]].map(([v, l]) => (
          <button key={l} type="button" aria-pressed={pref.side === v}
            className={[styles.chip, pref.side === v ? styles.on : ""].filter(Boolean).join(" ")}
            onClick={() => set({ ...pref, side: v })}>{l}</button>
        ))}
      </div>

      {groups.length > 0 ? (
        <div className={styles.chips} role="group" aria-label="קבוצה">
          <button type="button" aria-pressed={!pref.group}
            className={[styles.chip, !pref.group ? styles.on : ""].filter(Boolean).join(" ")}
            onClick={() => set({ ...pref, group: null })}>כל הקבוצות</button>
          {groups.map(gr => {
            const n = seatsOf({ group: gr, side: pref.side });
            return (
              <button key={gr} type="button" aria-pressed={pref.group === gr} disabled={n === 0 && pref.group !== gr}
                className={[styles.chip, pref.group === gr ? styles.on : ""].filter(Boolean).join(" ")}
                onClick={() => set({ ...pref, group: pref.group === gr ? null : gr })}>
                {gr} <small>{n}</small>
              </button>
            );
          })}
        </div>
      ) : (
        <p className={styles.note}>עוד אין קבוצות ברשימת האורחים. מסמנים לכל אורח קבוצה (חברים, משפחה קרובה…) במסך האורחים, והן יופיעו כאן.</p>
      )}

      {(pref.group || pref.side) && (
        <p className={styles.note} role="status">
          {chosen === 0
            ? "אין עדיין ברשימה אורחים שמתאימים לבחירה הזו."
            : over > 0
              ? `${chosen} מקומות בבחירה הזו, ${table.capacity} בשולחן — ${over} ישבו בשולחן אחר, כמה שיותר יחד.`
              : `${chosen} מקומות בבחירה הזו — ייכנסו כאן, ואת שאר המקומות ההושבה תשלים.`}
          {" "}
          <button type="button" className={styles.clear} onClick={() => onChange(null)}>בלי העדפה</button>
        </p>
      )}
    </div>
  );
}
