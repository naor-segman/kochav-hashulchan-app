import { describe, it, expect } from "vitest";
import {
  parseAmount, vendorTotals, vendorStatus, vendorCategory, paymentStatus, shownPayment, amountDue,
  VENDOR_CATEGORIES,
} from "./vendorConstants.js";

describe("parseAmount", () => {
  it("reads plain numbers and numeric strings", () => {
    expect(parseAmount(1200)).toBe(1200);
    expect(parseAmount("1200")).toBe(1200);
  });
  it("tolerates the way people actually type money", () => {
    expect(parseAmount("12,000")).toBe(12000);
    expect(parseAmount("₪12000")).toBe(12000);
    expect(parseAmount(" 1200 ₪ ")).toBe(1200);
  });
  it("treats empty and junk as zero rather than NaN", () => {
    expect(parseAmount("")).toBe(0);
    expect(parseAmount(null)).toBe(0);
    expect(parseAmount(undefined)).toBe(0);
    expect(parseAmount("בקרוב")).toBe(0);
    expect(parseAmount(NaN)).toBe(0);
  });
});

describe("vendorTotals", () => {
  const list = [
    { id: "1", status: "booked",   price: "20000", paid: "5000" },
    { id: "2", status: "quoted",   price: "8000",  paid: "" },
    { id: "3", status: "declined", price: "50000", paid: "0" },
  ];

  it("excludes declined vendors from the committed figure", () => {
    // 50,000 from the vendor we passed on must not appear anywhere.
    expect(vendorTotals(list).committed).toBe(28000);
  });

  it("sums what was actually paid and what is still due", () => {
    const t = vendorTotals(list);
    expect(t.paid).toBe(5000);
    expect(t.remaining).toBe(23000);
  });

  it("never reports a negative remaining when overpaid", () => {
    expect(vendorTotals([{ status: "booked", price: "100", paid: "300" }]).remaining).toBe(0);
  });

  it("counts booked vs still-open, ignoring declined for open", () => {
    const t = vendorTotals(list);
    expect(t.count).toBe(3);
    expect(t.booked).toBe(1);
    expect(t.open).toBe(1);
  });

  it("handles an empty or missing list", () => {
    expect(vendorTotals([])).toMatchObject({ count: 0, committed: 0, remaining: 0 });
    expect(vendorTotals(undefined)).toMatchObject({ count: 0, committed: 0 });
  });
});

describe("lookups fall back instead of throwing", () => {
  it("unknown status resolves to the first one", () => {
    expect(vendorStatus("nope").value).toBe("lead");
    expect(vendorStatus(undefined).value).toBe("lead");
  });
  it("unknown category resolves to 'other'", () => {
    expect(vendorCategory("nope").value).toBe("other");
  });
  it("unknown payment state resolves to 'none'", () => {
    expect(paymentStatus("nope").value).toBe("none");
  });
  it("vendor categories reuse the budget ids so spend lines up", () => {
    const ids = VENDOR_CATEGORIES.map(c => c.value);
    for (const shared of ["venue", "catering", "music", "photographer", "flowers", "invitations", "other"]) {
      expect(ids).toContain(shared);
    }
  });
});
describe("shownPayment — the amounts outrank an untouched select (fourth review)", () => {
  it("₪20,000 of ₪85,000 paid is a deposit, not 'לא שולם'", () => {
    expect(shownPayment("none", 85000, 20000).label).toBe("מקדמה");
  });
  it("paid in full is paid", () => { expect(shownPayment("deposit", 85000, 85000).label).toBe("שולם"); });
  it("no amounts: the select stands", () => { expect(shownPayment("deposit", 0, 0).label).toBe("מקדמה"); });
});

describe("the tag and what is owed agree (fifth review 30.9)", () => {
  it("'שולם' with part paid is a deposit", () => {
    expect(shownPayment("paid", 12000, 3000).label).toBe("מקדמה");
  });
  it("'שולם' with no amount typed owes nothing", () => {
    expect(amountDue("paid", 9000, 0)).toBe(0);
    expect(amountDue("deposit", 9000, 3000)).toBe(6000);
  });
});

// Sixth review 30.9 (סב90q): the summary and the rows disagreed.
describe("vendorTotals.remaining is the sum of what each row says is owed", () => {
  it("a vendor marked paid with no amount owes nothing; an overpayment does not pay another vendor", () => {
    const vendors = [
      { status: "booked", payment: "paid", price: "7000", paid: "" },       // row: owes 0
      { status: "booked", payment: "deposit", price: "1000", paid: "3000" }, // row: owes 0 (overpaid)
      { status: "booked", payment: "deposit", price: "6000", paid: "2000" }, // row: owes 4,000
    ];
    const rows = vendors.map(v => amountDue(v.payment, parseAmount(v.price), parseAmount(v.paid)));
    expect(rows).toEqual([0, 0, 4000]);
    expect(vendorTotals(vendors).remaining).toBe(4000);
  });
});

describe("vendorCategoryLabel (168)", async () => {
  const { vendorCategoryLabel } = await import("./vendorConstants.js");
  it("אחר shows the host's own word; empty falls back to אחר", () => {
    expect(vendorCategoryLabel({ category: "other", categoryText: " קונדיטוריה " })).toBe("קונדיטוריה");
    expect(vendorCategoryLabel({ category: "other", categoryText: "  " })).toBe("אחר");
    expect(vendorCategoryLabel({ category: "other" })).toBe("אחר");
  });
  it("a listed category ignores any leftover word", () => {
    expect(vendorCategoryLabel({ category: "music", categoryText: "מגנטים" })).toBe("מוזיקה / DJ");
  });
});
