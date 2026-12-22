import { describe, it, expect } from "vitest";
import { REPORT_STATUSES, reportStatusLabel, mailLine } from "./reportStatus.js";

describe("report statuses and the mail line (195.7b)", () => {
  it("three statuses, in the owner's words", () => {
    expect(REPORT_STATUSES.map(reportStatusLabel)).toEqual(["לא טופלה", "בטיפול", "טופלה"]);
  });
  it("no Resend key yet is said plainly, and the report is still here", () => {
    expect(mailLine({ support: "skipped", customer: "skipped", reason: "no_key" })).toMatch(/מפתח Resend/);
  });
  it("sent / unconfirmed / failed", () => {
    expect(mailLine({ support: "sent", customer: "sent" })).toBe("מייל: נשלח אליכם · הלקוח קיבל אישור במייל");
    expect(mailLine({ support: "sent", customer: "skipped", reason: "unconfirmed" })).toMatch(/לא מאושר/);
    expect(mailLine({ support: "failed", customer: "failed" })).toBe("מייל: המייל אליכם נכשל · האישור ללקוח נכשל");
    expect(mailLine(null)).toBeNull();
  });
});
