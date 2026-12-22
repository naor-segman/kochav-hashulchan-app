import { describe, it, expect } from "vitest";
import { mergeCloudWithLocal } from "./useEvents.js";
import { normalizeEvent } from "../utils/eventHelpers.js";
import { mapLocalEventToCloudPayload, mapCloudEventToLocalEvent } from "../utils/cloudSync.js";

/* 195.7b — the admin replaces a leaked link ON THE SERVER
 * (admin_rotate_event_link, 20261222100200_support_tools). The host's device
 * still holds the old token, often with an edit not yet pushed. The device
 * must take the new token, and its next push must carry the new one — or the
 * old link comes straight back to life.
 *
 * `adminRotate` does to a cloud row what the SQL does (pinned on a real
 * Postgres by qa/supportToolsSql.mjs): the column (album: payload.albumToken),
 * payload.tokens[k], payload.tokenRotations[k] and tokensRotatedAt in ms, and
 * the version raised by the trigger. updated_at is NOT touched — the host's
 * own edits must keep winning everything else. */
const T = 1_790_000_000_000;
const COLUMN = { rsvp: "rsvp_token", invite: "invite_token", gift: "gift_token", hostess: "hostess_token", collab: "collab_token" };

function adminRotate(row, key, token, ms) {
  const p = JSON.parse(JSON.stringify(row.payload));
  p.tokens = { ...(p.tokens ?? {}), [key]: token };
  p.tokenRotations = { ...(p.tokenRotations ?? {}), [key]: ms };
  p.tokensRotatedAt = ms;
  if (key === "album") p.albumToken = token;
  return { ...row, ...(COLUMN[key] ? { [COLUMN[key]]: token } : {}), payload: p, version: row.version + 1 };
}

const base = normalizeEvent({
  id: "e1", cloudId: "c-1", name: "חתונה", type: "חתונה", date: "2027-05-20", venue: "גן",
  guests: [{ id: "g1", name: "רון", count: 2 }], tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }],
  version: 5, syncedVersion: 5, updatedAt: T, createdAt: T - 1000,
});
const cloudRowOf = (ev) => ({ ...mapLocalEventToCloudPayload(ev, "u1"), id: ev.cloudId, version: ev.version, updated_at: new Date(ev.updatedAt).toISOString() });

describe("a link the admin replaced reaches the host's device and stays replaced (195.7b)", () => {
  for (const key of ["rsvp", "album", "hostess"]) {
    it(`${key}: the device — holding an unpushed edit — takes the new token, and its next push carries it`, () => {
      const old = base.tokens[key];
      const rotated = mapCloudEventToLocalEvent(adminRotate(cloudRowOf(base), key, "NEW-TOKEN", T + 60_000));
      // The host edited the venue AFTER the admin acted, and has not pushed.
      const local = { ...base, venue: "אולם חדש", version: 6, updatedAt: T + 120_000 };
      for (const unpushedIds of [null, new Set(["e1"])]) {
        const [m] = mergeCloudWithLocal([local], [rotated], { cloudIsAuthoritative: true, fetchedAt: T + 130_000, unpushedIds });
        expect(m.tokens[key]).toBe("NEW-TOKEN");
        expect(m.venue).toBe("אולם חדש");                       // the host's edit is kept
        const push = mapLocalEventToCloudPayload(m, "u1");
        if (COLUMN[key]) expect(push[COLUMN[key]]).toBe("NEW-TOKEN");
        if (key === "album") expect(push.payload.albumToken).toBe("NEW-TOKEN");
        expect(JSON.stringify(push)).not.toContain(old);
      }
    });
  }
  it("a link the HOST replaced later than the admin still wins for that link only", () => {
    const rotated = mapCloudEventToLocalEvent(adminRotate(cloudRowOf(base), "rsvp", "ADMIN-RSVP", T + 60_000));
    const local = { ...base, tokens: { ...base.tokens, hostess: "HOST-HOSTESS" }, tokenRotations: { hostess: T + 90_000 }, tokensRotatedAt: T + 90_000, version: 6, updatedAt: T + 90_000 };
    const [m] = mergeCloudWithLocal([local], [rotated], { cloudIsAuthoritative: true, fetchedAt: T + 100_000 });
    expect(m.tokens.rsvp).toBe("ADMIN-RSVP");
    expect(m.tokens.hostess).toBe("HOST-HOSTESS");
  });
  it("the host replaced the same link offline BEFORE the admin did: the later one — the admin's — wins (this is what the ms marks are for)", () => {
    const rotated = mapCloudEventToLocalEvent(adminRotate(cloudRowOf(base), "rsvp", "ADMIN-RSVP", T + 60_000));
    const local = { ...base, tokens: { ...base.tokens, rsvp: "HOST-OFFLINE" }, tokenRotations: { rsvp: T + 30_000 }, tokensRotatedAt: T + 30_000, version: 6, updatedAt: T + 30_000 };
    const [m] = mergeCloudWithLocal([local], [rotated], { cloudIsAuthoritative: true, fetchedAt: T + 100_000, unpushedIds: new Set(["e1"]) });
    expect(m.tokens.rsvp).toBe("ADMIN-RSVP");
  });
});
