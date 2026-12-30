import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { isEventDeleteLocked } from "./entitlement.js";

/* Decisions 13b–13c (owner 29–30.12): a paid event is not deleted by the
 * customer, only edited. This is the dashboard's copy of the rule; the server
 * holds the same one (event_paid_lock) and refuses whatever this says. */

const row = (o) => ({ plan: "pro", event_id: "cloud-w", status: "active", expires_at: null, is_manually_managed: false, ...o });
const ev = { id: "local-w", cloudId: "cloud-w" };
const later = new Date(Date.now() + 86400000).toISOString();
const earlier = new Date(Date.now() - 1000).toISOString();

describe("isEventDeleteLocked", () => {
  it("a live purchase of THIS event locks it", () => {
    expect(isEventDeleteLocked([row()], ev)).toBe(true);
    expect(isEventDeleteLocked([row({ plan: "enterprise", status: "trialing", expires_at: later })], ev)).toBe(true);
  });
  it("a package the admin gave for this event locks it too", () => {
    expect(isEventDeleteLocked([row({ is_manually_managed: true })], ev)).toBe(true);
  });
  it("after a refund (expired) or a cancellation the event is free again", () => {
    expect(isEventDeleteLocked([row({ expires_at: earlier })], ev)).toBe(false);
    expect(isEventDeleteLocked([row({ status: "cancelled" })], ev)).toBe(false);
  });
  it("an account-wide comp does not lock the account's events", () => {
    expect(isEventDeleteLocked([row({ event_id: null, is_manually_managed: true })], ev)).toBe(false);
  });
  it("another event's purchase, an unknown plan, an unsynced event, a shared row: not locked", () => {
    expect(isEventDeleteLocked([row({ event_id: "cloud-other" })], ev)).toBe(false);
    expect(isEventDeleteLocked([row({ plan: "free" })], ev)).toBe(false);
    expect(isEventDeleteLocked([row()], { id: "local-w", cloudId: null })).toBe(false);
    // matching on ev.id instead of cloudId would silently match nothing
    expect(isEventDeleteLocked([row({ event_id: "local-w" })], ev)).toBe(false);
    expect(isEventDeleteLocked([row({ shared: true })], ev)).toBe(false);
    expect(isEventDeleteLocked(undefined, ev)).toBe(false);
  });
  it("is the same rule as the server's event_paid_lock", () => {
    const sql = readFileSync("supabase/migrations/20261230100100_paid_event_lock.sql", "utf8");
    const fn = sql.slice(sql.indexOf("create or replace function public.event_paid_lock"), sql.indexOf("revoke all on function public.event_paid_lock"));
    expect(fn).toMatch(/s\.user_id = e\.user_id and s\.event_id = e\.id/);
    expect(fn).toMatch(/s\.status in \('active', 'trialing'\)/);
    expect(fn).toMatch(/s\.expires_at is null or s\.expires_at > now\(\)/);
    expect(fn).toMatch(/s\.plan in \('pro', 'enterprise'\)/);
    expect(fn).not.toMatch(/event_id is null/);
  });
});
