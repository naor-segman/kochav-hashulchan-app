import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { FREE_RECORDS, RECORDS_FULL_TEXT } from "./packageRecords.js";
import { cloudQuotaNote } from "./cloudSync.js";
import { guestWriteError } from "./publicTokens.js";

/* The records block lives twice — here (the screens ask first) and in the
 * server (20261230100400_records_block refuses what does not fit). Two copies
 * maintained by hand drift (bug class 6), so the numbers and the words the
 * server raises are pinned to this side. The behaviour itself is measured on a
 * real PostgreSQL by qa/recordsBlockSql.mjs. */

const SQL = readFileSync(fileURLToPath(new URL("../../supabase/migrations/20261230100400_records_block.sql", import.meta.url)), "utf8");

describe("the server's records block agrees with the client", () => {
  it("free_package_records() is FREE_RECORDS", () => {
    const m = /function public\.free_package_records\(\)[\s\S]*?as \$\$ select (\d+) \$\$/.exec(SQL);
    expect(m && Number(m[1])).toBe(FREE_RECORDS);
  });
  it("the events trigger raises event_quota:records with the client's own sentence as the hint", () => {
    expect(SQL).toMatch(/raise exception 'event_quota:records/);
    expect(SQL).toContain(`using hint = '${RECORDS_FULL_TEXT}.'`);
  });
  it("a refused save is told in Hebrew, not as 'sync failed'", () => {
    const err = { message: "event_quota:records — the list holds 101 records, the package 100", code: "P0001" };
    expect(cloudQuotaNote(err)).toMatch(/הגעתם למספר הרשומות בחבילה/);
    expect(cloudQuotaNote(err)).toMatch(/במכשיר הזה בלבד/);
  });
  it("the family table's refusal ('records full') is told to the relative", () => {
    expect(SQL).toMatch(/raise exception 'records full/);
    const t = guestWriteError({ message: "records full — the event holds 100 records, the package 100" }, "fallback");
    expect(t).toMatch(/מספר הרשומות בחבילה של האירוע/);
    expect(t).not.toBe("fallback");
  });
  it("the sender's hook is granted to the service role only", () => {
    expect(SQL).toMatch(/grant execute on function public\.mark_records_used\(uuid, text\[\]\) to service_role;/);
    expect(SQL).not.toMatch(/grant execute on function public\.mark_records_used\(uuid, text\[\]\) to [^;]*authenticated/);
  });
});
