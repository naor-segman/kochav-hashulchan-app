/**
 * One evening's run of the host summaries (WORKPLAN 166) — everything the
 * function send-daily-summary does except talk to the network, so it can be
 * driven by vitest with fakes (supabase/tests/dailySummaryRun.test.js).
 *
 * For every host with at least one device subscribed:
 *   • skip when a summary already went out on Israel's date today;
 *   • compute each upcoming event's summary (dailySummary.js — the same code
 *     as the card in the app);
 *   • skip when nothing is worth a notification, or when the words are the
 *     words sent last time;
 *   • send ONE notification to each of the host's devices; a device the push
 *     service calls gone (404/410) is deleted;
 *   • record the day only when at least one device took it — a host whose
 *     every device failed for another reason is tried again at the next run.
 *
 * Plain JavaScript, no imports beyond its neighbour.
 */
import { computeDailySummary, daysBetween, jerusalemDay, pushMessage, shouldNotify, summaryFingerprint, summaryWindow } from "./dailySummary.js";

/** Hosts per round of queries — bounds one query's size. */
export const USER_BATCH = 50;

/**
 * @param {object} a
 * @param {object} a.db     data access (see the function for the methods)
 * @param {(sub: object, payload: string) => Promise<{ok: boolean, gone: boolean, status: number}>} a.send
 * @param {Date}   [a.now]
 * @param {boolean} [a.dryRun]  compute and report, write and send nothing
 */
export async function runDailySummary({ db, send, now = new Date(), dryRun = false }) {
  const { since, day } = summaryWindow(now);
  const today = jerusalemDay(now);
  const report = { day, hosts: 0, sent: 0, skippedToday: 0, nothingNew: 0, sameAsLast: 0, expired: 0, failed: 0, messages: dryRun ? [] : undefined };

  const subs = await db.subscriptions();
  const byUser = new Map();
  for (const s of subs) {
    if (!byUser.has(s.user_id)) byUser.set(s.user_id, []);
    byUser.get(s.user_id).push(s);
  }
  const users = [...byUser.keys()];
  report.hosts = users.length;

  for (let i = 0; i < users.length; i += USER_BATCH) {
    const batch = users.slice(i, i + USER_BATCH);
    const states = new Map((await db.states(batch)).map((r) => [r.user_id, r]));
    const due = batch.filter((u) => String(states.get(u)?.last_day ?? "").slice(0, 10) !== day);
    report.skippedToday += batch.length - due.length;
    if (!due.length) continue;

    // Upcoming events only: a date today or later, or no date yet.
    const events = (await db.events(due)).filter((e) => {
      const d = daysBetween(today, e.date ?? e.payload?.date);
      return d == null ? !e.date : d >= 0;
    });
    const ids = events.map((e) => e.id);
    const responses = ids.length ? await db.responses(ids, since.toISOString()) : [];
    const views = ids.length ? await db.views(ids, since.toISOString()) : [];

    for (const u of due) {
      const items = [];
      for (const e of events.filter((x) => x.user_id === u)) {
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
      if (dryRun) { report.messages.push({ user: u, message }); continue; }

      let delivered = 0;
      const payload = JSON.stringify(message);
      for (const sub of byUser.get(u)) {
        let r;
        try { r = await send(sub, payload); } catch { r = { ok: false, gone: false, status: 0 }; }
        if (r.gone) { report.expired++; await db.deleteSubscription(sub.id); continue; }
        if (r.ok) { delivered++; await db.touchSubscription(sub.id, now.toISOString()); }
        else report.failed++;
      }
      if (delivered > 0) {
        report.sent++;
        await db.markSent(u, day, fingerprint, now.toISOString());
      }
    }
  }
  return report;
}
