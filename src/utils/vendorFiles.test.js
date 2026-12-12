import { describe, it, expect, vi, beforeEach } from "vitest";

/* 169 — the network half of a vendor's files, against a Supabase client double
 * that records what was asked of it. */
let session, uploadResult, signedResult, removeResult, calls;
vi.mock("../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: { getSession: async () => ({ data: { session } }) },
    storage: {
      from: (bucket) => ({
        upload: async (path, file, opts) => { calls.push(["upload", bucket, path, opts]); return uploadResult; },
        createSignedUrl: async (path, secs) => { calls.push(["sign", bucket, path, secs]); return signedResult; },
        remove: async (paths) => { calls.push(["remove", bucket, paths]); return removeResult; },
      }),
    },
  },
}));
const {
  uploadVendorFile, signedVendorFileUrl, openVendorFile, deleteVendorFile, deleteVendorFiles,
} = await import("./vendorFiles.js");

const PDF = { name: "הצעת מחיר.pdf", type: "application/pdf", size: 120_000 };

beforeEach(() => {
  session = { user: { id: "u1" } };
  uploadResult = { data: { path: "x" }, error: null };
  signedResult = { data: { signedUrl: "https://s.example/sign/vendor-files/c1/v1/a.pdf?token=t" }, error: null };
  removeResult = { data: [], error: null };
  calls = [];
});

describe("uploadVendorFile", () => {
  it("uploads into the PRIVATE bucket under <event>/<vendor>/ and returns the reference to store", async () => {
    const ref = await uploadVendorFile("c1", "v1", PDF);
    const [op, bucket, path, opts] = calls[0];
    expect([op, bucket]).toEqual(["upload", "vendor-files"]);
    expect(path).toMatch(/^c1\/v1\/\d+-[a-z0-9]+\.pdf$/);
    expect(opts).toMatchObject({ upsert: false, contentType: "application/pdf" });
    expect(ref).toMatchObject({ path, name: "הצעת מחיר.pdf", size: 120_000, type: "application/pdf" });
    expect(typeof ref.id).toBe("string");
    expect(Number.isNaN(Date.parse(ref.addedAt))).toBe(false);
  });

  it("stores a type-less PDF as application/pdf — what makes it open inline on an iPhone", async () => {
    await uploadVendorFile("c1", "v1", { name: "a.pdf", type: "", size: 5 });
    expect(calls[0][3].contentType).toBe("application/pdf");
  });

  it("refuses a file over the limit before sending anything", async () => {
    await expect(uploadVendorFile("c1", "v1", { ...PDF, size: 11 * 1024 * 1024 })).rejects.toThrow(/גדול מדי/);
    expect(calls).toEqual([]);
  });

  it("refuses without a session, and says so — instead of the server's 'row-level security'", async () => {
    session = null;
    await expect(uploadVendorFile("c1", "v1", PDF)).rejects.toThrow(/התחברו מחדש/);
    expect(calls).toEqual([]);
  });

  it("refuses an event that is not in the cloud yet", async () => {
    await expect(uploadVendorFile(null, "v1", PDF)).rejects.toThrow(/עוד לא נשמר/);
  });

  it("a refused write says what to do, in Hebrew", async () => {
    uploadResult = { data: null, error: new Error("new row violates row-level security policy") };
    await expect(uploadVendorFile("c1", "v1", PDF)).rejects.toThrow(/200 קבצים/);
    uploadResult = { data: null, error: new Error("Failed to fetch") };
    await expect(uploadVendorFile("c1", "v1", PDF)).rejects.toThrow(/בדקו את החיבור/);
  });
});

describe("opening a file", () => {
  it("asks for a short-lived signed URL of that path in the private bucket", async () => {
    expect(await signedVendorFileUrl("c1/v1/a.pdf")).toMatch(/^https:/);
    expect(calls[0]).toEqual(["sign", "vendor-files", "c1/v1/a.pdf", 300]);
  });

  it("opens the tab inside the tap, then points it at the URL (Safari blocks a window.open after an await)", async () => {
    const order = [];
    const win = { closed: false, location: {}, opener: {} };
    const open = vi.fn(() => { order.push("open"); return win; });
    const url = await openVendorFile("c1/v1/a.pdf", { open, assign: vi.fn() });
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(order).toEqual(["open"]);
    expect(calls[0][0]).toBe("sign");
    expect(win.location.href).toBe(url);
    expect(win.opener).toBeNull();
  });

  it("where even the empty tab is refused, the page itself goes to the file", async () => {
    const assign = vi.fn();
    await openVendorFile("c1/v1/a.pdf", { open: () => null, assign });
    expect(assign).toHaveBeenCalledWith(signedResult.data.signedUrl);
  });

  it("closes the empty tab and throws a Hebrew sentence when no URL comes back", async () => {
    signedResult = { data: null, error: new Error("Object not found") };
    const win = { closed: false, location: {}, close: vi.fn() };
    await expect(openVendorFile("c1/v1/a.pdf", { open: () => win, assign: vi.fn() })).rejects.toThrow(/לא נפתח/);
    expect(win.close).toHaveBeenCalled();
  });
});

describe("deleting", () => {
  it("removes the one object", async () => {
    await deleteVendorFile("c1/v1/a.pdf");
    expect(calls[0]).toEqual(["remove", "vendor-files", ["c1/v1/a.pdf"]]);
  });

  it("throws when the server refused, so the reference is kept and the host can retry", async () => {
    removeResult = { data: null, error: new Error("offline") };
    await expect(deleteVendorFile("c1/v1/a.pdf")).rejects.toThrow(/המחיקה לא הצליחה/);
  });

  it("a deleted vendor's files go in one call; nothing to delete is no call", async () => {
    expect(await deleteVendorFiles([{ path: "c1/v1/a.pdf", name: "a" }, { path: "c1/v1/b.jpg", name: "b" }, { bogus: 1 }])).toBe(true);
    expect(calls).toEqual([["remove", "vendor-files", ["c1/v1/a.pdf", "c1/v1/b.jpg"]]]);
    expect(await deleteVendorFiles([])).toBe(false);
    expect(calls).toHaveLength(1);
  });
});
