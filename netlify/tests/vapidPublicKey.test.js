import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// 166 (14.12): the evening summary's push key reaches the app through the
// Netlify build. Without it the "סיכום בערב" switch is never offered and the
// planning page keeps saying "אין התראות" — silently. The value is the PUBLIC
// half of the pair the server made in Vault (select public.push_public_key()).
describe("netlify.toml carries the Web Push public key", () => {
  const toml = readFileSync(new URL("../../netlify.toml", import.meta.url), "utf8");
  it("VITE_VAPID_PUBLIC_KEY is a raw P-256 point, base64url (87 characters, starts with B = 0x04)", () => {
    const m = toml.match(/^\s*VITE_VAPID_PUBLIC_KEY = "([^"]*)"/m);
    expect(m).toBeTruthy();
    expect(m[1]).toMatch(/^B[A-Za-z0-9_-]{86}$/);
  });
  it("no private key next to it", () => {
    expect(toml).not.toMatch(/VAPID_PRIVATE|PRIVATE_KEY/);
  });
});
