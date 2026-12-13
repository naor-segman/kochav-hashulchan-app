/* "מי עוד לא ענה" on the RSVP screen (138).
 *
 * A non-answer creates no response row, so this list comes from the GUEST
 * LIST: everyone still "pending". With personal links each one also says
 * whether they opened theirs — the follow-up a host actually makes is a call
 * to the people who opened the invitation and did not answer, so those come
 * first, then who has not opened, then who was never sent a personal link.
 *
 * Short by default (a phone screen of 300 names helps nobody): the first rows
 * and a button for the rest. */
import { useMemo, useState } from "react";
import { linkViewStatus, linkViewOf } from "../../utils/guestLink.js";
import SectionLabel from "../ui/SectionLabel.jsx";
import { ViewChip, PersonalLinkActions } from "./PersonalLink.jsx";
import base from "../../styles/screenBase.module.css";
import styles from "./UnansweredPanel.module.css";

const FIRST = 5;
const ORDER = { viewed: 0, notOpened: 1, "": 2 };

export default function UnansweredPanel({ ev, views, patchEvent, showToast, guard }) {
  const [all, setAll] = useState(false);
  const rows = useMemo(() => (ev.guests || [])
    .filter(g => (g?.rsvp || "pending") === "pending")
    .map(g => ({ g, status: linkViewStatus(g, views) }))
    .sort((a, b) => ORDER[a.status] - ORDER[b.status]),
  [ev.guests, views]);
  if (rows.length === 0) return null;

  const n = (s) => rows.filter(r => r.status === s).length;
  const viewed = n("viewed"), notOpened = n("notOpened"), never = n("");
  const shown = all ? rows : rows.slice(0, FIRST);

  return (
    <div className={base.card} data-tour="rsvps.unanswered">
      <SectionLabel>מי עוד לא ענה</SectionLabel>
      <p className={base.fieldHint}>
        שלחו לכל אורח קישור אישי: ההזמנה נפתחת אצלו עם השם שלו, הטופס כבר ממולא,
        והתשובה נכנסת ישר לשורה שלו ברשימה. כאן תראו מי פתח את הקישור.
      </p>
      {views && (
        <p className={styles.summary} role="status">
          {viewed > 0 && <span>{viewed} פתחו ולא ענו</span>}
          {notOpened > 0 && <span>{notOpened} לא פתחו</span>}
          {never > 0 && <span>{never} עוד לא קיבלו קישור אישי</span>}
        </p>
      )}
      <div className={base.gList}>
        {shown.map(({ g, status }) => (
          <div key={g.id} className={[base.gRow, styles.row].join(" ")} data-gid={g.id}>
            <span className={base.gInfo}>
              <span className={base.gName}>
                <bdi>{g.name}</bdi>
                <ViewChip status={status} view={linkViewOf(g, views)} />
              </span>
            </span>
            <PersonalLinkActions ev={ev} guest={g} patchEvent={patchEvent} showToast={showToast} guard={guard} compact />
          </div>
        ))}
      </div>
      {!all && rows.length > FIRST && (
        <button type="button" className={[base.btnSecondary, styles.more].join(" ")} onClick={() => setAll(true)}>
          הציגו את כולם · עוד {rows.length - FIRST}
        </button>
      )}
    </div>
  );
}
