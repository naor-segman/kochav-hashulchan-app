import { describe, it, expect } from "vitest";
import { planForEvent, bestPlanOnAccount, isAccountWide } from "./entitlement.js";
import { purchaseTarget } from "../admin/lib/purchases.js";

/* Review of 30.12, finding 1: a package the ADMIN gave for one event is
 * manual (is_manually_managed true) like an account comp. Once its event was
 * purged from the bin, event_id went null and the row read as a comp for the
 * WHOLE account — every other event went free → pro. `scope` (migration
 * 20261230100500) says what a row was granted for; only "account" spans the
 * account. The server also ends such a row; this guards the client's copy. */

const live = { status: "active", expires_at: null };
const other = { id: "local-bar", cloudId: "cloud-bar" };

describe("scope — a package for one event never spans the account", () => {
  it("an admin package whose event was deleted grants nothing anywhere", () => {
    const orphan = [{ plan: "pro", event_id: null, is_manually_managed: true, scope: "event", ...live }];
    expect(isAccountWide(orphan[0])).toBe(false);
    expect(planForEvent(orphan, other)).toBe("free");
    expect(bestPlanOnAccount(orphan)).toBe("free");
  });

  it("an admin comp granted with no event still covers every event", () => {
    const comp = [{ plan: "pro", event_id: null, is_manually_managed: true, scope: "account", ...live }];
    expect(isAccountWide(comp[0])).toBe(true);
    expect(planForEvent(comp, other)).toBe("pro");
  });

  it("a row from a server without the column keeps the old reading", () => {
    const comp = [{ plan: "enterprise", event_id: null, is_manually_managed: true, ...live }];
    expect(planForEvent(comp, other)).toBe("enterprise");
  });

  it("the panel calls a deleted event's package what it is, not an account comp", () => {
    expect(purchaseTarget({ event_id: null, is_manually_managed: true, scope: "event" })).toBe("האירוע נמחק — החבילה לא פעילה");
    expect(purchaseTarget({ event_id: null, is_manually_managed: false, event_deleted_at: "2026-12-30T10:00:00Z" })).toBe("האירוע נמחק — החבילה לא פעילה");
    expect(purchaseTarget({ event_id: null, is_manually_managed: true, scope: "account" })).toBe("כל החשבון (ידני)");
    // A provider row the webhook could not match never had an event.
    expect(purchaseTarget({ event_id: null, is_manually_managed: false, scope: "event" })).toBe("— לא פותח אירוע");
    expect(purchaseTarget({ event_id: null, is_manually_managed: false })).toBe("— לא פותח אירוע");
  });
});
