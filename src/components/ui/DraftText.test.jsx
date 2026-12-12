// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { useEffect, useState } from "react";
import { render, fireEvent, cleanup, act } from "@testing-library/react";
import DraftText from "./DraftText.jsx";

afterEach(cleanup);

// The shape of useEvents: the text lands in state, and state reaches storage
// in an effect. Whatever is written by the time an unload handler returns is
// all that survives a reload.
function Host({ written }) {
  const [story, setStory] = useState("");
  useEffect(() => { written.push(story); }, [story, written]);
  return <DraftText aria-label="story" value={story} onCommit={setStory} />;
}

describe("DraftText (192 CD-06)", () => {
  it("commits once after the pause, not per key", async () => {
    const written = [];
    const { getByLabelText } = render(<Host written={written} />);
    const el = getByLabelText("story");
    fireEvent.change(el, { target: { value: "ש" } });
    fireEvent.change(el, { target: { value: "שלום" } });
    expect(written.at(-1)).toBe("");
    await act(() => new Promise(r => setTimeout(r, 450)));
    expect(written.at(-1)).toBe("שלום");
    expect(written.filter(v => v === "ש")).toHaveLength(0);
  });

  it("text typed inside the pause is WRITTEN before a pagehide handler returns (reload, full navigation)", () => {
    const written = [];
    const { getByLabelText } = render(<Host written={written} />);
    fireEvent.change(getByLabelText("story"), { target: { value: "שלום רב" } });
    // Not wrapped in act: the browser runs this and then unloads the page.
    window.dispatchEvent(new Event("pagehide"));
    expect(written.at(-1)).toBe("שלום רב");
  });

  it("the same when the page is hidden (phone locked, app switched)", () => {
    const written = [];
    const { getByLabelText } = render(<Host written={written} />);
    fireEvent.change(getByLabelText("story"), { target: { value: "להתראות" } });
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      expect(written.at(-1)).toBe("להתראות");
    } finally {
      delete document.visibilityState;
      if (desc) Object.defineProperty(Document.prototype, "visibilityState", desc);
    }
  });
});
