import { describe, it, expect } from "vitest";
import { LEAD_STATUSES, leadStatusLabel, leadSourceLabel, leadStageLabel, leadMailLine } from "./leadStatus.js";

describe("leads in words (195, 17)", () => {
  it("the owner's statuses, in his words and order — and \"ביקש/ה לא לפנות\" (30.12, Privacy §10)", () => {
    expect(LEAD_STATUSES.map(leadStatusLabel)).toEqual(["חדש", "בטיפול", "נסגר", "לא רלוונטי", "ביקש/ה לא לפנות"]);
  });
  it("every source and stage the SQL sends has words", () => {
    for (const s of ["form", "bot", "signup"]) expect(leadSourceLabel(s)).not.toBe("לא ידוע");
    for (const s of ["no_event", "no_guests", "no_purchase", "done"]) expect(leadStageLabel(s)).toBeTruthy();
    expect(leadStageLabel(null)).toBeNull();
  });
  it("the mail line: no key says so; sent / failed; nothing for a signup row", () => {
    expect(leadMailLine({ plan: "skipped", reason: "no_key" })).toMatch(/Resend/);
    expect(leadMailLine({ plan: "sent" })).toBe("נשלח אליכם במייל");
    expect(leadMailLine({ plan: "failed" })).toMatch(/נכשל/);
    expect(leadMailLine(null)).toBeNull();
  });
});
