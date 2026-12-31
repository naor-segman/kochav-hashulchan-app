// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { readAssistantOpen, writeAssistantOpen, readAssistantHistory, writeAssistantHistory, clearAssistantHistory, recentTurns, HISTORY_PREFIX, HISTORY_MAX } from "./assistantHistory.js";
import { validateSupportRequest } from "../../supabase/functions/_shared/supportBot.js";
import { pruneAccountFromDevice, clearAllEventSideKeys } from "./accountLeftovers.js";
import { userStorageKey } from "./storage.js";

/* Owner, 31.12: the character opens "את השיחה וגם את ההיסטוריה של השיחה". */
const NOW = 1_800_000_000_000, DAY = 86_400_000;
const u = (text, at = NOW, x = {}) => ({ role: "user", text, at, ...x });
const a = (text, at = NOW, x = {}) => ({ role: "assistant", text, at, ...x });
beforeEach(() => localStorage.clear());

describe("the conversation with the bot, on this device", () => {
  it("comes back as it was, per account", () => {
    writeAssistantHistory("u1", [u("איך?"), a("ככה", NOW, { offer: true })]);
    expect(readAssistantHistory("u1", NOW)).toEqual([u("איך?"), a("ככה", NOW, { offer: true })]);
    expect(readAssistantHistory("u2", NOW)).toEqual([]);
    expect(readAssistantHistory(null, NOW)).toEqual([]);
  });
  it("turns older than 30 days leave the device, not only the screen (Privacy §8)", () => {
    writeAssistantHistory("u1", [u("ישן", NOW - 31 * DAY), u("חדש", NOW - DAY)]);
    expect(readAssistantHistory("u1", NOW).map(m => m.text)).toEqual(["חדש"]);
    expect(localStorage.getItem(HISTORY_PREFIX + "u1")).not.toContain("ישן");
  });
  it("keeps the newest turns, and survives a broken value", () => {
    writeAssistantHistory("u1", Array.from({ length: HISTORY_MAX + 10 }, (_, i) => u("ש" + i)));
    const got = readAssistantHistory("u1", NOW);
    expect(got.length).toBe(HISTORY_MAX);
    expect(got.at(-1).text).toBe("ש" + (HISTORY_MAX + 9));
    localStorage.setItem(HISTORY_PREFIX + "u1", "{oops");
    expect(readAssistantHistory("u1", NOW)).toEqual([]);
    localStorage.setItem(HISTORY_PREFIX + "u1", JSON.stringify([null, { role: "x", text: "y", at: NOW }, u("טוב")]));
    expect(readAssistantHistory("u1", NOW)).toEqual([u("טוב")]);
  });
  it("leaves with the account at sign-out, and with the local wipe", () => {
    for (const wipe of [() => pruneAccountFromDevice(userStorageKey("u1")), clearAllEventSideKeys, clearAssistantHistory]) {
      writeAssistantHistory("u1", [u("שאלה")]);
      writeAssistantOpen("u1", "open");
      expect(readAssistantOpen("u1")).toBe("open");
      wipe();
      expect(localStorage.getItem(HISTORY_PREFIX + "u1")).toBeNull();
      expect(readAssistantOpen("u1")).toBeNull();   // the open window leaves with it
    }
  });
});

describe("what goes to the server from a long history", () => {
  const long = Array.from({ length: 25 }, (_, i) => [u("ש" + i), a("ת" + i)]).flat();
  it("the last six questions, a shape the server accepts", () => {
    const t = recentTurns([...long, u("עכשיו")]);
    expect(t.filter(m => m.role === "user").length).toBe(6);
    expect(t.at(-1)).toEqual({ role: "user", text: "עכשיו" });
    expect(validateSupportRequest({ messages: t }).ok).toBe(true);
  });
  it("turns that got no answer never go, and it still alternates", () => {
    const t = recentTurns([u("א"), a("ב"), u("נכשל", NOW, { local: true }), a("כרגע לא", NOW, { local: true }), u("ג")]);
    expect(t.map(m => m.text)).toEqual(["א", "ב", "ג"]);
    expect(validateSupportRequest({ messages: t }).ok).toBe(true);
  });
  it("a question left alone by a reload, or an answer whose question aged out, does not break the next one", () => {
    for (const [chat, want] of [
      [[u("א"), a("ב"), u("באמצע תשובה"), u("ג")], ["א", "ב", "ג"]],
      [[a("השאלה כבר נמחקה"), u("א"), a("ב"), u("ג")], ["א", "ב", "ג"]],
      [[a("לבד"), u("ג")], ["ג"]],
    ]) {
      const t = recentTurns(chat);
      expect(t.map(m => m.text)).toEqual(want);
      expect(validateSupportRequest({ messages: t }).ok).toBe(true);
    }
  });
});
