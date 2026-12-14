import { describe, it, expect } from "vitest";
import { AdminRpcError } from "./adminRpc.js";
import { userActionError, targetRefusal, deleteMessage, FAILED_COPY, MFA_COPY, SELF_TARGET_COPY, ADMIN_TARGET_COPY } from "./userActionCopy.js";

/* The words around block / unblock / delete (176, spec night2 §2.1). */
describe("userActionError", () => {
  it("one sentence per kind; the server's Hebrew for invalid; never a raw English message", () => {
    expect(userActionError(new AdminRpcError("notDeployed"))).toBe("הפעולה הזאת תעבוד אחרי הפעלת הפונקציה בשרת (מחכה לאישור שלכם).");
    expect(userActionError(new AdminRpcError("mfa"))).toBe(MFA_COPY);
    expect(userActionError(new AdminRpcError("invalid", { message: "החשבון כבר חסום" }))).toBe("החשבון כבר חסום");
    expect(userActionError(new AdminRpcError("other", { message: "Internal Server Error" }))).toBe(FAILED_COPY);
    expect(userActionError(new Error("boom"))).toBe(FAILED_COPY);
    expect(userActionError(new AdminRpcError("network"))).toMatch(/אין חיבור/);
    expect(userActionError(new AdminRpcError("notMigrated"))).toMatch(/עדכון השרת/);
  });
});
describe("targetRefusal", () => {
  it("self first, then an admin, then nothing", () => {
    expect(targetRefusal({ id: "a", role: "admin" }, "a")).toBe(SELF_TARGET_COPY);
    expect(targetRefusal({ id: "b", role: "admin" }, "a")).toBe(ADMIN_TARGET_COPY);
    expect(targetRefusal({ id: "b", role: "user" }, "a")).toBeNull();
    expect(targetRefusal({ id: "b", role: "user" }, null)).toBeNull();
    expect(targetRefusal(null, "a")).toBeNull();
  });
});
describe("deleteMessage", () => {
  it("names the email and the events, in four lines", () => {
    const m = deleteMessage({ email: "x@example.com", events: [] }).split("\n");
    expect(m).toEqual(["למחוק את החשבון x@example.com?", "יימחקו: החשבון (אין לו אירועים).", "רכישות נשמרות בלי פרטים מזהים (הנהלת חשבונות).", "לא ניתן לבטל."]);
    expect(deleteMessage({ email: "x", events: [1, 2, 3] })).toMatch(/3 אירועים/);
  });
});
