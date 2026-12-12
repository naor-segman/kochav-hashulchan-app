// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen } from "../../test/dom.js";
import { DndContext } from "@dnd-kit/core";
import WaitingList from "./WaitingList.jsx";

/* 192 SEAT-02 / SEAT-03 / P-01: a page of waiting rows in the page's own
 * scroll, each with a picker whose table list is built when it is touched. */
const guests = Array.from({ length: 30 }, (_, i) => ({ id: "g" + i, name: "אורח " + String(i).padStart(2, "0"), side: i < 20 ? "bride" : "groom", count: 1 }));
const tables = Array.from({ length: 40 }, (_, i) => ({ id: "t" + i, name: "שולחן " + (i + 1), capacity: 10 }));
const seats = new Map(tables.map(t => [t.id, 3]));

const mount = (props = {}) => render(
  <DndContext>
    <WaitingList unassigned={guests} tablesShown={tables} seatsByTable={seats} sideLabel={s => (s === "bride" ? "צד דנה" : "צד יוסי")} onSeat={() => {}} {...props} />
  </DndContext>,
);

describe("WaitingList", () => {
  it("shows a page of rows and a button for the next page", () => {
    const { container } = mount();
    expect(container.querySelectorAll("select")).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: /הציגו עוד 12 \(מוצגים 12 מתוך 30\)/ }));
    expect(container.querySelectorAll("select")).toHaveLength(24);
    fireEvent.click(screen.getByRole("button", { name: /הציגו עוד 6/ }));
    expect(container.querySelectorAll("select")).toHaveLength(30);
    expect(screen.queryByRole("button", { name: /הציגו עוד/ })).toBeNull();
  });

  it("a smaller page on a phone", () => {
    const { container } = mount({ pageSize: 8 });
    expect(container.querySelectorAll("select")).toHaveLength(8);
  });

  it("the side count is over the whole list, not the page", () => {
    const { container } = mount({ pageSize: 8 });
    expect(container.textContent).toMatch(/צד דנה20/);
  });

  it("a picker lists the tables only once touched, one text node per option", () => {
    const { container } = mount();
    const sel = container.querySelector("select");
    expect(sel.querySelectorAll("option")).toHaveLength(1);           // the placeholder
    expect(container.querySelectorAll("option")).toHaveLength(12);   // 12 rows × 1, not 12 × 41
    fireEvent.focus(sel);
    const opts = sel.querySelectorAll("option");
    expect(opts).toHaveLength(41);
    expect(opts[1].childNodes).toHaveLength(1);
    expect(opts[1].textContent).toBe("שולחן 1 (3 מתוך 10)");
  });

  it("a choice seats the guest", () => {
    const onSeat = vi.fn();
    const { container } = mount({ onSeat });
    const sel = container.querySelector("select");
    fireEvent.focus(sel);
    fireEvent.change(sel, { target: { value: "t5" } });
    expect(onSeat).toHaveBeenCalledWith(expect.objectContaining({ id: "g0" }), "t5", sel);
  });
});
