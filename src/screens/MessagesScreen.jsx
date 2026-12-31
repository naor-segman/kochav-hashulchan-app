import { useEffect, useMemo, useRef, useState } from "react";
import { messageSignature } from "../data/company.js";
import {
  MESSAGE_STAGES, audienceFor, audienceLabel, reachable,
  renderTemplate, whatsappLink, linkForStage,
} from "../data/messageSequence.js";
import { fmtDate } from "../utils/dateFormat.js";
import { buildGuestCardUrl } from "../utils/guestCard.js";
import { personalize, ensureGuestLinkToken, linkViewStatus, linkViewOf, stampLinkSent, PERSONAL_LINK_KEYS } from "../utils/guestLink.js";
import { useGuestLinkViews } from "../hooks/useGuestLinkViews.js";
import { ViewChip } from "../components/guests/PersonalLink.jsx";
import Field from "../components/ui/Field.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import StatPill from "../components/ui/StatPill.jsx";
import base from "../styles/screenBase.module.css";
import Icon from "../components/ui/Icon.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import styles from "./MessagesScreen.module.css";
import { useShareGate } from "../components/share/useShareGate.jsx";
import { setUnsavedWork } from "../utils/unsavedWork.js";
import { norm } from "../utils/arrival.js";

const LINK_SLOT = /\{\{\s*קישור\s*\}\}/;
const CARD_SLOT = /\{\{\s*כרטיס\s*\}\}/;

/**
 * One place for everything sent to guests.
 *
 * Two problems at once: the WhatsApp button and templates were buried in the
 * guest list where hosts never found them, and there was no sequence at all —
 * just one message at a time with nothing tracking who already got what.
 *
 * Sending is still manual (WhatsApp opens with the text ready). Everything
 * around it — sequence, audiences, per-guest sent state, cost estimate — is
 * built, so connecting an API later is a connection rather than a project.
 */
export default function MessagesScreen({ activeEvent: ev, patchEvent, showToast }) {
  // A message that carries a public link (the stage's page, or the guest's
  // entry card) resolves to nothing in guest mode, so sending forty of them is
  // worse than sending none — see useShareGate. A message with NO link (a
  // save-the-date before its page is published, the thank-you) depends on
  // nothing in the cloud and is sent as is: the gate blocked it with a reason
  // that did not apply to it (192 DP-12).
  const { guard, gate } = useShareGate();
  const { confirm, dialog } = useConfirm();
  // Who opened their personal link (138).
  const [linkViews] = useGuestLinkViews(ev.cloudId);
  const [openStage, setOpenStage] = useState("invitation");
  const [editing, setEditing]     = useState(null);

  // Memoized on the event fields themselves: `ev.messagesSent || {}` builds a
  // fresh object on every render when the field is absent, which made the
  // stages memo below recompute every time regardless of its dependencies.
  const sent   = useMemo(() => ev.messagesSent     || {}, [ev.messagesSent]);      // { [stageKey]: { [guestId]: ts } }
  const custom = useMemo(() => ev.messageTemplates || {}, [ev.messageTemplates]);  // { [stageKey]: body }

  /* ONE LINK PER STAGE (checklist 88). This was a single `link` for all six —
     the RSVP token if there was one, else the site — so the save-the-date,
     sent months before any invitation exists, asked guests to confirm
     attendance, and the event site reached almost nobody. See STAGE_LINKS in
     messageSequence.js for which link each stage carries and why. */
  const stages = useMemo(() => MESSAGE_STAGES.map(s => {
    const audience  = audienceFor(s, ev.guests);
    const withPhone = reachable(audience);
    const done      = audience.filter(g => sent[s.key]?.[g.id]).length;
    const link      = linkForStage(s.key, ev, window.location.origin);
    // `audienceKey` keeps the stage's own key: `audience` is replaced by the
    // guest list, and audienceLabel(list) found nothing and said "כל האורחים"
    // on every stage — the reminder that goes to 2 people said everyone
    // (third review 30.9, סב53).
    return { ...s, body: custom[s.key] ?? s.body, audience, audienceKey: s.audience, withPhone, done, link };
  }), [ev, sent, custom]);

  const totalPlanned = stages.reduce((n, s) => n + s.withPhone.length, 0);

  // `personal`: the message carried the guest's own link (138), so the same
  // write records the link as sent — what makes the list's "לא פתח" true.
  // One patch: the token was minted before WhatsApp opened, not when it was sent.
  const markSent = (stageKey, guestId, personal = false) => patchEvent(e => {
    const at = Date.now();
    return {
      ...e,
      ...(personal ? { guests: stampLinkSent(e.guests, guestId, at) } : {}),
      messagesSent: {
        ...(e.messagesSent || {}),
        [stageKey]: { ...((e.messagesSent || {})[stageKey] || {}), [guestId]: at },
      },
    };
  });

  /* ── Opened is not sent (ת2) ───────────────────────────────────────────────
     A tap on "שלחו" opens WhatsApp with the text ready; the guest is sent
     nothing until the host presses send THERE. The guest used to be marked
     "נשלח" at the tap — a host who closed WhatsApp without sending saw the
     guest done, the count went up, and the reminders skipped them.

     So the tap only records that WhatsApp was OPENED, and the row asks
     "נשלח?" — focused when the host comes back to this tab. Only "כן" writes
     to messagesSent, the synced field, in the same shape as before. "Opened"
     is this device's, kept in sessionStorage: it is a question waiting for
     the person who tapped, not a fact about the guest, so it is not synced. */
  const openedKey = `kh_msg_opened:${ev.id}`;
  const [opened, setOpened] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(openedKey) || "{}") || {}; } catch { return {}; }
  });
  useEffect(() => {
    try { sessionStorage.setItem(openedKey, JSON.stringify(opened)); } catch { /* full or blocked */ }
  }, [openedKey, opened]);
  const setOpenedFor = (stageKey, guestId, on) => setOpened(prev => {
    const stage = { ...(prev[stageKey] || {}) };
    if (on) stage[guestId] = Date.now(); else delete stage[guestId];
    return { ...prev, [stageKey]: stage };
  });
  const confirmSent = (stageKey, guestId, personal = false) => {
    markSent(stageKey, guestId, personal);
    setOpenedFor(stageKey, guestId, false);
  };

  // Back from WhatsApp: put focus on the question for the guest just opened.
  const lastOpened = useRef(null);
  useEffect(() => {
    const onVisible = () => {
      if (document.hidden || !lastOpened.current) return;
      document.querySelector(`[data-ask-sent="${lastOpened.current}"]`)?.focus();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  const clearStage = async (stageKey) => {
    if (!await confirm("לאפס את הסימונים של השלב הזה?", { danger: true, confirmLabel: "אפסו" })) return;
    patchEvent(e => {
      const next = { ...(e.messagesSent || {}) };
      delete next[stageKey];
      return { ...e, messagesSent: next };
    });
    showToast("הסימונים אופסו");
  };

  /* ── Template drafts (192 DP-09) ────────────────────────────────────────
     The editor kept its text in its own state, so opening another stage (which
     unmounts it) or leaving the screen threw the typing away without a word,
     and reopening showed the default again. Drafts live here, per stage, and
     in this tab's sessionStorage: a stage closed and reopened, or the screen
     left and come back to, shows the draft as it was, marked as not saved.
     Closing the tab with a draft asks first, and an app update waits. */
  const draftsKey = `kh_msg_drafts:${ev.id}`;
  const [drafts, setDrafts] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(draftsKey) || "{}") || {}; } catch { return {}; }
  });
  const hasDrafts = Object.keys(drafts).length > 0;
  useEffect(() => {
    try {
      if (hasDrafts) sessionStorage.setItem(draftsKey, JSON.stringify(drafts));
      else sessionStorage.removeItem(draftsKey);
    } catch { /* full or blocked: the draft still lives while the screen is open */ }
  }, [draftsKey, drafts, hasDrafts]);
  useEffect(() => {
    setUnsavedWork("message-templates", hasDrafts);
    if (!hasDrafts) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDrafts]);
  useEffect(() => () => setUnsavedWork("message-templates", false), []);
  const setDraft = (stageKey, body, saved) => setDrafts(prev => {
    const next = { ...prev };
    if (body === saved) delete next[stageKey]; else next[stageKey] = body;
    return next;
  });
  const dropDraft = (stageKey) => setDrafts(prev => {
    if (!(stageKey in prev)) return prev;
    const next = { ...prev };
    delete next[stageKey];
    return next;
  });

  const saveTemplate = (stageKey, body) => {
    patchEvent(e => ({ ...e, messageTemplates: { ...(e.messageTemplates || {}), [stageKey]: body } }));
    dropDraft(stageKey);
    setEditing(null);
    showToast("התבנית עודכנה ✓");
  };

  const resetTemplate = (stageKey) => {
    patchEvent(e => {
      const next = { ...(e.messageTemplates || {}) };
      delete next[stageKey];
      return { ...e, messageTemplates: next };
    });
    dropDraft(stageKey);
    setEditing(null);
    showToast("התבנית הוחזרה לברירת המחדל");
  };

  const cancelEdit = (stageKey) => { dropDraft(stageKey); setEditing(null); };

  /* ── Finding a guest in a long stage (192 DP-05) ────────────────────────
     The invitation goes to everyone with a phone — 126 rows at a mid-size
     wedding — and the list was a 420px box with its own scrollbar inside a
     scrolling page, with no way to find one guest. The list now scrolls with
     the page; a search box and "רק מי שעוד לא קיבל" sit above it once it is
     long, and the guests still to send come first. */
  const [query, setQuery] = useState("");
  const [onlyPending, setOnlyPending] = useState(false);
  const LONG_LIST = 8;
  /* …but a list that scrolls with the page made an open invitation stage
     ~7,800px tall on a phone, with the later stages below all of it (192,
     verifier). The first LIST_PAGE rows show; the rest are one tap away. The
     guests still to send come first and a sent one moves to the end, so
     working down from the top never needs the rest. A search shows every match. */
  const LIST_PAGE = 25;
  const [fullList, setFullList] = useState({});

  const tableOf = g => {
    const tid = ev.seating?.[g.id];
    return tid ? ev.tables?.find(t => t.id === tid) : null;
  };

  // RG9: a template that asks for {{קישור}} on a stage whose page is not
  // published goes out without it — "נשמח שתאשרו הגעה:" and then nothing. It
  // was sent, and marked sent, with one tap. Now the first send of such a
  // stage asks, once per stage per visit; "no" sends and marks nothing.
  const [noLinkOk, setNoLinkOk] = useState(() => new Set());
  const missingLink = stage => !stage.link && LINK_SLOT.test(stage.body || "");
  // What the message carries that lives in the cloud: the stage's page, or the
  // guest's entry card (built whenever the invite token exists).
  const hasCard = stage => CARD_SLOT.test(stage.body || "") && !!ev.tokens?.invite;
  const carriesLink = stage => (!!stage.link && LINK_SLOT.test(stage.body || "")) || hasCard(stage);
  const sendTo = async (stage, g, url) => {
    if (missingLink(stage) && !noLinkOk.has(stage.key)) {
      const ok = await confirm(
        "בהודעה הזאת יש מקום לקישור, אבל הדף שלה עוד לא פורסם — היא תצא בלי קישור.\n\n"
        + "אפשר לפרסם את הדף קודם, או לשלוח בכל זאת.",
        { confirmLabel: "שלחו בלי קישור" },
      );
      if (!ok) return;
      setNoLinkOk(prev => new Set(prev).add(stage.key));
    }
    setOpenedFor(stage.key, g.id, true);
    lastOpened.current = `${stage.key}:${g.id}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  // Does this stage's {{קישור}} go out personal (138)? Its page has to take a
  // guest token — the RSVP form, the invitation, the save-the-date, the site.
  const personalLink = stage => !!stage.link && PERSONAL_LINK_KEYS.has(stage.link.key) && LINK_SLOT.test(stage.body || "");

  const textFor = (stage, g) =>
    renderTemplate(stage.body, {
      event: { ...ev, date: fmtDate(ev.date) },
      // Each guest's own address (138): the page greets them by name, and the
      // host sees here who opened it. A guest with no token yet gets the
      // general link in the PREVIEW only — the send mints one first.
      guest: g, table: tableOf(g), link: personalize(stage.link, g.linkToken),
      // The guest's own entry card (צ). A sample guest in the preview has no id
      // and gets none.
      card: g.id ? buildGuestCardUrl(window.location.origin, ev.tokens?.invite, g, tableOf(g)) : null,
    }) + messageSignature();

  return (
    <div className={base.page}>
      {dialog}
      <PageHeader
        title="הודעות לאורחים"
        mark="messages"
        sub="רצף ההודעות משמירת התאריך ועד התודה — עם סימון למי כבר שלחתם."
        aside={
          <div className={base.pills}>
            <StatPill n={stages.reduce((n, s) => n + s.done, 0)} label="נשלחו" color="var(--green)" />
            <StatPill n={totalPlanned} label="מתוכננות" primary />
          </div>
        }
      />

      {/* What the host needs from this card is the answer to "will this cost me
          money?", and that answer is no. What used to follow it — a projected
          bill for automated sending we have not built, at a rate we had guessed
          — is our cost structure, not theirs. It priced a service they cannot
          buy and cannot avoid, on a screen whose job is to help them send an
          invitation. The analysis moved to WORKPLAN, where it belongs and where
          it now carries Meta's real rate card. */}
      <div data-tour="messages.how" className={base.card}>
        <SectionLabel>עלות</SectionLabel>
        <p className={base.fieldHint}>
          השליחה נעשית מהוואטסאפ שלכם, ולכן <b>ללא עלות</b> — כאן רק מכינים את
          הטקסט, בוחרים למי, ורואים למי כבר שלחתם.
        </p>
      </div>

      {stages.map(stage => {
        const isOpen  = openStage === stage.key;
        const pending = stage.withPhone.filter(g => !sent[stage.key]?.[g.id]);
        // The rows as listed: searched, filtered, and still-to-send first (the
        // order is otherwise the list's own).
        const long    = stage.withPhone.length > LONG_LIST;
        const q       = long ? norm(query) : "";
        const digits  = q.replace(/\D/g, "");
        const isSent  = g => !!sent[stage.key]?.[g.id] && !opened[stage.key]?.[g.id];
        const shown   = stage.withPhone
          .filter(g => !q || norm(g.name).includes(q) || (digits && String(g.phone || "").replace(/\D/g, "").includes(digits)))
          .filter(g => !(long && onlyPending && isSent(g)));
        const ordered = [...shown.filter(g => !isSent(g)), ...shown.filter(isSent)];
        const capped  = !q && !fullList[stage.key] && ordered.length > LIST_PAGE + 5;
        const rows    = capped ? ordered.slice(0, LIST_PAGE) : ordered;
        const rest    = ordered.length - rows.length;
        const noPhone = stage.audience.length - stage.withPhone.length;

        return (
          <div data-tour={stage.key === "saveTheDate" ? "messages.stages" : undefined} key={stage.key} className={base.card}>
            <button
              className={styles.stageHead}
              onClick={() => setOpenStage(isOpen ? null : stage.key)}
              aria-expanded={isOpen}
            >
              <span className={styles.stageIcon} aria-hidden="true"><Icon name={stage.icon} size={18} /></span>
              <span className={styles.stageMain}>
                <span className={styles.stageTitle}>{stage.label}</span>
                <span className={styles.stageWhen}>
                  {stage.when} · {audienceLabel(stage.audienceKey)}
                </span>
              </span>
              {drafts[stage.key] !== undefined && !isOpen && (
                <span className={styles.draftTag}>טיוטה לא שמורה</span>
              )}
              <span className={styles.stageCount}>
                {stage.done}/{stage.withPhone.length}
              </span>
              <span className={styles.chev} aria-hidden="true"><Icon name={isOpen ? "chevronUp" : "chevronDown"} size={14} /></span>
            </button>

            {isOpen && (
              <div className={styles.stageBody}>
                {editing === stage.key || drafts[stage.key] !== undefined ? (
                  <TemplateEditor
                    value={drafts[stage.key] ?? stage.body}
                    dirty={drafts[stage.key] !== undefined}
                    onChange={body => setDraft(stage.key, body, stage.body)}
                    onSave={() => saveTemplate(stage.key, drafts[stage.key] ?? stage.body)}
                    onReset={() => resetTemplate(stage.key)}
                    onCancel={() => cancelEdit(stage.key)}
                  />
                ) : (
                  <>
                    {/* The message as a guest will read it, not the template:
                        the raw {{שם}} was what the host saw here (WORKPLAN
                        108). Filled for a real guest of this stage — the
                        first one it goes to — through the same textFor that
                        builds what is sent, so the two cannot differ. With no
                        guest yet the name slot says what goes there. */}
                    {(() => {
                      // Someone this stage actually SENDS to: a guest with a
                      // phone first, then anyone in its audience — never a guest
                      // outside it. The reminder was previewed "for" a guest who
                      // had declined, beside "no guests match this stage"
                      // (29.9 review). Nobody in the audience: a placeholder.
                      const sample = stage.withPhone.find(g => g.name?.trim())
                        || stage.audience.find(g => g.name?.trim())
                        || { id: "", name: "שם האורח" };
                      return <>
                        {/* <bdi>: a Latin name ending in a period ("Tal S.")
                            painted its period on the wrong side (review). */}
                        <p className={styles.previewFor}>כך ההודעה תיראה אצל <bdi>{sample.name}</bdi>:</p>
                        <div data-tour="messages.preview" className={styles.preview}>{textFor(stage, sample)}</div>
                      </>;
                    })()}
                    {/* Which page {{קישור}} opens in THIS stage, said out loud.
                        With one link per stage the host can no longer assume
                        "the link" means the RSVP form — and when a stage has
                        none (the site is not published, say), the message goes
                        out without it, which the host must hear here rather
                        than discover from a guest. */}
                    {/* And what the message carries besides: the "פרטי הגעה"
                        stage sends each guest's entry card, and said "בלי
                        קישור" above a preview showing the card's link (192
                        DP-18). Said from the template itself, so an edited
                        message is described as it is. */}
                    <p data-tour="messages.link" className={styles.linkNote}>
                      {(() => {
                        const slot = LINK_SLOT.test(stage.body || "");
                        const card = hasCard(stage);
                        const linkPart = stage.link && slot
                          ? <>הקישור בהודעה הזאת: <b>{stage.link.label}</b>.</>
                          : slot ? "הקישור לא ייכלל בהודעה — הדף שמתאים לה עוד לא פורסם." : null;
                        const cardPart = card ? "כל אורח מקבל בהודעה את כרטיס הכניסה האישי שלו." : null;
                        const ownPart = personalLink(stage)
                          ? "הקישור אישי לכל אורח — הדף נפתח אצלו עם השם שלו, ותראו כאן מי פתח." : null;
                        if (!linkPart && !cardPart) return "ההודעה הזאת יוצאת בלי קישור.";
                        return <>{linkPart}{ownPart ? <> {ownPart}</> : null}{linkPart && cardPart ? " " : null}{cardPart}</>;
                      })()}
                    </p>
                    <div className={styles.stageActions}>
                      {/* Quiet: the stage's job is sending, not editing (colour rule,
                          tokens.css — magenta is the one action). It was the only
                          filled button in the stage, louder than every send. */}
                      <button className={[base.btnSm, base.btnGhost].join(" ")} onClick={() => setEditing(stage.key)}>ערכו תבנית</button>
                      {stage.done > 0 && (
                        <button className={[base.btnSm, base.btnGhost].join(" ")}
                          onClick={() => clearStage(stage.key)}>אפסו סימונים</button>
                      )}
                    </div>
                  </>
                )}

                {stage.audience.length === 0 ? (
                  <p className={styles.empty}>אין אורחים שמתאימים לשלב הזה כרגע.</p>
                ) : (
                  <>
                    <p className={styles.summary}>
                      {stage.withPhone.length} אורחים עם טלפון
                      {noPhone > 0 && <> · <span className={styles.warn}>{noPhone} ללא טלפון — לא ניתן לשלוח</span></>}
                    </p>

                    {stage.withPhone.length > LONG_LIST && (
                      <div className={styles.listTools}>
                        <input
                          type="search"
                          className={[base.input, styles.listSearch].join(" ")}
                          value={query}
                          onChange={e => setQuery(e.target.value)}
                          placeholder="חיפוש אורח לפי שם או טלפון"
                          aria-label="חיפוש אורח ברשימת השליחה"
                          autoComplete="off"
                        />
                        <label className={styles.onlyPending}>
                          <input type="checkbox" checked={onlyPending} onChange={e => setOnlyPending(e.target.checked)} />
                          רק מי שעוד לא קיבל ({pending.length})
                        </label>
                      </div>
                    )}

                    <div data-tour={stage.withPhone.length ? "messages.guests" : undefined} className={styles.guestList}>
                      {ordered.length === 0 && <p className={styles.empty}>אין אורח שמתאים לחיפוש.</p>}
                      {rows.map(g => {
                        const already = !!sent[stage.key]?.[g.id];
                        const asking  = !!opened[stage.key]?.[g.id];
                        const url = whatsappLink(g.phone, textFor(stage, g));
                        return (
                          <div key={g.id} className={[styles.guestRow, already && !asking ? styles.guestDone : ""].filter(Boolean).join(" ")}>
                            <span className={styles.guestWho}>
                              <span className={styles.guestName}>
                                {g.name}
                                {/* Only while the guest has not answered — an answer
                                    says more than a view, as in the guest list. */}
                                {personalLink(stage) && (g.rsvp || "pending") === "pending"
                                  && <ViewChip status={linkViewStatus(g, linkViews)} view={linkViewOf(g, linkViews)} />}
                              </span>
                              {/* The number the message goes to. */}
                              <span className={styles.guestPhone} dir="ltr">{g.phone}</span>
                            </span>
                            {already && !asking && <span className={styles.sentTag}>נשלח <Icon name="check" size={11} /></span>}
                            {asking ? (
                              <span className={styles.askSent} role="group" aria-label={`נשלחה ההודעה ל${g.name}?`}>
                                <span className={styles.askText}>נפתח בוואטסאפ — נשלח?</span>
                                <button
                                  type="button"
                                  className={styles.askYes}
                                  data-ask-sent={`${stage.key}:${g.id}`}
                                  onClick={() => confirmSent(stage.key, g.id, personalLink(stage))}
                                  aria-label={`כן, נשלחה ל${g.name}`}
                                >כן</button>
                                <button
                                  type="button"
                                  className={styles.askNo}
                                  onClick={() => setOpenedFor(stage.key, g.id, false)}
                                  aria-label={`לא נשלחה ל${g.name}`}
                                >לא</button>
                              </span>
                            ) : url && (
                              <button
                                className={styles.waBtn}
                                type="button"
                                /* Which guest (192 G4-04): the list held 126 buttons all
                                   named "שלחו בוואטסאפ". The visible words come first. */
                                aria-label={`${already ? "שלחו שוב" : "שלחו בוואטסאפ"} ל${g.name}`}
                                onClick={() => {
                                  // The guest's token is minted at the send, never
                                  // in the background (138). "לא פתח" waits for the
                                  // host's "כן" below (markSent).
                                  const send = () => sendTo(stage, g, personalLink(stage)
                                    ? whatsappLink(g.phone, textFor(stage, { ...g, linkToken: ensureGuestLinkToken(g, patchEvent) }))
                                    : url);
                                  return carriesLink(stage) ? guard("ההודעה לאורחים", send) : send();
                                }}
                              >
                                {already ? "שלחו שוב" : "שלחו בוואטסאפ"}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {capped && (
                      <button
                        type="button"
                        className={[base.btnSecondary, styles.moreBtn].join(" ")}
                        onClick={() => setFullList(f => ({ ...f, [stage.key]: true }))}
                      >
                        הציגו את כל הרשימה · עוד {rest} אורחים
                      </button>
                    )}

                    {pending.length > 0 && (
                      <p className={styles.hint}>
                        <Icon name="bulb" /> לחיצה על "שלחו" פותחת את וואטסאפ עם הטקסט מוכן. אחרי שתלחצו "שלח"
                        בוואטסאפ ותחזרו לכאן, סמנו "כן" — רק אז האורח נספר כמי שקיבל את ההודעה.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
      {gate}
    </div>
  );
}

function TemplateEditor({ value, dirty, onChange, onSave, onReset, onCancel }) {
  return (
    <div className={styles.editor}>
      <Field label="תוכן ההודעה" hint="{{שם}} · {{אירוע}} · {{תאריך}} · {{מקום}} · {{שולחן}} · {{קישור}} · {{כרטיס}} (כרטיס כניסה אישי)">
        <textarea className={base.input} rows={8} value={value} onChange={e => onChange(e.target.value)} />
      </Field>
      {dirty && <p className={styles.draftNote}>השינויים עוד לא נשמרו — לחצו &quot;שמרו&quot; כדי שההודעה תצא כך.</p>}
      <div className={styles.stageActions}>
        <button className={base.btnPrimary} onClick={onSave}>שמרו</button>
        <button className={[base.btnSm, base.btnGhost].join(" ")} onClick={onReset}>ברירת מחדל</button>
        <button className={[base.btnSm, base.btnGhost].join(" ")} onClick={onCancel}>ביטול</button>
      </div>
    </div>
  );
}
