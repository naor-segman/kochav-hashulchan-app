// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, waitFor } from "../../test/dom.js";
import EmbeddedPhotoSweep from "./EmbeddedPhotoSweep.jsx";
import { embeddedPhotos, replacePhoto, dataUrlToBlob } from "../../utils/embeddedPhotos.js";

/* 192 SI-07: photos added without an account, or whose upload failed, stayed
 * inside the event as base64 and rode along on every sync — 700KB–2.2MB for a
 * one-character edit. Once the event has a cloud row they are uploaded once
 * and replaced by their URL. */
const D = (n) => `data:image/webp;base64,${btoa("photo-" + n)}`;
const EV = {
  id: "e1", cloudId: "c1",
  eventSite: { coverPhoto: D(0), gallery: [D(1), "https://cdn/x.webp", D(2)] },
  announcements: { saveTheDate: { photo: D(3) }, invitation: { photo: null } },
  cardDesign: { logo: D(4) },
};

describe("embeddedPhotos / replacePhoto / dataUrlToBlob", () => {
  it("finds every embedded photo once, and replaces only where it still is", () => {
    expect(embeddedPhotos(EV)).toHaveLength(5);
    const next = replacePhoto(EV, D(1), "https://cdn/1.webp");
    expect(next.eventSite.gallery).toEqual(["https://cdn/1.webp", "https://cdn/x.webp", D(2)]);
    expect(next.eventSite.coverPhoto).toBe(D(0));
    expect(replacePhoto(EV, "data:image/webp;base64,bm9uZQ==", "u")).toBe(EV);
  });
  it("decodes the bytes and the extension", async () => {
    const { blob, ext } = dataUrlToBlob(D(7));
    expect(ext).toBe("webp");
    expect(await blob.text()).toBe("photo-7");
    expect(dataUrlToBlob("data:image/jpeg;base64,eA==").ext).toBe("jpg");
    expect(dataUrlToBlob("https://x")).toBeNull();
  });
});

function Host({ ev0, upload, onState }) {
  const [ev, setEv] = useState(ev0);
  const patchEvent = (fn) => setEv(prev => { const n = fn(prev); onState(n); return n; });
  return <EmbeddedPhotoSweep ev={ev} patchEvent={patchEvent} upload={upload} />;
}

describe("EmbeddedPhotoSweep", () => {
  it("uploads each embedded photo once the event has a cloud row; none is left in the event", async () => {
    let last = EV;
    const upload = vi.fn(async (cloudId, blob, ext) => `https://cdn/${cloudId}/${await blob.text()}.${ext}`);
    render(<Host ev0={EV} upload={upload} onState={s => { last = s; }} />);
    await waitFor(() => expect(embeddedPhotos(last)).toHaveLength(0));
    expect(upload).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(last)).not.toContain("data:image");
    expect(last.cardDesign.logo).toBe("https://cdn/c1/photo-4.webp");
  });
  it("does nothing for an event without a cloud row (guest mode)", async () => {
    const upload = vi.fn();
    render(<Host ev0={{ ...EV, cloudId: null }} upload={upload} onState={() => {}} />);
    await new Promise(r => setTimeout(r, 20));
    expect(upload).not.toHaveBeenCalled();
  });
  it("a failed upload leaves the photo as it is", async () => {
    let last = null;
    const ev = { id: "e2", cloudId: "c2", eventSite: { coverPhoto: D(9), gallery: [] } };
    const upload = vi.fn(async () => { throw new Error("bucket refused"); });
    render(<Host ev0={ev} upload={upload} onState={s => { last = s; }} />);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    expect(last).toBeNull();
  });
});

describe("wired around the event's screens", () => {
  it("App mounts it with the active event", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("src/App.jsx", "utf8")).toMatch(/<EmbeddedPhotoSweep ev=\{activeEvent\} patchEvent=\{patchEvent\} \/>/);
  });
});
