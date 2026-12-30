// 166 — one evening's run, with a fake database and a fake push service:
// once a day, only when something is new, never the same words twice, a gone
// device deleted, the day recorded only when a device took it.
import { describe, it, expect } from "vitest";
import { runDailySummary, USER_BATCH, EVENT_ID_CHUNK } from "../functions/_shared/dailySummaryRun.js";

const NOW = new Date("2026-12-14T18:00:00Z");   // 20:00 Israel

function fakeDb({ subs = [], states = [], events = [], responses = [], views = [], emailHosts } = {}) {
  const db = {
    subs: subs.map((s) => ({ ...s })), stateRows: states.map((s) => ({ ...s })),
    ...(emailHosts ? { emailHosts: async () => emailHosts } : {}),
    deleted: [], touched: [], marked: [], calls: { events: [], responses: [], views: [] },
    subscriptions: async () => db.subs,
    states: async (users) => db.stateRows.filter((s) => users.includes(s.user_id)),
    events: async (users) => { db.calls.events.push(users); return events.filter((e) => users.includes(e.user_id)); },
    responses: async (ids) => { db.calls.responses.push(ids); return responses.filter((r) => ids.includes(r.event_id)); },
    views: async (ids, since) => { db.calls.views.push(ids); return views.filter((v) => ids.includes(v.event_id) && v.first_viewed_at >= since); },
    deleteSubscription: async (id) => { db.deleted.push(id); db.subs = db.subs.filter((s) => s.id !== id); },
    touchSubscription: async (id) => { db.touched.push(id); },
    markSent: async (user_id, day, last_fingerprint) => {
      db.marked.push({ user_id, day });
      db.stateRows = db.stateRows.filter((s) => s.user_id !== user_id).concat({ user_id, last_day: day, last_fingerprint });
    },
  };
  return db;
}
const sub = (id, user_id) => ({ id, user_id, endpoint: `https://push.example/${id}`, p256dh: "k", auth: "a" });
const ev = (id, user_id, extra = {}) => ({ id, user_id, name: "אירוע " + id, date: "2026-12-30", payload: { localId: "loc-" + id, guests: [{ id: "g1", rsvp: "pending" }] }, ...extra });
const yes = (event_id, t = "2026-12-14T10:00:00Z", phone = "0521234567") => ({ event_id, status: "yes", phone, guest_name: "x", guests_count: 2, created_at: t });

function sender(statusByEndpoint = {}) {
  const sent = [];
  const send = async (s, payload) => {
    sent.push({ endpoint: s.endpoint, message: JSON.parse(payload) });
    const status = statusByEndpoint[s.endpoint] ?? 201;
    if (status === "throw") throw new Error("network");
    return { status, gone: status === 404 || status === 410, ok: status >= 200 && status < 300 };
  };
  return { send, sent };
}

describe("runDailySummary", () => {
  it("sends one notification per device, records the day, and the next run that day sends nothing", async () => {
    const db = fakeDb({ subs: [sub("s1", "u1"), sub("s2", "u1")], events: [ev("e1", "u1")], responses: [yes("e1")] });
    const { send, sent } = sender();
    const r = await runDailySummary({ db, send, now: NOW });
    expect(r).toMatchObject({ day: "2026-12-14", hosts: 1, sent: 1, expired: 0, failed: 0 });
    expect(sent.map((s) => s.endpoint)).toEqual(["https://push.example/s1", "https://push.example/s2"]);
    expect(sent[0].message).toEqual({ title: "אירוע e1 — סיכום היום", body: "1 אישרו · 1 עוד לא ענו", url: "/events/loc-e1", tag: "daily-summary" });
    expect(db.marked).toEqual([{ user_id: "u1", day: "2026-12-14" }]);
    expect(db.touched).toEqual(["s1", "s2"]);

    const again = await runDailySummary({ db, send, now: new Date("2026-12-14T19:00:00Z") });
    expect(again.skippedToday).toBe(1);
    expect(sent.length).toBe(2);
  });

  it("nothing new: no notification, no record", async () => {
    const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1")], responses: [yes("e1", "2026-12-10T10:00:00Z")] });
    const { send, sent } = sender();
    const r = await runDailySummary({ db, send, now: NOW });
    expect(r.nothingNew).toBe(1);
    expect(sent).toEqual([]);
    expect(db.marked).toEqual([]);
  });

  it("the same words as last time are not sent again", async () => {
    const first = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1")], responses: [yes("e1")] });
    const { send } = sender();
    await runDailySummary({ db: first, send, now: NOW });
    const fp = first.stateRows[0].last_fingerprint;
    // Tomorrow, with an answer that reads the same.
    const db = fakeDb({ subs: [sub("s1", "u1")], states: [{ user_id: "u1", last_day: "2026-12-14", last_fingerprint: fp }],
      events: [ev("e1", "u1")], responses: [yes("e1", "2026-12-15T10:00:00Z", "0549999999")] });
    const s2 = sender();
    const r = await runDailySummary({ db, send: s2.send, now: new Date("2026-12-15T18:00:00Z") });
    expect(r.sameAsLast).toBe(1);
    expect(s2.sent).toEqual([]);
  });

  it("a device the push service calls gone is deleted; the others still get it", async () => {
    const db = fakeDb({ subs: [sub("s1", "u1"), sub("s2", "u1"), sub("s3", "u1")], events: [ev("e1", "u1")], responses: [yes("e1")] });
    const { send } = sender({ "https://push.example/s1": 410, "https://push.example/s2": 404 });
    const r = await runDailySummary({ db, send, now: NOW });
    expect(r).toMatchObject({ sent: 1, expired: 2 });
    expect(db.deleted).toEqual(["s1", "s2"]);
    expect(db.marked.length).toBe(1);
  });

  it("every device failing for another reason: nothing recorded, tried again next run", async () => {
    const db = fakeDb({ subs: [sub("s1", "u1"), sub("s2", "u1")], events: [ev("e1", "u1")], responses: [yes("e1")] });
    const { send } = sender({ "https://push.example/s1": 500, "https://push.example/s2": "throw" });
    const r = await runDailySummary({ db, send, now: NOW });
    expect(r).toMatchObject({ sent: 0, failed: 2, expired: 0 });
    expect(db.deleted).toEqual([]);
    expect(db.marked).toEqual([]);
  });

  it("past events are left out; an event with no date counts; other hosts' events never mix in", async () => {
    const db = fakeDb({
      subs: [sub("s1", "u1"), sub("s2", "u2")],
      events: [ev("past", "u1", { date: "2026-12-13" }), ev("nodate", "u1", { date: null }), ev("e2", "u2")],
      responses: [yes("past"), yes("nodate"), yes("e2", "2026-12-14T11:00:00Z", "0501112222"), yes("e2", "2026-12-14T12:00:00Z", "0501113333")],
    });
    const { send, sent } = sender();
    await runDailySummary({ db, send, now: NOW });
    const u1 = sent.find((s) => s.endpoint.endsWith("s1")).message;
    const u2 = sent.find((s) => s.endpoint.endsWith("s2")).message;
    expect(u1.title).toBe("אירוע nodate — סיכום היום");
    expect(u2.body).toMatch(/^2 אישרו/);
  });

  it("two events of one host: one notification", async () => {
    const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1"), ev("e2", "u1")], responses: [yes("e1"), yes("e2")] });
    const { send, sent } = sender();
    await runDailySummary({ db, send, now: NOW });
    expect(sent.length).toBe(1);
    expect(sent[0].message.title).toBe("סיכום היום");
    expect(sent[0].message.url).toBe("/app");
  });

  it("a dry run reports the messages and writes and sends nothing", async () => {
    const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1")], responses: [yes("e1")] });
    const { send, sent } = sender();
    const r = await runDailySummary({ db, send, now: NOW, dryRun: true });
    expect(r.messages.length).toBe(1);
    expect(sent).toEqual([]);
    expect(db.marked).toEqual([]);
    expect(db.touched).toEqual([]);
  });

  it("hosts are read in batches", async () => {
    const n = USER_BATCH + 3;
    const db = fakeDb({ subs: Array.from({ length: n }, (_, i) => sub("s" + i, "u" + i)) });
    const { send } = sender();
    const r = await runDailySummary({ db, send, now: NOW });
    expect(r.hosts).toBe(n);
    expect(db.calls.events.map((b) => b.length)).toEqual([USER_BATCH, 3]);
  });

  it("a personal link opened today is news", async () => {
    const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1")],
      views: [{ event_id: "e1", guest_id: "g1", first_viewed_at: "2026-12-14T09:00:00.000Z" }] });
    const { send, sent } = sender();
    await runDailySummary({ db, send, now: NOW });
    expect(sent[0].message.body).toBe("1 פתחו את ההזמנה · 1 עוד לא ענו");
  });
  it("answers and views are read in chunks of event ids, never one list of every host's events (166 review)", async () => {
    // Five hosts with 50 events each: 250 ids, one batch of hosts.
    const events = [];
    for (let u = 0; u < 5; u++) for (let k = 0; k < 50; k++) events.push(ev(`e${u}-${k}`, "u" + u));
    const db = fakeDb({ subs: Array.from({ length: 5 }, (_, u) => sub("s" + u, "u" + u)), events,
      responses: [yes("e4-49")] });
    const { send, sent } = sender();
    const r = await runDailySummary({ db, send, now: NOW });
    expect(db.calls.events.length).toBe(1);
    expect(db.calls.responses.map((c) => c.length)).toEqual([EVENT_ID_CHUNK, EVENT_ID_CHUNK, 50]);
    expect(db.calls.views.map((c) => c.length)).toEqual([EVENT_ID_CHUNK, EVENT_ID_CHUNK, 50]);
    expect(Math.max(...db.calls.responses.map((c) => c.length))).toBeLessThanOrEqual(100);
    // The answer in the last chunk still reaches its host.
    expect(r.sent).toBe(1);
    expect(sent[0].endpoint).toBe("https://push.example/s4");
  });

  it("a batch whose reads fail is skipped and counted; the next batch still gets its summaries", async () => {
    const n = USER_BATCH + 1;
    const db = fakeDb({ subs: Array.from({ length: n }, (_, i) => sub("s" + i, "u" + i)),
      events: [ev("e0", "u0"), ev("eLast", "u" + USER_BATCH)], responses: [yes("e0"), yes("eLast")] });
    let first = true;
    const realResponses = db.responses;
    db.responses = async (ids) => { if (first) { first = false; throw new Error("URI too long"); } return realResponses(ids); };
    const { send, sent } = sender();
    const r = await runDailySummary({ db, send, now: NOW });
    expect(r.batchErrors).toBe(1);
    expect(r.sent).toBe(1);
    expect(sent.map((s) => s.endpoint)).toEqual([`https://push.example/s${USER_BATCH}`]);
    expect(db.marked.map((m) => m.user_id)).toEqual(["u" + USER_BATCH]);
  });

  it("no upcoming events: no answers or views query at all", async () => {
    const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("past", "u1", { date: "2026-01-01" })] });
    const { send } = sender();
    await runDailySummary({ db, send, now: NOW });
    expect(db.calls.responses).toEqual([]);
    expect(db.calls.views).toEqual([]);
  });

  // ── email, the second channel (166, owner 14.12) ─────────────────────────
  describe("email", () => {
    function mailer(statusByTo = {}) {
      const mails = [];
      const sendEmail = async (mail, key) => {
        mails.push({ ...mail, key });
        const st = statusByTo[mail.to] ?? 200;
        if (st === "throw") throw new Error("network");
        return { ok: st >= 200 && st < 300, status: st };
      };
      return { sendEmail, mails };
    }

    it("a host with email and NO device gets the email, and the day is recorded", async () => {
      const db = fakeDb({ events: [ev("e1", "u1")], responses: [yes("e1")], emailHosts: [{ user_id: "u1", email: "u1@example.com" }] });
      const { send, sent } = sender();
      const { sendEmail, mails } = mailer();
      const r = await runDailySummary({ db, send, sendEmail, now: NOW });
      expect(r).toMatchObject({ hosts: 1, sent: 0, emailed: 1, emailFailed: 0, emailUnconfigured: 0 });
      expect(sent).toEqual([]);
      expect(mails.length).toBe(1);
      expect(mails[0].to).toBe("u1@example.com");
      expect(mails[0].subject).toBe("אירוע e1 — סיכום היום");
      expect(mails[0].html).toContain('dir="rtl"');
      expect(mails[0].html).toContain("https://plan.unica-events.co.il/events/loc-e1");
      expect(mails[0].text).toContain("1 אישרו הגעה");
      expect(mails[0].key).toBe("daily-summary/u1/2026-12-14");
      expect(mails[0].headers["List-Unsubscribe"]).toBe("<https://plan.unica-events.co.il/account>");
      expect(db.marked).toEqual([{ user_id: "u1", day: "2026-12-14" }]);
      // …and not again that evening.
      const again = await runDailySummary({ db, send, sendEmail, now: new Date("2026-12-14T19:00:00Z") });
      expect(again.skippedToday).toBe(1);
      expect(mails.length).toBe(1);
    });

    it("a host with both gets both, from the same computation, recorded once", async () => {
      const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1")], responses: [yes("e1")], emailHosts: [{ user_id: "u1", email: "u1@example.com" }] });
      const { send, sent } = sender();
      const { sendEmail, mails } = mailer();
      const r = await runDailySummary({ db, send, sendEmail, now: NOW });
      expect(r).toMatchObject({ hosts: 1, sent: 1, emailed: 1 });
      expect(sent.length).toBe(1);
      expect(mails.length).toBe(1);
      expect(mails[0].subject).toBe(sent[0].message.title);
      expect(db.marked.length).toBe(1);
    });

    it("a host with neither channel is not a host of the run; a host with a device only gets no email", async () => {
      const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1"), ev("e2", "u2")], responses: [yes("e1"), yes("e2")], emailHosts: [] });
      const { send, sent } = sender();
      const { sendEmail, mails } = mailer();
      const r = await runDailySummary({ db, send, sendEmail, now: NOW });
      expect(r).toMatchObject({ hosts: 1, sent: 1, emailed: 0 });
      expect(sent.length).toBe(1);
      expect(mails).toEqual([]);
    });

    it("no key: email skipped silently and counted; push still goes; an email-only host is not recorded", async () => {
      const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1"), ev("e2", "u2")], responses: [yes("e1"), yes("e2")],
        emailHosts: [{ user_id: "u1", email: "u1@example.com" }, { user_id: "u2", email: "u2@example.com" }] });
      const { send, sent } = sender();
      const r = await runDailySummary({ db, send, sendEmail: null, now: NOW });
      expect(r).toMatchObject({ hosts: 1, sent: 1, emailed: 0, emailFailed: 0, emailUnconfigured: 2 });
      expect(sent.length).toBe(1);
      expect(db.marked.map((m) => m.user_id)).toEqual(["u1"]);
    });

    it("an email that fails is counted, not thrown; with no other channel the day is not recorded", async () => {
      const db = fakeDb({ events: [ev("e1", "u1"), ev("e2", "u2"), ev("e3", "u3")], responses: [yes("e1"), yes("e2"), yes("e3")],
        emailHosts: [{ user_id: "u1", email: "u1@example.com" }, { user_id: "u2", email: "u2@example.com" }, { user_id: "u3", email: "u3@example.com" }] });
      const { send } = sender();
      const { sendEmail, mails } = mailer({ "u1@example.com": 500, "u2@example.com": "throw" });
      const r = await runDailySummary({ db, send, sendEmail, now: NOW });
      expect(r).toMatchObject({ emailed: 1, emailFailed: 2 });
      expect(mails.map((m) => m.to)).toEqual(["u1@example.com", "u2@example.com", "u3@example.com"]);
      expect(db.marked.map((m) => m.user_id)).toEqual(["u3"]);
    });

    it("the email failing does not undo the push: the day is recorded by the device that took it", async () => {
      const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1")], responses: [yes("e1")], emailHosts: [{ user_id: "u1", email: "u1@example.com" }] });
      const { send } = sender();
      const { sendEmail } = mailer({ "u1@example.com": 503 });
      const r = await runDailySummary({ db, send, sendEmail, now: NOW });
      expect(r).toMatchObject({ sent: 1, emailed: 0, emailFailed: 1 });
      expect(db.marked.length).toBe(1);
    });

    it("the same words as last time: no email either", async () => {
      const first = fakeDb({ events: [ev("e1", "u1")], responses: [yes("e1")], emailHosts: [{ user_id: "u1", email: "u1@example.com" }] });
      const m1 = mailer();
      await runDailySummary({ db: first, send: sender().send, sendEmail: m1.sendEmail, now: NOW });
      const fp = first.stateRows[0].last_fingerprint;
      const db = fakeDb({ states: [{ user_id: "u1", last_day: "2026-12-14", last_fingerprint: fp }], events: [ev("e1", "u1")],
        responses: [yes("e1", "2026-12-15T10:00:00Z", "0549999999")], emailHosts: [{ user_id: "u1", email: "u1@example.com" }] });
      const m2 = mailer();
      const r = await runDailySummary({ db, send: sender().send, sendEmail: m2.sendEmail, now: new Date("2026-12-15T18:00:00Z") });
      expect(r.sameAsLast).toBe(1);
      expect(m2.mails).toEqual([]);
    });

    it("the list of email hosts failing to load costs email only — push still goes", async () => {
      const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1")], responses: [yes("e1")] });
      db.emailHosts = async () => { throw new Error("rpc down"); };
      const { send, sent } = sender();
      const { sendEmail, mails } = mailer();
      const r = await runDailySummary({ db, send, sendEmail, now: NOW });
      expect(r).toMatchObject({ sent: 1, emailed: 0, emailReadFailed: true });
      expect(sent.length).toBe(1);
      expect(mails).toEqual([]);
    });

    it("a dry run says which channels each host would get, and sends no email", async () => {
      const db = fakeDb({ subs: [sub("s1", "u1")], events: [ev("e1", "u1"), ev("e2", "u2")], responses: [yes("e1"), yes("e2")],
        emailHosts: [{ user_id: "u2", email: "u2@example.com" }] });
      const { sendEmail, mails } = mailer();
      const r = await runDailySummary({ db, send: sender().send, sendEmail, now: NOW, dryRun: true });
      expect(r.messages.map((m) => [m.user, m.devices, m.email])).toEqual([["u1", 1, false], ["u2", 0, true]]);
      expect(mails).toEqual([]);
    });
  });
});


// 195 follow-up (owner's decision 21, 30.12): the second manager gets the
// summary of the events shared with them — only on their own channels.
describe("runDailySummary — the event's second manager", () => {
  const withShared = (db, links, events) => {
    db.sharedEvents = async (users) => links.filter((l) => users.includes(l.manager))
      .map((l) => ({ ...events.find((e) => e.id === l.event), manager_id: l.manager }));
    return db;
  };
  it("a co-manager with a device gets the shared event's summary, and the owner still gets theirs", async () => {
    const e1 = ev("e1", "owner");
    const db = withShared(fakeDb({ subs: [sub("so", "owner"), sub("sp", "partner")], events: [e1], responses: [yes("e1")] }),
      [{ event: "e1", manager: "partner" }], [e1]);
    const { send, sent } = sender();
    const r = await runDailySummary({ db, send, now: NOW });
    expect(r.sent).toBe(2);
    expect(sent.map((s) => s.endpoint).sort()).toEqual(["https://push.example/so", "https://push.example/sp"]);
    expect(sent.find((s) => s.endpoint.endsWith("/sp")).message.url).toBe("/events/loc-e1");
    expect(db.marked.map((m) => m.user_id).sort()).toEqual(["owner", "partner"]);
  });
  it("a co-manager who turned nothing on gets nothing", async () => {
    const e1 = ev("e1", "owner");
    const db = withShared(fakeDb({ subs: [sub("so", "owner")], events: [e1], responses: [yes("e1")] }),
      [{ event: "e1", manager: "partner" }], [e1]);
    const { send, sent } = sender();
    const r = await runDailySummary({ db, send, now: NOW });
    expect(r.hosts).toBe(1);
    expect(sent.map((s) => s.endpoint)).toEqual(["https://push.example/so"]);
  });
  it("a co-manager who chose email only gets the email", async () => {
    const e1 = ev("e1", "owner");
    const db = withShared(fakeDb({ events: [e1], responses: [yes("e1")], emailHosts: [{ user_id: "partner", email: "p@x.test" }] }),
      [{ event: "e1", manager: "partner" }], [e1]);
    const mails = [];
    const r = await runDailySummary({ db, send: sender().send, sendEmail: async (m) => { mails.push(m.to); return { ok: true, status: 200 }; }, now: NOW });
    expect(mails).toEqual(["p@x.test"]);
    expect(r.emailed).toBe(1);
  });
  it("a past shared event is left out, as an own one is", async () => {
    const old = ev("e9", "owner", { date: "2026-12-01" });
    const db = withShared(fakeDb({ subs: [sub("sp", "partner")], events: [old], responses: [yes("e9")] }),
      [{ event: "e9", manager: "partner" }], [old]);
    const { send, sent } = sender();
    const r = await runDailySummary({ db, send, now: NOW });
    expect(sent).toHaveLength(0);
    expect(r.nothingNew).toBe(1);
  });
});
