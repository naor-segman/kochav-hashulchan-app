import { describe, it, expect } from "vitest";
import { eventSaveState } from "./saveState.js";
import { SYNC_STATUS } from "./cloudSync.js";

/* Audit 192 SY-05: the header said "נשמר בענן" for an event whose create had
 * failed (cloudId null), because it read the account-wide status, which the
 * load had set to SYNCED. The state is now this event's own. */

const inCloud  = { id: "e1", cloudId: "c1", version: 4, syncedVersion: 4 };
const edited   = { id: "e1", cloudId: "c1", version: 5, syncedVersion: 4 };
const neverSent = { id: "e1", cloudId: null, version: 3, syncedVersion: null };

describe("eventSaveState", () => {
  it("an event that never reached the cloud is not 'saved in the cloud', whatever the account status says", () => {
    const s = eventSaveState({ signedIn: true, syncStatus: SYNC_STATUS.SYNCED, event: neverSent });
    expect(s.key).toBe("error");
    expect(s.text).not.toMatch(/נשמר בענן/);
    expect(s.label).toMatch(/רק במכשיר הזה/);
  });

  it("an event the cloud holds is saved, even while another event's write is in flight or failed", () => {
    for (const syncStatus of [SYNC_STATUS.SYNCED, SYNC_STATUS.SYNCING, SYNC_STATUS.ERROR]) {
      expect(eventSaveState({ signedIn: true, syncStatus, event: inCloud }).text).toBe("נשמר בענן");
    }
  });

  it("edits not yet written: saving while a write is out, an error when it failed, pending otherwise", () => {
    expect(eventSaveState({ signedIn: true, syncStatus: SYNC_STATUS.SYNCING, event: edited }).key).toBe("saving");
    expect(eventSaveState({ signedIn: true, syncStatus: SYNC_STATUS.ERROR,   event: edited }).key).toBe("error");
    expect(eventSaveState({ signedIn: true, syncStatus: SYNC_STATUS.SYNCED,  event: edited }).key).toBe("pending");
  });

  it("signed out: only this browser — never anything about a cloud", () => {
    const s = eventSaveState({ signedIn: false, syncStatus: SYNC_STATUS.SYNCED, event: inCloud });
    expect(s.key).toBe("device");
    expect(s.text).toBe("רק בדפדפן הזה");
  });

  it("a lost session says so before anything else", () => {
    expect(eventSaveState({ signedIn: true, cloudPaused: true, syncStatus: SYNC_STATUS.SYNCED, event: inCloud }).text)
      .toBe("לא מחובר — נשמר רק כאן");
  });

  it("every name opens with the chip's visible words — label in name (192 r3, WCAG 2.5.3)", () => {
    const all = [
      eventSaveState({ signedIn: false, syncStatus: SYNC_STATUS.SYNCED, event: inCloud }),
      eventSaveState({ signedIn: true, cloudPaused: true, syncStatus: SYNC_STATUS.SYNCED, event: inCloud }),
      eventSaveState({ signedIn: true, syncStatus: SYNC_STATUS.SYNCED, event: inCloud }),
      eventSaveState({ signedIn: true, syncStatus: SYNC_STATUS.SYNCING, event: edited }),
      eventSaveState({ signedIn: true, syncStatus: SYNC_STATUS.ERROR, event: edited }),
      eventSaveState({ signedIn: true, syncStatus: SYNC_STATUS.SYNCED, event: neverSent }),
      eventSaveState({ signedIn: true, syncStatus: SYNC_STATUS.SYNCED, event: edited }),
    ];
    expect(new Set(all.map(s => s.key))).toEqual(new Set(["device", "error", "synced", "saving", "pending"]));
    // Words, not punctuation: a trailing "…" on the chip is not part of its
    // name (WCAG 2.5.3 matches the words), and a name broken by an ellipsis in
    // mid-sentence — "שומר... את השינויים" — is what a screen reader then
    // reads aloud (192 r3 verify).
    const words = (t) => t.replace(/[.…]/g, "").trim();
    for (const s of all) {
      expect(words(s.label).startsWith(words(s.text))).toBe(true);
      expect(s.label).not.toMatch(/(\.\.\.|…)\s*\S/);
    }
  });
});
