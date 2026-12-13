import AdminPageHeader from "../components/AdminPageHeader.jsx";
import s from "./adminScreen.module.css";

/* A screen that is planned and not built yet (track 3 of the night's work).
   Its nav row is unclickable with a "בשלב הבא" badge; this page exists so a
   bookmark or a link from another screen lands somewhere honest instead of
   bouncing to the overview without a word. */
export default function AdminPendingScreen({ title, modes = "view", explainer }) {
  return (
    <>
      <AdminPageHeader title={title} modes={modes} explainer={explainer} />
      <div className={s.section} role="status">
        <p className={s.muted}>המסך הזה נבנה בשלב הבא של העבודה על הפאנל. עד אז אין כאן מה לעשות.</p>
      </div>
    </>
  );
}
