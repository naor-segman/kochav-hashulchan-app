import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import Icon from "../components/ui/Icon.jsx";
import { guestSeatNames } from "../utils/eventHelpers.js";
import { bigLabel, bigLabelTier } from "../utils/tableCardLabel.js";
import { seatsOf } from "../utils/arrival.js";
import { isReserve } from "../utils/tableOrder.js";
import { pageFitter, cardTableLabel } from "../utils/nameTagCards.js";
import { fitTentNames } from "../utils/tentNames.js";
import { compressImage, blobToDataUrl } from "../utils/imageCompress.js";
import { uploadSitePhoto, deleteSitePhoto } from "../utils/sitePhotos.js";
import { NAME_TAG_SIZES } from "../data/nameTagSizes.js";
import {
  CARD_TEMPLATES, CARD_INKS, CARD_FONTS, CARD_REF, SIZE_PRESETS, SIZE_LIMITS, LOGO_MODES,
  normalizeCardDesign, cardSize, presetOf, pageFit, cardScale, cmLabel,
} from "../data/cardDesign.js";
import EmptyState from "../components/ui/EmptyState.jsx";
import DraftText from "../components/ui/DraftText.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import base from "../styles/screenBase.module.css";
import styles from "./NameTagsScreen.module.css";

/**
 * Printable table cards, place cards and name tags.
 *
 * ── The decision the owner asked for ────────────────────────────────────────
 * "כרטיס שולחן" was trying to be two products at once. It is now one, and it is
 * **a card that stands on the table**: the number is the largest thing on the
 * page and is meant to be read from across a dark hall; the names are small and
 * secondary, there only so a guest can confirm they are in the right seat.
 *
 * Why that one and not the dense hostess sheet: the hostess sheet ALREADY
 * EXISTS — "לצוות האולם" on the seating screen prints exactly that, names only,
 * many tables per page. Building a second one here would repeat the mistake the
 * owner just spent an event discovering, where three things occupied the same
 * space. What does not exist is the artefact 300 guests need at 20:30, when
 * they are standing in a room they have never been in looking for a number.
 *
 * A card that has to be read across a room cannot be a flat sheet lying on the
 * cloth, so it prints as a TENT: two halves, the upper one rotated 180°, folded
 * on the dashed line. Both sides read, and it stands on its own.
 *
 * Nothing was removed. Place cards (one per SEAT — a couple needs two), wearable
 * name tags and small stickers are all still here.
 *
 * ── 171: the host's design and sizes ────────────────────────────────────────
 * A template (frame + font + ink), a line of their own, a logo or background
 * image, and a size per kind in centimetres (data/cardDesign.js). The preview
 * is the PAGES, drawn to scale: every length on a card is `n * var(--mm)`,
 * where --mm is a page-width fraction on screen and 1mm in print — so what the
 * host sees is what the printer lays out, and a name that would not fit is
 * shrunk on the preview first (useFitText) and prints at that size.
 */

/* perPage is print geometry — data/cardDesign.js pageFit, from the size the
   host chose. The default sizes are NAME_TAG_SIZES (the event-day service
   page quotes those numbers). */
const SIZES = NAME_TAG_SIZES;

const FRAME = {
  none: null,
  double: styles.frame_double,
  bar: styles.frame_bar,
  corners: styles.frame_corners,
};

const chunk = (list, n) => {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
};

/**
 * Shrinks a card's own text until it fits its box — a long name on a small
 * sticker, a big table name on a narrow tent. Measured on the preview, which
 * is the print layout at scale, and kept as --fit so the paper matches.
 *
 * Page by page (192 r3, P-06): the pages on or near the screen before the
 * first paint, the rest as they scroll into view, and every one before the
 * print dialog opens (beforeprint — the print button and Ctrl+P alike).
 * Fitting all of them up front laid out a 1,000-guest event's ~50 pages on
 * every switch of card kind; off screen they are skipped (content-visibility).
 */
function useFitText(rootRef, deps) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const pages = [...root.querySelectorAll("[data-page]")];
    const fitter = pageFitter(pages);
    const vh = window.innerHeight || 0;
    fitter.fitPages(pages.filter(p => {
      const r = p.getBoundingClientRect();
      return r.bottom >= -vh && r.top <= 2 * vh;
    }));
    let io = null;
    if (typeof IntersectionObserver === "function") {
      io = new IntersectionObserver(
        entries => fitter.fitPages(entries.filter(e => e.isIntersecting).map(e => e.target)),
        { rootMargin: "100% 0px" },
      );
      pages.forEach(p => io.observe(p));
    } else {
      fitter.fitEvery();
    }
    const beforePrint = () => fitter.fitEvery();
    window.addEventListener("beforeprint", beforePrint);
    // A face that arrives late changes every width; measure again when it does.
    let live = true;
    document.fonts?.ready?.then(() => { if (live) fitter.refit(); });
    // …and so does a logo: measured before it decoded, the text was fitted to
    // a card with no logo on it and the logo then pushed it out of the box —
    // and print uses the same --fit (review, 8.12).
    const imgs = [...root.querySelectorAll("img")].filter(i => !i.complete);
    const again = () => { if (live) fitter.refit(); };
    imgs.forEach(i => i.addEventListener("load", again, { once: true }));
    return () => {
      live = false;
      io?.disconnect();
      window.removeEventListener("beforeprint", beforePrint);
      imgs.forEach(i => i.removeEventListener("load", again));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** The frame and background a card carries — the same for every kind. */
function CardDecor({ design }) {
  const frame = FRAME[CARD_TEMPLATES.find(t => t.key === design.template)?.frame];
  return (
    <>
      {design.logo && design.logoMode === "bg" && (
        <img className={styles.logoBg} src={design.logo} alt="" />
      )}
      {frame && <span className={[styles.frame, frame].join(" ")} aria-hidden="true" />}
    </>
  );
}

/** The host's own line and top logo, above a card's content. */
function CardHead({ design }) {
  return (
    <>
      {design.logo && design.logoMode === "top" && (
        <img className={styles.logoTop} src={design.logo} alt="" />
      )}
      {design.topLine && <span className={styles.topLine}>{design.topLine}</span>}
    </>
  );
}

/** One side of the tent. Both sides are identical; only one is rotated. */
function TentFace({ card, showNames, design, flip = false }) {
  const { shown, more, size } = card.fit;
  const dense = showNames && size === "sm";
  return (
    <div className={[styles.tentFace, flip ? styles.tentFaceFlip : "", dense ? styles.tentFaceDense : ""].filter(Boolean).join(" ")}>
      <CardDecor design={design} />
      <div className={styles.faceBody} data-fit="">
        <CardHead design={design} />
        <span className={styles.tentBig} style={{ "--fs-big": card.bigMm }}>
          {card.big}
        </span>
        {card.full !== card.big && <span className={styles.tentFull}>{card.full}</span>}
        {/* Fitted to the face: a smaller size first, then "ועוד N" — never a
            list that silently loses its tail (סב35b). */}
        {showNames && shown.length > 0 && (
          <span className={[styles.tentNames, dense ? styles.tentNamesSm : ""].filter(Boolean).join(" ")}>
            {[...shown, ...(more > 0 ? [`ועוד ${more}`] : [])].join(" · ")}
          </span>
        )}
      </div>
    </div>
  );
}

export default function NameTagsScreen({ activeEvent: ev, patchEvent, showToast }) {
  const [size, setSize]           = useState("table");
  // The audience is kept per kind of card (192 SI-16). One shared value
  // carried "רק שאישרו" into table cards, where it is not an option (neither
  // button pressed), and "כל השולחנות" into place cards as "כל האורחים" — 220
  // cards became 345, unseated and pending guests included, unasked.
  const [scopes, setScopes]       = useState({ table: "seated", seat: "seated" });
  const [showTable, setShowTable] = useState(true);
  const [showNames, setShowNames] = useState(true);
  const [customOpen, setCustomOpen] = useState(false);
  const [logoErr, setLogoErr]     = useState(null);
  const [logoBusy, setLogoBusy]   = useState(false);
  const fileRef = useRef(null);
  const sheetRef = useRef(null);

  const design = useMemo(() => normalizeCardDesign(ev.cardDesign), [ev.cardDesign]);
  const setDesign = patch => patchEvent?.(e => ({ ...e, cardDesign: { ...normalizeCardDesign(e.cardDesign), ...patch } }));

  const isTableMode = size === "table";
  const scope = scopes[isTableMode ? "table" : "seat"];
  const setScope = v => setScopes(s => ({ ...s, [isTableMode ? "table" : "seat"]: v }));
  const dims  = cardSize(design, size);
  const fit   = pageFit(size, dims);
  const scale = cardScale(size, dims);
  const ref   = CARD_REF[size];
  const preset = presetOf(size, dims);

  const tableOf = useCallback(id => ev.tables?.find(t => t.id === id), [ev.tables]);

  // ── Per-seat cards (place cards / tags / stickers) ─────────────────────────
  const seatCards = useMemo(() => {
    const active = (ev.guests || []).filter(g => g.rsvp !== "declined");
    const pool = scope === "seated"
      ? active.filter(g => ev.seating?.[g.id])
      : scope === "confirmed"
        ? active.filter(g => g.rsvp === "confirmed")
        : active;

    // One card per SEAT, not per row — a party of four needs four place cards.
    return pool.flatMap(g => {
      const table = tableOf(ev.seating?.[g.id]);
      return guestSeatNames(g).map((seatName, i) => ({
        key: `${g.id}-${i}`,
        name: seatName,
        // The printed card said "שולחן שולחן 1" for every default-named
        // table — TableBuilderScreen already uses "שולחן" as the name prefix.
        table: table ? cardTableLabel(table) : "",
      }));
    }).sort((a, b) => a.name.localeCompare(b.name, "he"));
  }, [ev.guests, ev.seating, scope, tableOf]);

  // ── Table cards ────────────────────────────────────────────────────────────
  // How much text a face holds against the measured A4 face: the area at the
  // card's own type size, less what a top logo or the host's line takes.
  const tentDims = cardSize(design, "table");
  const tentScale = cardScale("table", tentDims);
  const room = (tentDims.w / CARD_REF.table.w / tentScale) * (tentDims.h / CARD_REF.table.h / tentScale)
    * (design.logo && design.logoMode === "top" ? 0.7 : 1) * (design.topLine ? 0.9 : 1);

  const tableCards = useMemo(() => {
    const active = (ev.guests || []).filter(g => g.rsvp !== "declined");
    return (ev.tables || [])
      .map(t => {
        const rows = active.filter(g => ev.seating?.[g.id] === t.id);
        // A reserve table is "רזרבה 1" — not "שולחן רזרבה 1", and not a big
        // "1" that reads as table 1 (192 SI-24).
        const reserve = isReserve(t);
        const big  = reserve ? cardTableLabel(t) : bigLabel(t);
        // Every person at the table by name, in the same order the place
        // cards are printed in, so the two artefacts agree.
        const names = rows.flatMap(g => guestSeatNames(g)).sort((a, b) => a.localeCompare(b, "he"));
        return {
          key: t.id,
          big,
          // How large that label may be set — a number gets the whole card, a
          // name gets the size that keeps it on one line and leaves the guests
          // their room. See utils/tableCardLabel.js; scaled to the card.
          bigMm: CARD_REF.table.big[bigLabelTier(big)] * tentScale,
          full: cardTableLabel(t),
          seats: rows.reduce((s, g) => s + seatsOf(g), 0),
          names,
          fit: fitTentNames(names, room),
        };
      })
      // An empty table gets no card: it is a card someone has to carry, fold
      // and place for a table nobody is sitting at.
      .filter(c => scope === "all" || c.seats > 0)
      .sort((a, b) => a.full.localeCompare(b.full, "he", { numeric: true }));
  }, [ev.tables, ev.guests, ev.seating, scope, tentScale, room]);

  const cards = isTableMode ? tableCards : seatCards;
  const pages = chunk(cards, fit.perPage);

  useFitText(sheetRef, [cards, design, size, dims.w, dims.h, showNames, showTable]);

  const ink  = CARD_INKS.find(i => i.key === design.ink)?.hex;
  const font = CARD_FONTS.find(f => f.key === design.font)?.stack;
  const sheetVars = {
    "--w": dims.w, "--h": dims.h, "--ph": fit.printedH, "--cols": fit.cols, "--s": scale,
    "--ink": ink, "--card-font": font, "--logo-op": design.logoOpacity,
    "--fs-top": ref.top * scale,
    ...(isTableMode
      ? { "--fs-full": ref.full * scale, "--fs-names": ref.names * scale, "--fs-names-sm": ref.namesSm * scale }
      : { "--fs-name": ref.name * scale, "--fs-table": ref.table * scale }),
  };

  // ── Size ───────────────────────────────────────────────────────────────────
  const setDims = d => setDesign({ sizes: { ...design.sizes, [size]: d } });
  const pickPreset = p => { setCustomOpen(false); setDims({ w: p.w, h: p.h }); };
  const maxH = SIZE_LIMITS.maxH(size);
  // The box always ends up showing the size that will print: a value past
  // the limit is clamped, and the box said "25" while the card printed at
  // 19 (review, 8.12) — the input is uncontrolled and its key had not moved.
  const setCm = (axis, input) => {
    const mm = Math.round(Number(input.value) * 10);
    const lo = axis === "w" ? SIZE_LIMITS.minW : SIZE_LIMITS.minH;
    const hi = axis === "w" ? SIZE_LIMITS.maxW : maxH;
    const next = Number.isFinite(mm) && mm > 0 ? Math.min(hi, Math.max(lo, mm)) : dims[axis];
    input.value = String(next / 10);
    if (next !== dims[axis]) setDims({ ...dims, [axis]: next });
  };

  // ── Logo / background ──────────────────────────────────────────────────────
  // Same path as the event site's photos: the cloud folder of a synced event,
  // the bytes themselves for an event that has no cloud row yet.
  const onLogo = async file => {
    setLogoErr(null);
    if (!file || !file.type.startsWith("image/")) { setLogoErr("יש לבחור קובץ תמונה"); return; }
    setLogoBusy(true);
    try {
      const prev = design.logo;
      // A background spans a whole card on paper, so it keeps more pixels
      // than a screen photo; PNG transparency survives as WebP.
      const { blob, ext } = await compressImage(file, 1600, 0.85);
      let src, failed = null;
      if (!ev.cloudId) src = await blobToDataUrl(blob);
      else {
        try { src = await uploadSitePhoto(ev.cloudId, blob, ext); }
        catch (e) { src = await blobToDataUrl(blob); failed = e?.message || String(e); }
      }
      setDesign({ logo: src });
      deleteSitePhoto(prev);
      if (failed) setLogoErr(`ההעלאה לענן התמונות נכשלה: ${failed}. היא שמורה בינתיים בתוך האירוע, ותועלה שוב אוטומטית.`);
      else showToast?.("התמונה נוספה לכרטיסים ✓");
    } catch {
      setLogoErr("שגיאה בעיבוד התמונה");
    } finally {
      setLogoBusy(false);
    }
  };
  const removeLogo = () => { deleteSitePhoto(design.logo); setDesign({ logo: null }); };

  return (
    <div className={[base.page, styles.root].join(" ")}>
      <div className={styles.screenOnly}>
        <PageHeader
          title="כרטיסי שולחן ותגי שם"
          mark="nameTags"
          sub="מעצבים פעם אחת, בוחרים גודל, ומדפיסים ישר מהדפדפן."
        />
      </div>

      <div className={styles.layout}>
        {/* The controls and the print bar share one column on a wide screen,
            stretched to the height of the pages, so the bar can stay at the
            bottom of the window the whole way down (192 M-22, verifier). On a
            phone the wrapper is display:contents and the bar is the layout's
            last item, for the same reason. */}
        <div className={styles.side}>
        <div className={[styles.screenOnly, styles.controls].join(" ")}>
          <div className={base.card}>
            <SectionLabel>מה מדפיסים</SectionLabel>

            {/* A wrapper per option group: the guided tour (124) lights the label
                AND its options — tagging the label alone lit a 19px line. */}
            <div data-tour="nametags.size">
              <p className={base.fieldHint}>סוג</p>
              <div className={styles.opts}>
                {SIZES.map(s => (
                  <button
                    key={s.key}
                    className={[styles.opt, size === s.key ? styles.optOn : ""].filter(Boolean).join(" ")}
                    onClick={() => { setSize(s.key); setCustomOpen(false); }}
                    aria-pressed={size === s.key}
                  >
                    <b>{s.label}</b>
                    <span>{s.note}</span>
                  </button>
                ))}
              </div>
            </div>

            <div data-tour="nametags.dims">
              <p className={[base.fieldHint, styles.groupGap].join(" ")}>גודל {isTableMode ? "(כל צד של הכרטיס המקופל)" : ""}</p>
              <div className={styles.chips} role="group" aria-label="גודל הכרטיס">
                {SIZE_PRESETS[size].map(p => (
                  <button key={p.key} type="button" aria-pressed={!customOpen && preset === p.key}
                    className={[styles.chip, !customOpen && preset === p.key ? styles.chipOn : ""].filter(Boolean).join(" ")}
                    onClick={() => pickPreset(p)}>
                    {p.label} <small>{cmLabel(p)}</small>
                  </button>
                ))}
                <button type="button" aria-pressed={customOpen || preset === "custom"}
                  className={[styles.chip, customOpen || preset === "custom" ? styles.chipOn : ""].filter(Boolean).join(" ")}
                  onClick={() => setCustomOpen(true)}>
                  מידה אישית{preset === "custom" ? <small>{cmLabel(dims)}</small> : null}
                </button>
              </div>
              {(customOpen || preset === "custom") && (
                <div className={styles.custom}>
                  <label className={styles.cmField}>
                    <span>רוחב</span>
                    <input className={base.input} type="number" inputMode="decimal" step="0.1"
                      min={SIZE_LIMITS.minW / 10} max={SIZE_LIMITS.maxW / 10}
                      defaultValue={dims.w / 10} key={`w-${size}-${dims.w}`}
                      onBlur={e => setCm("w", e.target)}
                      onKeyDown={e => { if (e.key === "Enter") setCm("w", e.target); }} />
                    <span>ס״מ</span>
                  </label>
                  <label className={styles.cmField}>
                    <span>גובה</span>
                    <input className={base.input} type="number" inputMode="decimal" step="0.1"
                      min={SIZE_LIMITS.minH / 10} max={maxH / 10}
                      defaultValue={dims.h / 10} key={`h-${size}-${dims.h}`}
                      onBlur={e => setCm("h", e.target)}
                      onKeyDown={e => { if (e.key === "Enter") setCm("h", e.target); }} />
                    <span>ס״מ</span>
                  </label>
                  <p className={base.fieldHint}>
                    עד {SIZE_LIMITS.maxW / 10} על {maxH / 10} ס״מ{isTableMode ? " — הכרטיס מודפס כפול לקיפול" : ""}.
                  </p>
                </div>
              )}
            </div>

            <div data-tour="nametags.scope">
              <p className={[base.fieldHint, styles.groupGap].join(" ")}>למי</p>
              <div className={styles.opts}>
                {(isTableMode
                  ? [
                    ["seated", "שולחנות מאוישים", "רק שולחנות שיושבים בהם"],
                    ["all",    "כל השולחנות",     "כולל שולחנות ריקים"],
                  ]
                  : [
                    ["seated",    "רק משובצים", "מי שכבר יש לו שולחן"],
                    ["confirmed", "רק שאישרו",  "כולל מי שעדיין לא שובץ"],
                    ["all",       "כל האורחים", "חוץ ממי שסירב"],
                  ]
                ).map(([v, l, note]) => (
                  <button
                    key={v}
                    className={[styles.opt, scope === v ? styles.optOn : ""].filter(Boolean).join(" ")}
                    onClick={() => setScope(v)}
                    aria-pressed={scope === v}
                  >
                    <b>{l}</b><span>{note}</span>
                  </button>
                ))}
              </div>
            </div>

            {isTableMode ? (
              <>
                <label className={styles.check}>
                  <input type="checkbox" checked={showNames} onChange={e => setShowNames(e.target.checked)} />
                  <span>הציגו את שמות היושבים מתחת למספר</span>
                </label>
                <p data-tour="nametags.fold" className={styles.foldNote}>
                  <Icon name="cards" size={15} /> כל כרטיס מודפס כפול — קפלו על הקו המקווקו
                  והכרטיס עומד לבד, קריא משני הצדדים.
                </p>
              </>
            ) : (
              <label className={styles.check}>
                <input type="checkbox" checked={showTable} onChange={e => setShowTable(e.target.checked)} />
                <span>הציגו מספר שולחן על הכרטיס</span>
              </label>
            )}

            {cards.length === 0 && (
              <EmptyState
                mark="nameTags"
                illustration="placecard"
                title={isTableMode ? "אין שולחנות להדפסה" : "אין כרטיסים להדפסה"}
                text={isTableMode
                  ? "הגדירו שולחנות ושבצו אליהם אורחים, או בחרו “כל השולחנות”."
                  : "בחרו קהל אחר, או שבצו אורחים לשולחנות תחילה."}
              />
            )}
          </div>

          {/* 171 — one design for every kind of card. */}
          <div className={base.card} data-tour="nametags.design">
            <SectionLabel>עיצוב</SectionLabel>

            <p className={base.fieldHint}>תבנית</p>
            <div className={styles.templates} role="group" aria-label="תבנית">
              {CARD_TEMPLATES.map(t => (
                <button key={t.key} type="button" aria-pressed={design.template === t.key}
                  className={[styles.tpl, design.template === t.key ? styles.tplOn : ""].filter(Boolean).join(" ")}
                  onClick={() => setDesign({ template: t.key, font: t.font, ink: t.ink })}>
                  <span className={styles.tplSample}
                    style={{ "--ink": CARD_INKS.find(i => i.key === t.ink)?.hex, "--card-font": CARD_FONTS.find(f => f.key === t.font)?.stack }}>
                    {FRAME[t.frame] && <span className={[styles.frame, FRAME[t.frame]].join(" ")} aria-hidden="true" />}
                    <span className={styles.tplWord}>12</span>
                  </span>
                  <b>{t.label}</b>
                </button>
              ))}
            </div>

            <p className={[base.fieldHint, styles.groupGap].join(" ")}>צבע</p>
            <div className={styles.inks} role="group" aria-label="צבע">
              {CARD_INKS.map(i => (
                <button key={i.key} type="button" aria-pressed={design.ink === i.key} aria-label={i.label} title={i.label}
                  className={[styles.ink, design.ink === i.key ? styles.inkOn : ""].filter(Boolean).join(" ")}
                  style={{ "--swatch": i.hex }}
                  onClick={() => setDesign({ ink: i.key })} />
              ))}
            </div>

            <div className={[base.grid2, styles.groupGap].join(" ")}>
              <label className={styles.field}>
                <span className={base.fieldHint}>גופן</span>
                <select className={base.select} value={design.font} onChange={e => setDesign({ font: e.target.value })}>
                  {CARD_FONTS.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
              </label>
              <label className={styles.field}>
                <span className={base.fieldHint}>שורה משלכם (אופציונלי)</span>
                {/* Handed to the cards after a pause in typing, not per key:
                    every change re-fits every card (192 SI-17, P-06). */}
                <DraftText className={base.input} value={design.topLine} maxLength={60}
                  placeholder={ev.name ? `למשל: ${ev.name}` : "למשל: החתונה של דנה ויוסי"}
                  onCommit={v => setDesign({ topLine: v })} />
              </label>
            </div>

            <p className={[base.fieldHint, styles.groupGap].join(" ")}>לוגו או תמונת רקע</p>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
              onChange={e => { if (e.target.files[0]) onLogo(e.target.files[0]); e.target.value = ""; }} />
            <div className={styles.logoRow}>
              {design.logo && <img className={styles.logoThumb} src={design.logo} alt="התמונה שנבחרה" />}
              <button type="button" className={base.btnSecondary} disabled={logoBusy} onClick={() => fileRef.current?.click()}>
                {logoBusy ? "מעלה…" : design.logo ? "החליפו תמונה" : "העלו לוגו או תמונה"}
              </button>
              {design.logo && (
                <button type="button" className={[base.btnSm, base.btnGhost].join(" ")} onClick={removeLogo}>הסירו</button>
              )}
            </div>
            {logoErr && <p role="alert" className={base.fieldError}>{logoErr}</p>}
            {design.logo && (
              <>
                <div className={[base.seg, styles.groupGap].join(" ")} role="group" aria-label="איפה התמונה">
                  {LOGO_MODES.map(m => (
                    <button key={m.key} type="button" aria-pressed={design.logoMode === m.key}
                      className={[base.segBtn, design.logoMode === m.key ? base.segActive : ""].filter(Boolean).join(" ")}
                      onClick={() => setDesign({ logoMode: m.key })}>{m.label}</button>
                  ))}
                </div>
                {design.logoMode === "bg" && (
                  <label className={[styles.field, styles.groupGap].join(" ")}>
                    <span className={base.fieldHint}>כמה חזקה התמונה — חלשה יותר, הטקסט קריא יותר</span>
                    <input type="range" min="0.1" max="1" step="0.05" value={design.logoOpacity}
                      onChange={e => setDesign({ logoOpacity: Number(e.target.value) })} />
                  </label>
                )}
              </>
            )}
          </div>
        </div>

        {/* Print comes after the design, not before it (192 M-22): on a phone
            the button sat above "עיצוב" and the order read choose → print →
            design. A bar of its own, held at the bottom of the window from the
            top of the screen to the last page, on a phone and on a wide
            screen alike — the pages run to fifteen screens and more. */}
        <div data-tour="nametags.print" data-bottom-bar="always" className={[styles.screenOnly, styles.printBar].join(" ")}>
          <button className={base.btnPrimary} onClick={() => window.print()} disabled={cards.length === 0}>
            <Icon name="print" /> הדפיסו {cards.length} {isTableMode ? "כרטיסי שולחן" : "כרטיסים"}
          </button>
          <span className={styles.count}>
            {/* Exact for every size — the place-card line said "בערך". */}
            {`${fit.perPage} בעמוד · ${pages.length === 1 ? "דף אחד" : pages.length + " דפים"}`}
          </span>
        </div>
        </div>

        {/* The print surface: the pages, to scale. On screen a preview; in
            print everything else is hidden and each page is a sheet. */}
        {cards.length > 0 && (
          <div className={styles.previewCol}>
            <p className={[styles.previewNote, styles.screenOnly].join(" ")}>
              כך ייצאו הדפים — {cmLabel(dims)} לכרטיס, {fit.perPage} בעמוד A4:
            </p>
            <div className={styles.pagesScroll}>
              <div className={styles.pagesBox}>
                <div ref={sheetRef} data-tour="nametags.preview" data-print-preview=""
                  className={[styles.sheet, styles["sheet_" + size]].join(" ")}
                  style={sheetVars}>
                  {pages.map((page, pi) => (
                    <div key={pi} className={styles.page} data-page="">
                      {isTableMode
                        ? page.map(c => (
                          <div key={c.key} className={styles.tent}>
                            {/* Upper half, upside-down: once folded it faces the
                                other side of the table. Two halves, one fold. */}
                            <TentFace card={c} showNames={showNames} design={design} flip />
                            <div className={styles.tentFold} aria-hidden="true" />
                            <TentFace card={c} showNames={showNames} design={design} />
                          </div>
                        ))
                        : page.map(c => (
                          <div key={c.key} className={styles.card}>
                            <CardDecor design={design} />
                            <div className={styles.faceBody} data-fit="">
                              <CardHead design={design} />
                              <span className={styles.cardName}>{c.name}</span>
                              {showTable && c.table && <span className={styles.cardTable}>{c.table}</span>}
                            </div>
                          </div>
                        ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
