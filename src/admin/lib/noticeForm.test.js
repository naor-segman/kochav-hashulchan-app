import { describe, it, expect } from "vitest";
import {
  israelLocalToIso, isoToIsraelLocal, israelWhen, draftFromNotice, draftError, payloadFromDraft,
  payloadFromNotice, previewNotice, samePayload, noticeStatus, draftExpired, noticeSummary, NOTICE_KEYS,
  NOTICE_SITE_PREFIX, NOTICE_SUPPORT_MAILTO,
} from "./noticeForm.js";

/* The admin's notice form (176, spec night2 §2.2). The window is typed in
   Israel time whatever the browser's zone is — every case here holds under
   TZ=UTC, TZ=Asia/Jerusalem and TZ=America/New_York (bug class 2). */

const D = (over = {}) => ({ active: true, kind: "info", message: "שלום", linkMode: "none", linkPath: "", linkLabel: "", startsLocal: "", endsLocal: "", ...over });

describe("Israel time, both ways", () => {
  it("winter (+2) and summer (+3)", () => {
    expect(israelLocalToIso("2026-12-14T09:00")).toBe("2026-12-14T07:00:00.000Z");
    expect(israelLocalToIso("2026-07-01T09:00")).toBe("2026-07-01T06:00:00.000Z");
    expect(isoToIsraelLocal("2026-12-14T07:00:00.000Z")).toBe("2026-12-14T09:00");
    expect(isoToIsraelLocal("2026-07-01T06:00:00Z")).toBe("2026-07-01T09:00");
  });
  it("midnight stays on its own day (the day-shift bug)", () => {
    expect(israelLocalToIso("2026-12-14T00:00")).toBe("2026-12-13T22:00:00.000Z");
    expect(isoToIsraelLocal("2026-12-13T22:00:00Z")).toBe("2026-12-14T00:00");
  });
  it("across both 2026 clock changes (27.3 and 25.10)", () => {
    expect(israelLocalToIso("2026-03-26T12:00")).toBe("2026-03-26T10:00:00.000Z");
    expect(israelLocalToIso("2026-03-28T12:00")).toBe("2026-03-28T09:00:00.000Z");
    expect(israelLocalToIso("2026-10-24T12:00")).toBe("2026-10-24T09:00:00.000Z");
    expect(israelLocalToIso("2026-10-26T12:00")).toBe("2026-10-26T10:00:00.000Z");
  });
  it("in the last hours before the spring change (the guess lands past it; a second pass corrects)", () => {
    expect(israelLocalToIso("2026-03-27T01:30")).toBe("2026-03-26T23:30:00.000Z");
    expect(israelLocalToIso("2026-03-27T03:30")).toBe("2026-03-27T00:30:00.000Z");
  });
  it("round-trips every hour of a year", () => {
    for (let h = 0; h < 365 * 24; h += 7) {
      const iso = new Date(Date.UTC(2026, 0, 1) + h * 36e5).toISOString();
      const local = isoToIsraelLocal(iso);
      expect(isoToIsraelLocal(israelLocalToIso(local))).toBe(local);
    }
  });
  it("nonsense is null / empty", () => {
    for (const bad of ["", null, "2026-12-14", "2026-02-31T10:00", "2026-13-01T10:00", "14.12.2026 09:00", "2026-12-14T24:00"]) {
      expect(israelLocalToIso(bad), String(bad)).toBeNull();
    }
    expect(isoToIsraelLocal(null)).toBe("");
    expect(isoToIsraelLocal("garbage")).toBe("");
    expect(israelWhen("2026-12-14T07:05:00Z")).toEqual({ date: "14.12.2026", time: "09:05" });
  });
});

describe("the draft", () => {
  it("from the server row and back is the same payload", () => {
    const row = { id: 1, active: true, kind: "warning", message: "תחזוקה", link_url: NOTICE_SITE_PREFIX + "help", link_label: "פרטים",
      starts_at: "2026-12-14T07:00:00.000Z", ends_at: "2026-12-14T09:00:00.000Z", version: 4, updated_by: "x" };
    const d = draftFromNotice(row);
    expect(d).toMatchObject({ linkMode: "page", linkPath: "help", startsLocal: "2026-12-14T09:00", endsLocal: "2026-12-14T11:00" });
    expect(payloadFromDraft(d)).toEqual(payloadFromNotice(row));
    expect(Object.keys(payloadFromDraft(d))).toEqual(NOTICE_KEYS);
    expect(Object.keys(payloadFromNotice(row))).toEqual(NOTICE_KEYS);
  });
  it("the support mailto and no link", () => {
    expect(draftFromNotice({ link_url: NOTICE_SUPPORT_MAILTO }).linkMode).toBe("mail");
    expect(payloadFromDraft(D({ linkMode: "mail", linkLabel: " כתבו " }))).toMatchObject({ link_url: NOTICE_SUPPORT_MAILTO, link_label: "כתבו" });
    expect(payloadFromDraft(D({ linkMode: "none", linkLabel: "x" }))).toMatchObject({ link_url: null, link_label: null });
    expect(draftFromNotice(null)).toMatchObject({ active: false, kind: "info", message: "", linkMode: "none" });
  });
  it("a foreign link in the row reads as none (never echoed back)", () => {
    expect(draftFromNotice({ link_url: "https://evil.example/" }).linkMode).toBe("none");
  });
  it("checks: length, empty active, the path, the label, the window", () => {
    expect(draftError(D())).toBeNull();
    expect(draftError(D({ message: "א".repeat(240) }))).toBeNull();
    expect(draftError(D({ message: "א".repeat(241) }))).toMatch(/240/);
    expect(draftError(D({ message: "  " }))).toMatch(/צריכה טקסט/);
    expect(draftError(D({ active: false, message: "" }))).toBeNull();
    expect(draftError(D({ linkMode: "page", linkPath: "" }))).toMatch(/חסרה/);
    for (const bad of ["a b", "javascript:alert(1)", "a\\b", "x\"y", "https://evil.example"]) {
      expect(draftError(D({ linkMode: "page", linkPath: bad })), bad).toMatch(/לא תקינה/);
    }
    expect(draftError(D({ linkMode: "page", linkPath: "pricing?x=1#a" }))).toBeNull();
    expect(draftError(D({ linkMode: "mail", linkLabel: "ב".repeat(41) }))).toMatch(/40/);
    expect(draftError(D({ startsLocal: "2026-12-14T10:00", endsLocal: "2026-12-14T10:00" }))).toMatch(/אחרי/);
    expect(draftError(D({ startsLocal: "2026-12-14T10:00", endsLocal: "2026-12-14T10:01" }))).toBeNull();
    expect(draftError(D({ endsLocal: "2026-02-31T10:00" }))).toMatch(/הסיום/);
  });
  it("the preview is what customers get, with no window", () => {
    expect(previewNotice(D({ linkMode: "page", linkPath: "/pricing", linkLabel: "מחירים", endsLocal: "2020-01-01T00:00" })))
      .toEqual({ version: 0, kind: "info", message: "שלום", link_url: NOTICE_SITE_PREFIX + "pricing", link_label: "מחירים", ends_at: null });
  });
});

describe("status", () => {
  const now = Date.parse("2026-12-14T08:00:00Z");
  it("shown / off / scheduled / expired", () => {
    expect(noticeStatus({ active: true, message: "x" }, now).key).toBe("shown");
    expect(noticeStatus({ active: false, message: "x" }, now).key).toBe("off");
    expect(noticeStatus({ active: true, message: " " }, now).key).toBe("off");
    expect(noticeStatus({ active: true, message: "x", starts_at: "2026-12-14T09:00:00Z" }, now)).toEqual({ key: "scheduled", at: "2026-12-14T09:00:00Z" });
    expect(noticeStatus({ active: true, message: "x", ends_at: "2026-12-14T08:00:00Z" }, now).key).toBe("expired");
    expect(noticeStatus(null, now).key).toBe("off");
  });
  it("an expired draft window", () => {
    expect(draftExpired(D({ endsLocal: "2026-12-14T09:59" }), now)).toBe(true);    // 07:59Z
    expect(draftExpired(D({ endsLocal: "2026-12-14T10:01" }), now)).toBe(false);
    expect(draftExpired(D(), now)).toBe(false);
  });
  it("the confirm's summary", () => {
    expect(noticeSummary({ active: true, kind: "maintenance", message: "x", starts_at: "2026-12-14T07:00:00Z", ends_at: null }))
      .toEqual({ shown: "מוצגת", kind: "עבודות תחזוקה", text: "x", win: " · מ־14.12.2026 09:00" });
    expect(noticeSummary({ active: false, kind: "info", message: "" }).shown).toBe("לא מוצגת");
  });
});

describe("samePayload (review 14.12)", () => {
  const base = { active: true, kind: "info", message: "x", link_url: null, link_label: null, starts_at: null, ends_at: null };
  it("the server's +00:00 and the draft's .000Z are the same instant", () => {
    expect(samePayload({ ...base, ends_at: "2030-01-02T07:00:00+00:00" }, { ...base, ends_at: "2030-01-02T07:00:00.000Z" })).toBe(true);
  });
  it("a different instant, a cleared window or a changed field is a change", () => {
    expect(samePayload({ ...base, ends_at: "2030-01-02T07:00:00+00:00" }, { ...base, ends_at: "2030-01-02T07:01:00.000Z" })).toBe(false);
    expect(samePayload({ ...base, ends_at: "2030-01-02T07:00:00+00:00" }, base)).toBe(false);
    expect(samePayload(base, { ...base, message: "y" })).toBe(false);
    expect(samePayload(base, { ...base })).toBe(true);
  });
});
