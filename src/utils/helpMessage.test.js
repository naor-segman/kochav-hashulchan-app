import { describe, it, expect } from "vitest";
import { helpMessage } from "./helpMessage.js";

/* 181: the help form writes the WhatsApp message the visitor sends — the
   kind of event and its size, nothing else (owner, 8.12). */
describe("helpMessage (181)", () => {
  it("the event and its size", () => {
    expect(helpMessage({ type: "בר מצווה", records: " 250 " }))
      .toBe("היי, אשמח לעזרה בבחירת חבילה.\nהאירוע: בר מצווה\nבערך 250 רשומות");
  });
  it("nothing filled in still sends the greeting", () => {
    expect(helpMessage({ type: "", records: "" })).toBe("היי, אשמח לעזרה בבחירת חבילה.");
  });
  it("181 part 2: a question the chat could not answer travels with it", () => {
    expect(helpMessage({ type: "חתונה", records: "", question: " יש הנחה? " }))
      .toBe("היי, אשמח לעזרה בבחירת חבילה.\nהאירוע: חתונה\nהשאלה שלי: יש הנחה?");
  });
});
