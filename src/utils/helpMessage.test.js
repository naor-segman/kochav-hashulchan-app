import { describe, it, expect } from "vitest";
import { helpMessage } from "./helpMessage.js";

/* 181: the WhatsApp message the chat's links write. The two fields (event,
   size) went with the form, 31.12 — the bot asks about them. */
describe("helpMessage (181)", () => {
  it("the greeting alone", () => {
    expect(helpMessage()).toBe("היי, אשמח לעזרה בבחירת חבילה.");
    expect(helpMessage({ question: "  " })).toBe("היי, אשמח לעזרה בבחירת חבילה.");
  });
  it("a question the chat could not answer travels with it", () => {
    expect(helpMessage({ question: " יש הנחה? " })).toBe("היי, אשמח לעזרה בבחירת חבילה.\nהשאלה שלי: יש הנחה?");
  });
});
