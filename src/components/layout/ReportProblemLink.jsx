import { Link, useLocation } from "react-router-dom";
import Icon from "../ui/Icon.jsx";
import styles from "./ReportProblemLink.module.css";

/* "דווחו על תקלה" at the foot of every app screen (WORKPLAN 195.7b).
 *
 * Owner 22.12: a report "שמצרף אוטומטית את האירוע, המסך והמכשיר". The event
 * and the screen travel in the router's STATE, not the URL — the address bar
 * (and the page-view analytics that read it) never carries an event's name or
 * id. The device is read on the form itself. Only for a signed-in host: the
 * report goes out with the account's own address, which a visitor has none of.
 */
export default function ReportProblemLink({ event }) {
  const { pathname } = useLocation();
  return (
    <p className={styles.row}>
      <Link
        to="/feedback?kind=bug"
        state={{ eventId: event?.cloudId ?? null, eventName: event?.name ?? "", from: pathname }}
        className={styles.link}
      >
        <Icon name="alert" size={14} />
        <span>משהו לא עובד? דווחו על תקלה</span>
      </Link>
    </p>
  );
}
