import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { EVENT_DAY_UNTIL_HOUR } from "./packageRecords.js";

/* Round 3 (WORKPLAN 195, owner 30.12) lives twice — the screens ask first
 * (src/utils/packageRecords.js eventDayOpen) and the server refuses
 * (20261230100600_round3). Two copies kept by hand drift (bug class 6), so the
 * window the server uses is pinned to the client's numbers here. The behaviour
 * is measured on a real PostgreSQL by qa/round3Sql.mjs. */

const SQL = readFileSync(fileURLToPath(new URL("../../supabase/migrations/20261230100600_round3.sql", import.meta.url)), "utf8");

describe("20261230100600_round3 agrees with the client", () => {
  it("event_day_open: Israel's date, or Israel's date EVENT_DAY_UNTIL_HOUR hours ago", () => {
    const fn = /create or replace function public\.event_day_open[\s\S]*?\$\$;/.exec(SQL)?.[0] ?? "";
    expect(fn).toContain("(p_at at time zone 'Asia/Jerusalem')::date");
    expect(fn).toContain(`((p_at at time zone 'Asia/Jerusalem') - interval '${EVENT_DAY_UNTIL_HOUR} hours')::date`);
    expect(fn).toContain("public.safe_iso_date(p_date)");
  });
  it("the list's save on the event day passes the cap — an update only, as the app opens it only for an event in the cloud", () => {
    expect(SQL).toMatch(/if tg_op = 'UPDATE' and public\.event_day_open\(new\.date\) then\s+return new;/);
  });
  it("the family table opens on the event day too", () => {
    expect(SQL).toMatch(/if public\.event_day_open\(v_date\) then return new; end if;/);
  });
});
