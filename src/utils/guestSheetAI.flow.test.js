import { describe, it, expect, vi } from "vitest";
import * as XLSX from "xlsx";
import { readGuestSheet, sheetRowsFromBuffer } from "./guestSheetImport.js";
import { requestSheetMapping } from "./guestSheetAI.js";
import { makeAiSheet, AI_STYLES, FIXTURE_CTX } from "./guestSheetFixtures.js";
import { sheetSample, normalizeSheetMapping, MAX_ROWS } from "../../supabase/functions/_shared/guestSheetMap.js";

/* WORKPLAN 153, 14.12 — the AI step end to end, up to the network: five messy
 * sheets whose header the reader does not know, written to a real .xlsx (and
 * one to a windows-1255 CSV), read the way the app reads a file, sent the way
 * the app sends them, answered the way read-guest-sheet answers (the model's
 * reply → normalizeSheetMapping on the sample the function itself builds),
 * and read again with that answer. Every record is compared with the truth
 * the sheet was built from. qa/excelAiOffline.mjs runs the same through the
 * real function in Deno and the real supabase-js client. */

const EV = "33333333-3333-4333-8333-333333333333";
const viaXlsx = (aoa) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "גיליון1");
  return sheetRowsFromBuffer(XLSX.write(wb, { type: "array", bookType: "xlsx" }), XLSX);
};
// Hebrew Excel's "CSV": windows-1255, no BOM. Hebrew letters sit at 0xE0–0xFA.
const cp1255 = (text) => Uint8Array.from([...text].map(ch => {
  const c = ch.codePointAt(0);
  if (c >= 0x5d0 && c <= 0x5ea) return 0xe0 + (c - 0x5d0);
  if (c > 0x7f) throw new Error(`no windows-1255 byte for ${ch}`);
  return c;
}));
const csvOf = (aoa) => aoa.map(r => r.map(c => {
  const s = String(c ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(",")).join("\r\n");

/** A stand-in for supabase.functions.invoke that does what the function does
 *  with the body, and answers with what the model would say about the sheet. */
const server = (answer) => ({
  functions: {
    invoke: vi.fn(async (_name, { body }) => {
      const sample = sheetSample(body.rows);
      return { data: { ...normalizeSheetMapping(answer, sample), remaining: 29 }, error: null };
    }),
  },
});

function compare(rows, truth) {
  const byName = new Map(rows.map(r => [r.name, r]));
  const wrong = [];
  for (const t of truth) {
    const g = byName.get(t.name);
    const got = g && { phone: g.phone || "", count: g.count || 1, side: "side" in t ? g.side : undefined };
    const want = { phone: t.phone, count: t.count, side: "side" in t ? t.side : undefined };
    if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${t.name}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
  }
  return wrong;
}

describe("five sheets the reader cannot read alone → AI → every row read", () => {
  for (const kind of AI_STYLES) {
    for (const n of [100, 600, 1600]) {
      it(`${kind} × ${n}`, async () => {
        const { aoa, truth, answer, headerAt } = makeAiSheet(n, kind, n);
        const sheet = viaXlsx(aoa);
        const own = readGuestSheet(sheet, FIXTURE_CTX);
        // The header was not understood: AI is asked, not a silent guess.
        expect(own.needsAI).toBe(true);
        // …and the code's own fallback never files a phone as a group.
        expect(own.rows.filter(r => /\d{7}/.test(String(r.group || "").replace(/\D/g, "")))).toEqual([]);

        const client = server(answer);
        const m = await requestSheetMapping(client, sheet, EV);
        expect(m.ok).toBe(true);
        expect(m.headerRow).toBe(headerAt);                       // back in the sheet's own numbering
        const [, { body }] = client.functions.invoke.mock.calls[0];
        expect(body.eventId).toBe(EV);
        expect(body.rows.length).toBeLessThanOrEqual(MAX_ROWS);
        expect(body.rows.flat().every(c => typeof c === "string" && c.length <= 80)).toBe(true);
        // No phone leaves the device whole: nothing past the third digit of any run.
        expect(body.rows.flat().filter(c => /\d{4}/.test(c.replace(/[\s\-().+]/g, "")))).toEqual([]);

        const res = readGuestSheet(sheet, FIXTURE_CTX, m);
        expect(compare(res.rows, truth).slice(0, 5)).toEqual([]);
        expect(res.rows).toHaveLength(truth.length);
        expect(res.rows.reduce((s, r) => s + (r.count || 1), 0)).toBe(n);
      });
    }
  }

  it("a Hebrew CSV saved as windows-1255 goes the same way", async () => {
    const { aoa, truth, answer, headerAt } = makeAiSheet(300, "contact", 7);
    // "—" in the title has no windows-1255 byte in our tiny encoder: a plain dash, as Excel would write.
    const bytes = cp1255(csvOf(aoa).replace(/—/g, "-"));
    const sheet = sheetRowsFromBuffer(bytes, XLSX);
    expect(sheet[headerAt]).toEqual(["#", "פרטי המוזמן", "יצירת קשר", "כמה באים", "מאיזה צד", "מכירים מ", "כתובת"]);
    expect(readGuestSheet(sheet, FIXTURE_CTX).needsAI).toBe(true);
    const m = await requestSheetMapping(server(answer), sheet, EV);
    const res = readGuestSheet(sheet, FIXTURE_CTX, m);
    expect(compare(res.rows, truth).slice(0, 5)).toEqual([]);
    expect(res.rows.reduce((s, r) => s + (r.count || 1), 0)).toBe(300);
  });
});

describe("what the code does alone when AI is not there (fallback, 14.12)", () => {
  it("a phone column under a header that says 'קשר' is read as the phone, not the group", () => {
    const { aoa, truth } = makeAiSheet(100, "contact", 3);
    const res = readGuestSheet(aoa, FIXTURE_CTX);
    expect(res.guessed).toBe(true);
    const byName = new Map(res.rows.map(r => [r.name, r]));
    const t = truth.find(x => x.phone);
    expect(byName.get(t.name)?.phone).toBe(t.phone);
  });

  it("'איש קשר' over the names: the names, not a group per guest", () => {
    const res = readGuestSheet([["איש קשר", "טלפון", "כמות"], ["דנה כהן", "050-1234567", 2], ["יוסי לוי", "052-7654321", 1], ["רון אבן", "054-1112223", 3]]);
    expect(res.needsAI).toBe(true);
    expect(res.rows.map(r => [r.name, r.group])).toEqual([["דנה כהן", undefined], ["יוסי לוי", undefined], ["רון אבן", undefined]]);
  });

  it("a header repeated mid-sheet is not a guest, even when nobody knew its words", () => {
    const { aoa, answer } = makeAiSheet(400, "sectionsContact", 4);
    expect(aoa.filter(r => r[0] === "מי").length).toBeGreaterThan(1);
    const m = { columns: normalizeSheetMapping(answer, sheetSample(aoa)).columns, headerRow: aoa.findIndex(r => r[0] === "מי") };
    expect(readGuestSheet(aoa, FIXTURE_CTX, m).rows.filter(r => r.name === "מי")).toEqual([]);
  });
});
