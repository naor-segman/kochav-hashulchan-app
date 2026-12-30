/**
 * One evening's run of the host summaries (WORKPLAN 166) — everything the
 * function send-daily-summary does except talk to the network, so it can be
 * driven by vitest with fakes (supabase/tests/dailySummaryRun.test.js).
 *
 * For every host with at least one device subscribed, or who asked for the
 * summary by email (summary_prefs, 20261214300200):
 *   • skip when a summary already went out on Israel's date today;
 *   • compute each upcoming event's summary (dailySummary.js — the same code
 *     as the card in the app);
 *   • skip when nothing is worth a notification, or when the words are the
 *     words sent last time;
 *   • send ONE notification to each of the host's devices; a device the push
 *     service calls gone (404/410) is deleted;
 *   • and, for a host who chose email, ONE email from the same computation —
 *     the same day and the same words decide both channels (one
 *     daily_summary_state row). A host with email and no device still gets
 *     it. With no email key (`sendEmail` null) email is skipped and the
 *     hosts who asked for it are counted (`emailUnconfigured`);
 *   • record the day only when at least one channel took it — a host whose
 *     every device and email failed is tried again at the next run;
 *   • a batch whose reads fail is counted (`batchErrors`) and skipped — the
 *     other hosts of the evening still get theirs;
 *   • an event's SECOND manager (195.7c) gets it too, for the events shared
 *     with them, on their own channels (owner's decision 21, 30.12: "גם
 *     למנהל הנוסף, רק אם הפעיל אצלו התראות/מייל") — they are among the hosts
 *     above only when they subscribed a device or chose email themselves.
 *     `db.sharedEvents(users)` reads those events; without it, own events only.
 *
 * Plain JavaScript, no imports beyond its neighbour.
 */
import { computeDailySummary, daysBetween, jerusalemDay, pushMessage, shouldNotify, summaryFingerprint, summaryWindow } from "./dailySummary.js";
import { summaryEmail, ACCOUNT_URL } from "./summaryEmail.js";

/** Hosts per round of queries — bounds the `.in("user_id", …)` lists. */
export const USER_BATCH = 50;
/**
 * Event ids per answers/views query. Those go out as a PostgREST GET with
 * `event_id=in.(…)` — about 37 bytes an id — so fifty hosts' events in one
 * list could pass a gateway's 8–16 KB URL limit at a couple of hundred events.
 * Bounded by event count, not by host count (review of 166).
 */
export const EVENT_ID_CHUNK = 100;

async function inChunks(ids, read) {
  const out = [];
  for (let i = 0; i < ids.length; i += EVENT_ID_CHUNK) out.push(...await read(ids.slice(i, i + EVENT_ID_CHUNK)));
  return out;
}

/**
 * @param {object} a
 * @param {object} a.db     data access (see the function for the methods)
 * @param {(sub: object, payload: string) => Promise<{ok: boolean, gone: boolean, status: number}>} a.send
 * @param {((mail: {to: string, subject: string, html: string, text: string, headers?: object}, idempotencyKey: string) => Promise<{ok: boolean, status: number}>) | null} [a.sendEmail]
 *        null when no email key is configured
 * @param {Date}   [a.now]
 * @param {boolean} [a.dryRun]  compute and report, write and send nothing
 */
export async function runDailySummary({ db, send, sendEmail = null, now = new Date(), dryRun = false }) {
  const { since, day } = summaryWindow(now);
  const today = jerusalemDay(now);
  const report = { day, hosts: 0, sent: 0, skippedToday: 0, nothingNew: 0, sameAsLast: 0, expired: 0, failed: 0, batchErrors: 0,
    emailed: 0, emailFailed: 0, emailUnconfigured: 0, messages: dryRun ? [] : undefined };

  const subs = await db.subscriptions();
  const byUser = new Map();
  for (const s of subs) {
    if (!byUser.has(s.user_id)) byUser.set(s.user_id, []);
    byUser.get(s.user_id).push(s);
  }
  // The hosts who chose email, with their address. Without a key nobody is
  // emailed: they are counted, and a host with email only is left out.
  // A failed read costs the email channel only: push still goes out tonight.
  let emailRows = [];
  try { emailRows = db.emailHosts ? await db.emailHosts() : []; } catch { report.emailReadFailed = true; }
  const emailOf = new Map();
  if (sendEmail) {
    for (const r of emailRows) if (r?.user_id && typeof r.email === "string" && r.email.includes("@")) emailOf.set(r.user_id, r.email);
  } else {
    report.emailUnconfigured = emailRows.length;
  }
  const users = [...byUser.keys()];
  for (const u of emailOf.keys()) if (!byUser.has(u)) users.push(u);
  report.hosts = users.length;

  for (let i = 0; i < users.length; i += USER_BATCH) {
    const batch = users.slice(i, i + USER_BATCH);
    // Every read of the batch happens before anything is sent, so a failure
    // here skips this batch whole — nobody in it half-notified — and the
    // evening goes on with the next one.
    let states, due, events, shared, responses, views;
    try {
      states = new Map((await db.states(batch)).map((r) => [r.user_id, r]));
      due = batch.filter((u) => String(states.get(u)?.last_day ?? "").slice(0, 10) !== day);
      if (!due.length) { report.skippedToday += batch.length; continue; }

      // Upcoming events only: a date today or later, or no date yet.
      const upcoming = (e) => {
        const d = daysBetween(today, e.date ?? e.payload?.date);
        return d == null ? !e.date : d >= 0;
      };
      events = (await db.events(due)).filter(upcoming);
      // The events these hosts co-manage: { manager_id, id, user_id, name, date, payload }.
      shared = db.sharedEvents ? (await db.sharedEvents(due)).filter(upcoming) : [];
      const ids = [...new Set(events.map((e) => e.id).concat(shared.map((e) => e.id)))];
      responses = await inChunks(ids, (chunk) => db.responses(chunk, since.toISOString()));
      views = await inChunks(ids, (chunk) => db.views(chunk, since.toISOString()));
    } catch {
      report.batchErrors++;
      continue;
    }
    report.skippedToday += batch.length - due.length;

    for (const u of due) {
      const items = [];
      const mine = events.filter((x) => x.user_id === u);
      const theirs = shared.filter((x) => x.manager_id === u && !mine.some((m) => m.id === x.id));
      for (const e of mine.concat(theirs)) {
        const p = e.payload && typeof e.payload === "object" ? e.payload : {};
        const summary = computeDailySummary({
          event: { ...p, name: e.name || p.name, date: e.date || p.date },
          responses: responses.filter((r) => r.event_id === e.id),
          views: views.filter((v) => v.event_id === e.id),
          now, since,
        });
        if (shouldNotify(summary)) items.push({ summary, url: `/events/${encodeURIComponent(p.localId || e.id)}` });
      }
      const message = pushMessage(items);
      if (!message) { report.nothingNew++; continue; }
      const fingerprint = summaryFingerprint(message);
      if (fingerprint === states.get(u)?.last_fingerprint) { report.sameAsLast++; continue; }
      const devices = byUser.get(u) || [];
      const to = emailOf.get(u);
      if (dryRun) { report.messages.push({ user: u, message, devices: devices.length, email: !!to }); continue; }

      let delivered = 0;
      const payload = JSON.stringify(message);
      for (const sub of devices) {
        let r;
        try { r = await send(sub, payload); } catch { r = { ok: false, gone: false, status: 0 }; }
        if (r.gone) { report.expired++; await db.deleteSubscription(sub.id); continue; }
        if (r.ok) { delivered++; await db.touchSubscription(sub.id, now.toISOString()); }
        else report.failed++;
      }
      let emailed = false;
      if (to) {
        let r;
        try {
          const mail = summaryEmail(items, { subject: message.title });
          r = await sendEmail({ ...mail, to, headers: { "List-Unsubscribe": `<${ACCOUNT_URL}>` } }, `daily-summary/${u}/${day}`);
        } catch { r = { ok: false, status: 0 }; }
        if (r?.ok) { emailed = true; report.emailed++; } else report.emailFailed++;
      }
      if (delivered > 0) report.sent++;
      if (delivered > 0 || emailed) await db.markSent(u, day, fingerprint, now.toISOString());
    }
  }
  return report;
}
