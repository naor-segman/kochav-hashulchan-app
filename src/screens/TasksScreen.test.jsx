// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within } from "../test/dom.js";
import TasksScreen from "./TasksScreen.jsx";

/* 170 (owner, 7.12): tasks by time before the event or by topic, and
   "באחריות" with names that are kept and picked with one tap. */

const T = (id, o = {}) => ({ id, title: id, status: "todo", priority: "normal", due: "", note: "", ...o });

function Harness({ ev0, onState }) {
  const [ev, setEv] = useState(ev0);
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <TasksScreen activeEvent={ev} patchEvent={patchEvent} showToast={vi.fn()} />;
}
const mount = ev0 => {
  let last = ev0;
  render(<Harness ev0={{ id: "e1", type: "חתונה", ...ev0 }} onState={s => { last = s; }} />);
  return () => last.tasks;
};
const headings = () => screen.queryAllByRole("heading", { level: 3 }).map(h => h.firstChild.textContent.trim());

beforeEach(() => { try { localStorage.clear(); } catch { /* jsdom */ } });

describe("TasksScreen — views (170)", () => {
  const ev = { date: "2099-06-10", tasks: [
    T("לסגור אולם ותאריך", { due: "2099-01-01" }),         // 160 days → 3 עד 6
    T("seat", { due: "2099-06-05", category: "guests" }),   // 5 days → השבוע האחרון
    T("free"),
    T("old", { status: "done" }),
  ] };

  it("opens on the timeline, counted back from the event, done folded away", () => {
    mount(ev);
    expect(headings()).toEqual(["3 עד 6 חודשים לפני", "השבוע האחרון", "בלי תאריך"]);
    expect(screen.queryByText("old")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^הושלמו \(1\)/ }));
    expect(screen.getByText("old")).toBeTruthy();
  });

  it("by topic: a starter task with no category is found by its title", () => {
    mount(ev);
    fireEvent.click(screen.getByRole("button", { name: "לפי נושא" }));
    expect(headings()).toEqual(["אולם ומקום", "אורחים ואישורים", "כללי"]);
  });

  it("the status board is still there, and the chosen view is remembered", () => {
    mount(ev);
    fireEvent.click(screen.getByRole("button", { name: "לפי סטטוס" }));
    expect(document.querySelectorAll('[data-state]')).toHaveLength(3);
    expect(localStorage.getItem("tasks_view")).toBe("status");
  });
});

describe("TasksScreen — באחריות (170)", () => {
  it("a new name is saved on the task and offered as a chip next time", () => {
    const state = mount({ tasks: [] });
    fireEvent.click(screen.getByRole("button", { name: /משימה חדשה/ }));
    fireEvent.change(screen.getByLabelText(/מה צריך לעשות/), { target: { value: "לסגור צלם" } });
    fireEvent.click(screen.getByRole("button", { name: /שם חדש/ }));
    fireEvent.change(screen.getByLabelText("שם חדש"), { target: { value: "  נועה " } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(state()[0]).toMatchObject({ title: "לסגור צלם", owner: "נועה", category: "general" });
    expect(screen.getByText("באחריות: נועה")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /משימה חדשה/ }));
    const group = screen.getByRole("group", { name: "באחריות" });
    fireEvent.change(screen.getByLabelText(/מה צריך לעשות/), { target: { value: "לסגור DJ" } });
    fireEvent.click(within(group).getByRole("button", { name: "נועה" }));
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(state()[1]).toMatchObject({ title: "לסגור DJ", owner: "נועה" });
  });

  it("a second tap on the chosen name clears it", () => {
    const state = mount({ tasks: [T("a", { owner: "אמא" })] });
    fireEvent.click(screen.getByRole("button", { name: "עריכת a" }));
    const group = screen.getByRole("group", { name: "באחריות" });
    expect(within(group).getByRole("button", { name: "אמא" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(group).getByRole("button", { name: "אמא" }));
    fireEvent.click(screen.getByRole("button", { name: "שמרו" }));
    expect(state()[0].owner).toBe("");
  });

  it("filters the list by who is responsible", () => {
    mount({ tasks: [T("a", { owner: "אמא" }), T("b", { owner: "נועה" }), T("c")] });
    const filter = screen.getByRole("group", { name: "סינון לפי אחראי" });
    fireEvent.click(within(filter).getByRole("button", { name: "נועה" }));
    expect(screen.queryByText("a")).toBeNull();
    expect(screen.getByText("b")).toBeTruthy();
    fireEvent.click(within(filter).getByRole("button", { name: "כולם" }));
    expect(screen.getByText("a")).toBeTruthy();
  });
});

describe("TasksScreen — starter list carries its topic", () => {
  it("loaded tasks have a category and an empty owner", () => {
    const state = mount({ tasks: [] });
    fireEvent.click(screen.getByRole("button", { name: /רשימת התחלה/ }));
    const photo = state().find(t => t.title === "לחתום עם צלם");
    expect(photo).toMatchObject({ category: "vendors", owner: "" });
  });
});
