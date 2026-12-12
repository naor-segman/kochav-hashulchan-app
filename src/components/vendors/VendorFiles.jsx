import { useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import Icon from "../ui/Icon.jsx";
import { useAuth } from "../../hooks/useAuth.js";
import { markDraftCarry } from "../../utils/draftCarry.js";
import { fmtDateTime } from "../../utils/dateFormat.js";
import {
  VENDOR_FILE_ACCEPT, VENDOR_FILES_PER_VENDOR, checkVendorFile, formatBytes, vendorFileRefs,
  uploadVendorFile, openVendorFile, deleteVendorFile,
} from "../../utils/vendorFiles.js";
import base from "../../styles/screenBase.module.css";
import styles from "./VendorFiles.module.css";

const kindLabel = (type) => (type === "application/pdf" ? "PDF" : "תמונה");

/**
 * A vendor's files (169, owner 12.12: "זה רק להעלות קובץ") — a quote, a
 * contract, a menu. Attach from the phone (camera roll, files) or the computer,
 * see them with name, size and date, open one, delete one.
 *
 * The files are private: the bucket has no public URLs, so opening asks the
 * server for a signed link each time (utils/vendorFiles.js). They live in the
 * account's storage, so without an account there is a line that says so and
 * the way to open one — the same sign-up path the other cloud-only features use.
 *
 * @param {object}   ev        the event (its cloudId is the storage folder)
 * @param {object}   vendor    the vendor row
 * @param {function} onFiles   (files => files) — writes the row's references
 * @param {function} showToast
 * @param {function} confirm   useConfirm's confirm
 * @param {string}   id        the panel's id, for the toggle's aria-controls
 */
export default function VendorFiles({ ev, vendor, onFiles, showToast, confirm, id }) {
  const { user } = useAuth();
  const location = useLocation();
  const from = location.pathname + location.search;
  const inputRef = useRef(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState(null);
  const files = vendorFileRefs(vendor.files);
  const full = files.length >= VENDOR_FILES_PER_VENDOR;

  if (!user) {
    return (
      <div id={id} className={styles.panel}>
        <p className={styles.need}>
          <Icon name="cloud" size={15} />
          <span>
            כדי לצרף קבצים צריך חשבון.{" "}
            {files.length > 0 && <>לספק הזה יש {files.length === 1 ? "קובץ אחד" : `${files.length} קבצים`}, והם נפתחים בחשבון. </>}
            <Link to="/signup" state={{ from }} onClick={() => markDraftCarry()} className={styles.link}>פתחו חשבון חינם</Link>
            {" · "}
            <Link to="/login" state={{ from }} onClick={() => markDraftCarry()} className={styles.link}>כבר יש לי חשבון</Link>
          </span>
        </p>
      </div>
    );
  }

  if (!ev.cloudId) {
    return (
      <div id={id} className={styles.panel}>
        <p className={styles.need}>
          <Icon name="cloud" size={15} />
          <span>האירוע עוד לא נשמר בחשבון — זה קורה לבד כשיש חיבור. אחר כך אפשר לצרף קבצים.</span>
        </p>
      </div>
    );
  }

  const pick = () => { setErr(null); inputRef.current?.click(); };

  const onPicked = async (e) => {
    const chosen = [...(e.target.files || [])];
    e.target.value = "";            // the same file can be picked again after a failure
    if (!chosen.length) return;
    const room = VENDOR_FILES_PER_VENDOR - files.length;
    const refused = [];
    const take = [];
    for (const f of chosen) {
      const bad = checkVendorFile(f);
      if (bad) refused.push(`${f.name}: ${bad}`);
      else if (take.length < room) take.push(f);
      else refused.push(`${f.name}: אפשר לצרף עד ${VENDOR_FILES_PER_VENDOR} קבצים לספק`);
    }
    let added = 0;
    for (let i = 0; i < take.length; i++) {
      setBusy(take.length > 1 ? `מעלים קובץ ${i + 1} מתוך ${take.length}…` : "מעלים את הקובץ…");
      try {
        const ref = await uploadVendorFile(ev.cloudId, vendor.id, take[i]);
        onFiles(list => [...list, ref]);
        added++;
      } catch (ex) {
        refused.push(`${take[i].name}: ${ex.message}`);
      }
    }
    setBusy("");
    setErr(refused.length ? refused.join("\n") : null);
    if (added) showToast(added === 1 ? "הקובץ צורף ✓" : `${added} קבצים צורפו ✓`);
  };

  const open = async (f) => {
    try { await openVendorFile(f.path); }
    catch (ex) { showToast(ex.message, "err"); }
  };

  const remove = async (f) => {
    if (!await confirm(`למחוק את הקובץ "${f.name}"?`, { danger: true, confirmLabel: "מחקו" })) return;
    try {
      await deleteVendorFile(f.path);
      onFiles(list => list.filter(x => x.path !== f.path));
      showToast("הקובץ נמחק");
    } catch (ex) {
      showToast(ex.message, "err");
    }
  };

  return (
    <div id={id} className={styles.panel}>
      {files.length > 0 && (
        <ul className={styles.list} aria-label={`הקבצים של ${vendor.name}`}>
          {files.map(f => (
            <li key={f.path} className={styles.file}>
              <button type="button" className={styles.open} onClick={() => open(f)}
                aria-label={`פתחו את ${f.name}`}>
                <Icon name={f.type === "application/pdf" ? "file" : "camera"} size={16} />
                <span className={styles.fileText}>
                  <span className={styles.fileName}>{f.name}</span>
                  {/* Each part isolated: joined as one string, "PDF · 1 KB · 12"
                      formed one left-to-right run and the day number was
                      painted away from its month (bug class 7, seen on an
                      iPhone 13 render). */}
                  <span className={styles.fileMeta}>
                    {[kindLabel(f.type), formatBytes(f.size), fmtDateTime(f.addedAt)].filter(Boolean)
                      .map((part, i) => <span key={i}>{i > 0 && " · "}<bdi>{part}</bdi></span>)}
                  </span>
                </span>
              </button>
              <button type="button" className={styles.del} onClick={() => remove(f)} aria-label={`מחיקת הקובץ ${f.name}`}>
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.addRow}>
        <button type="button" className={base.btnSecondary} onClick={pick} disabled={!!busy || full}>
          <Icon name="paperclip" size={15} /> {files.length ? "צרפו עוד קובץ" : "צרפו קובץ"}
        </button>
        <input ref={inputRef} type="file" accept={VENDOR_FILE_ACCEPT} multiple hidden
          aria-label={`צירוף קובץ ל${vendor.name}`} onChange={onPicked} />
        <span className={styles.hint} aria-live="polite">
          {busy || (full
            ? `הגעתם ל-${VENDOR_FILES_PER_VENDOR} קבצים לספק הזה — מחקו קובץ כדי לצרף חדש.`
            : "הצעת מחיר, חוזה או תפריט — PDF או תמונה, עד 10\u00a0MB. רק אתם רואים אותם.")}
        </span>
      </div>
      {err && <p role="alert" className={[base.fieldError, styles.err].join(" ")}>{err}</p>}
    </div>
  );
}
