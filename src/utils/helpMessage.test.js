import { describe, it, expect } from "vitest";
import { helpMessage } from "./helpMessage.js";

/* 181: the help form writes the WhatsApp message the visitor sends. */
describe("helpMessage (181)", () => {
  it("names the event, the size and the date, from the string — no day shift", () => {
    const t = helpMessage({ name: " דנה ", type: "חתונה", records: "300", date: "2027-06-01" });
    expect(t).toBe("היי, אשמח לעזרה בבחירת חבילה.\nשם: דנה\nהאירוע: חתונה\nבערך 300 רשומות\nתאריך: 1.6.2027");
  });
  it("leaves out what was not filled", () => {
    expect(helpMessage({ name: "דנה", type: "", records: "", date: "" })).toBe("היי, אשמח לעזרה בבחירת חבילה.\nשם: דנה");
  });
});
