import { useId, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import SiteHeader from "../components/layout/SiteHeader.jsx";
import Footer from "../components/layout/Footer.jsx";
import {
  GUESTS_MIN, GUESTS_MAX, GUESTS_STEP, PACKAGES, stepFor, priceFor, formatShekel,
} from "../data/pricingCurve.js";
import { phoneProblem } from "../utils/guestForm.js";
import { cleanEmail } from "../utils/eventManagers.js";
import styles from "./CheckoutScreen.module.css";

/**
 * The purchase page — WORKPLAN 41, owner 1.1 ("כן").
 *
 * Grow (the clearing company behind Morning) approves a site only when it has
 * a live page where the buyer fills in details BEFORE paying, with the terms
 * box and its links beside it. Ours existed only inside an event, behind a
 * login, so nobody checking from outside could see it. Open without an account.
 *
 * ⚠️ NO PAYMENT HAPPENS HERE YET, and the page says so above the form, before
 * anyone types. Pressing the button checks the fields and says it again. What
 * is typed stays in this component's memory: not stored, not sent, not put in
 * the address. Connecting Morning (after Grow's approval) replaces
 * `setReady(true)` with creating the payment — and the price must then be
 * computed on the SERVER, never taken from this page's address.
 *
 * The package and the record count ARE in the address (?pkg=auto&count=300),
 * so a refresh keeps them.
 */
const DEFAULT_COUNT = 300;
const COUNTS = Array.from(
  { length: (GUESTS_MAX - GUESTS_MIN) / GUESTS_STEP + 1 },
  (_, i) => GUESTS_MIN + i * GUESTS_STEP,
);

/* "abc" and a missing count are not "0 records". */
function countFrom(raw) {
  const n = Number(raw);
  return (n > 0 && stepFor(n)) || DEFAULT_COUNT;
}

export default function CheckoutScreen({ user }) {
  const [params, setParams] = useSearchParams();
  /* State, mirrored to the address — not read from it on every render: the
     router updates the address a moment later, and the radio jumped back in
     between (qa/checkoutUi.mjs). */
  const [pkg, setPkg] = useState(() => PACKAGES.find(p => p.key === params.get("pkg")) ?? PACKAGES[0]);
  const [count, setCount] = useState(() => countFrom(params.get("count")));
  const amount = formatShekel(priceFor(pkg.key, count));

  const id = useId();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState(user?.email ?? "");
  const [agreed, setAgreed] = useState(false);
  const [errors, setErrors] = useState({});
  const [ready, setReady] = useState(false);
  const nameRef = useRef(null);
  const phoneRef = useRef(null);
  const emailRef = useRef(null);
  const agreedRef = useRef(null);

  const choose = (nextPkg, nextCount) => {
    setPkg(nextPkg);
    setCount(nextCount);
    setReady(false);
    setParams({ pkg: nextPkg.key, count: String(nextCount) }, { replace: true });
  };
  const edit = (field, set) => (value) => {
    set(value);
    setReady(false);
    setErrors(e => ({ ...e, [field]: undefined }));
  };

  const submit = (e) => {
    e.preventDefault();
    const found = {};
    if (!name.trim()) found.name = "כתבו שם מלא";
    if (!phone.trim()) found.phone = "כתבו מספר טלפון";
    else if (phoneProblem(phone)) found.phone = phoneProblem(phone);
    if (!cleanEmail(email)) found.email = email.trim() ? "כתובת המייל לא תקינה — בדקו אותה" : "כתבו כתובת מייל";
    if (!agreed) found.agreed = "כדי להמשיך, סמנו שקראתם את התקנון ואת מדיניות הביטול";
    setErrors(found);
    const first = found.name ? nameRef : found.phone ? phoneRef : found.email ? emailRef : found.agreed ? agreedRef : null;
    setReady(!first);
    first?.current?.focus();
  };

  const aria = (field) => ({
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? `${id}-${field}-err` : undefined,
  });
  const problem = (field) => errors[field] && (
    <p id={`${id}-${field}-err`} className={styles.err}>{errors[field]}</p>
  );
  const freeStart = user
    ? <Link to="/app" className={styles.link}>לאירועים שלי</Link>
    : <Link to="/signup" state={{ pkg: { name: pkg.name, amount, count } }} className={styles.link}>פתיחת חשבון חינם</Link>;

  return (
    <div className={styles.root}>
      <SiteHeader user={user} active="pricing" />
      <main id="main" tabIndex={-1} className={styles.main}>
        <div className={styles.inner}>
          <h1 className={styles.h1}>פרטי הרכישה</h1>
          <p className={styles.notice} role="note">
            <strong>התשלום באתר ייפתח בקרוב.</strong> עד אז לא מחייבים ולא שומרים את הפרטים שבעמוד הזה, ואפשר כבר להתחיל בחינם: {freeStart}
          </p>

          <form className={styles.grid} onSubmit={submit} noValidate>
            <div className={styles.fields}>
              <fieldset className={styles.set}>
                <legend className={styles.legend}>החבילה</legend>
                {PACKAGES.map(p => (
                  <label key={p.key} className={[styles.option, p.key === pkg.key ? styles.optionOn : ""].join(" ")}>
                    <input type="radio" name={`${id}-pkg`} className={styles.mark}
                           checked={p.key === pkg.key} onChange={() => choose(p, count)} />
                    <span className={styles.optionText}>
                      <span className={styles.optionName}>{p.name}</span>
                      <span className={styles.optionLead}>{p.lead}</span>
                    </span>
                    <span className={styles.optionPrice}>{formatShekel(priceFor(p.key, count))}</span>
                  </label>
                ))}
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={`${id}-count`}>כמה רשומות יש ברשימה?</label>
                  <select id={`${id}-count`} className={styles.input} value={count}
                          aria-describedby={`${id}-count-note`}
                          onChange={e => choose(pkg, Number(e.target.value))}>
                    {COUNTS.map(n => <option key={n} value={n}>{`עד ${n} רשומות`}</option>)}
                  </select>
                  <p id={`${id}-count-note`} className={styles.hint}>רשומה היא אורח או משפחה עם מספר טלפון אחד.</p>
                </div>
              </fieldset>

              <fieldset className={styles.set}>
                <legend className={styles.legend}>הפרטים שלכם</legend>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={`${id}-name`}>שם מלא</label>
                  <input id={`${id}-name`} ref={nameRef} className={styles.input} type="text"
                         autoComplete="name" maxLength={120} required value={name}
                         onChange={e => edit("name", setName)(e.target.value)} {...aria("name")} />
                  {problem("name")}
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={`${id}-phone`}>טלפון</label>
                  <input id={`${id}-phone`} ref={phoneRef} className={styles.input} type="tel" dir="ltr"
                         inputMode="tel" autoComplete="tel" maxLength={30} required value={phone}
                         onChange={e => edit("phone", setPhone)(e.target.value)} {...aria("phone")} />
                  {problem("phone")}
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={`${id}-email`}>אימייל</label>
                  <input id={`${id}-email`} ref={emailRef} className={styles.input} type="email" dir="ltr"
                         inputMode="email" autoComplete="email" maxLength={254} required value={email}
                         onChange={e => edit("email", setEmail)(e.target.value)} {...aria("email")} />
                  {problem("email")}
                </div>
                <p className={styles.hint}>
                  איך אנחנו שומרים על הפרטים שלכם:{" "}
                  <Link to="/privacy" target="_blank" rel="noopener" className={styles.link}>מדיניות הפרטיות</Link>
                </p>
              </fieldset>
            </div>

            <section className={styles.summary} aria-labelledby={`${id}-sum`}>
              <h2 id={`${id}-sum`} className={styles.legend}>סיכום</h2>
              <dl className={styles.rows}>
                <div><dt>חבילה</dt><dd>{pkg.name}</dd></div>
                <div><dt>גודל הרשימה</dt><dd>{`עד ${count} רשומות`}</dd></div>
                <div className={styles.total}><dt>סה״כ לתשלום</dt><dd>{amount}</dd></div>
              </dl>
              <p className={styles.hint}>תשלום אחד, לאירוע אחד. זה לא מנוי.</p>

              <label className={styles.terms}>
                <input type="checkbox" ref={agreedRef} className={styles.mark} checked={agreed} required
                       onChange={e => edit("agreed", setAgreed)(e.target.checked)} {...aria("agreed")} />
                <span>
                  קראתי ואני מאשר/ת את{" "}
                  <Link to="/terms" target="_blank" rel="noopener" className={styles.link}>תקנון הרכישה</Link>
                  {" "}ואת{" "}
                  <Link to="/refunds" target="_blank" rel="noopener" className={styles.link}>מדיניות הביטול</Link>
                </span>
              </label>
              {problem("agreed")}

              <button type="submit" className={styles.pay}>{`המשך לתשלום · ${amount}`}</button>
              <div role="status">
                {ready && (
                  <p className={styles.ready}>
                    הפרטים מלאים, אבל התשלום באתר עוד לא נפתח. לא חויבתם, והפרטים לא נשמרו. בינתיים: {freeStart}
                  </p>
                )}
              </div>
            </section>
          </form>
        </div>
      </main>
      <Footer />
    </div>
  );
}
