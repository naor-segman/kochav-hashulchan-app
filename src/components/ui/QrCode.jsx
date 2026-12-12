import { useState, useEffect } from "react";
import QRCode from "qrcode";
import Icon from "./Icon.jsx";
import styles from "./QrCode.module.css";
import { pngName } from "../../utils/qrFileName.js";

// Inline QR for a shareable link. Click the button to reveal a scannable /
// printable code with a download link. Used next to the event share links so a
// host can print a QR for the entrance, hostess station, or RSVP.
//
// `gate` (optional) runs before the code opens — the share gate's guard, so an
// event without an account does not hand out a QR that will not open for the
// people who scan it (the same reason copying the link is guarded).
export default function QrCode({ url, label, filename, gate }) {
  const [open, setOpen] = useState(false);
  const [dataUrl, setDataUrl] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || !url) return;
    let cancelled = false;
    setFailed(false);
    QRCode.toDataURL(url, {
      width: 640,
      margin: 2,
      color: { dark: "#14161A", light: "#FFFFFF" },
    })
      .then(d => { if (!cancelled) setDataUrl(d); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [open, url]);

  if (!url) return null;

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={styles.btn}
        onClick={() => (gate ? gate(() => setOpen(o => !o)) : setOpen(o => !o))}
        aria-expanded={open}
        aria-label="קוד QR"
        title="הצגת קוד QR להדפסה או סריקה"
      >
        <Icon name="qr" size={16} />
      </button>

      {open && (
        <div className={styles.pop} role="dialog" aria-label={"קוד QR — " + (label || "")}>
          {failed ? (
            <span className={styles.msg}>לא ניתן ליצור קוד</span>
          ) : dataUrl ? (
            <img className={styles.img} src={dataUrl} alt={"קוד QR " + (label || "")} />
          ) : (
            <span className={styles.msg}>יוצרים…</span>
          )}
          {label && <span className={styles.label}>{label}</span>}
          <div className={styles.actions}>
            {dataUrl && !failed && (
              <a className={styles.dl} href={dataUrl} download={pngName(filename || label)}>
                הורדה
              </a>
            )}
            <button type="button" className={styles.close} onClick={() => setOpen(false)}>
              סגירה
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
