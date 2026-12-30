// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within, waitFor } from "../test/dom.js";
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
  const get = () => last.tasks;
  get.event = () => last;
  return get;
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

  it("a name typed in the open box is saved even without pressing 'הוספה' (review 8.12)", () => {
    const state = mount({ tasks: [] });
    fireEvent.click(screen.getByRole("button", { name: /משימה חדשה/ }));
    fireEvent.change(screen.getByLabelText(/מה צריך לעשות/), { target: { value: "לסגור צלם" } });
    fireEvent.click(screen.getByRole("button", { name: /שם חדש/ }));
    fireEvent.change(screen.getByLabelText("שם חדש"), { target: { value: "אמא" } });
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(state()[0].owner).toBe("אמא");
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

describe("TasksScreen — quick deadlines from the event date (170)", () => {
  it("'שבוע לפני' fills the date 7 calendar days before the event", () => {
    const state = mount({ date: "2099-03-30", tasks: [] });   // across the March DST change
    fireEvent.click(screen.getByRole("button", { name: /משימה חדשה/ }));
    fireEvent.change(screen.getByLabelText(/מה צריך לעשות/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "שבוע לפני" }));
    expect(screen.getByRole("button", { name: "שבוע לפני" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(state()[0].due).toBe("2099-03-23");
  });

  it("no event date — no quick buttons; a date already past is not offered", () => {
    mount({ tasks: [] });
    fireEvent.click(screen.getByRole("button", { name: /משימה חדשה/ }));
    expect(screen.queryByRole("group", { name: "תאריך מהיר לפי האירוע" })).toBeNull();
  });

  it("an event in 10 days offers the week and the day, not the month", () => {
    const d = new Date(); d.setDate(d.getDate() + 10);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    mount({ date: iso, tasks: [] });
    fireEvent.click(screen.getByRole("button", { name: /משימה חדשה/ }));
    const g = screen.getByRole("group", { name: "תאריך מהיר לפי האירוע" });
    expect(within(g).getAllByRole("button").map(b => b.textContent)).toEqual(["שבוע לפני", "יום לפני"]);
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

/* 192 DP-06: ✎ on a second task while the form was open re-filled the form
   ~2,000px up the page on a phone — nothing visible happened. */
describe("TasksScreen — every ✎ brings the form into view (192 DP-06)", () => {
  it("the second edit scrolls the form into view and focuses its title", () => {
    const scrolled = [];
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this); };
    try {
      mount({ tasks: [T("ראשונה"), T("שנייה")] });
      fireEvent.click(screen.getByRole("button", { name: "עריכת ראשונה" }));
      const before = scrolled.length;
      fireEvent.click(screen.getByRole("button", { name: "עריכת שנייה" }));
      expect(scrolled.length).toBe(before + 1);
      const title = screen.getByDisplayValue("שנייה");
      expect(scrolled.at(-1).contains(title)).toBe(true);
      expect(document.activeElement).toBe(title);
    } finally {
      Element.prototype.scrollIntoView = orig;
    }
  });
});

/* 195.6 (owner, 22.12): the host adds topics of their own, and every topic —
   the seven built-ins too — has a pencil on the LEFT of its name to rename or
   delete it. A deleted topic's tasks move to "כללי", which stays. */
describe("TasksScreen — the host's own topics (195.6)", () => {
  const picker = () => screen.getByRole("group", { name: "נושא" });

  it("'+ נושא חדש' in the picker adds the topic, picks it, and the task is saved under it", () => {
    const state = mount({ tasks: [] });
    fireEvent.click(screen.getByRole("button", { name: /משימה חדשה/ }));
    fireEvent.change(screen.getByLabelText(/מה צריך לעשות/), { target: { value: "להזמין מלון" } });
    fireEvent.click(within(picker()).getByRole("button", { name: /נושא חדש/ }));
    fireEvent.change(screen.getByLabelText("שם הנושא החדש"), { target: { value: "  ירח דבש " } });
    fireEvent.click(within(picker()).getByRole("button", { name: "הוספה" }));
    const custom = state.event().taskTopics.custom;
    expect(custom).toEqual([{ id: expect.stringMatching(/^t-/), label: "ירח דבש" }]);
    expect(within(picker()).getByRole("button", { name: "ירח דבש" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(state()[0].category).toBe(custom[0].id);
    fireEvent.click(screen.getByRole("button", { name: "לפי נושא" }));
    expect(headings()).toEqual(["ירח דבש"]);
  });

  it("a name already in use is refused, under the field", () => {
    mount({ tasks: [] });
    fireEvent.click(screen.getByRole("button", { name: /משימה חדשה/ }));
    fireEvent.click(within(picker()).getByRole("button", { name: /נושא חדש/ }));
    fireEvent.change(screen.getByLabelText("שם הנושא החדש"), { target: { value: "ספקים" } });
    fireEvent.click(within(picker()).getByRole("button", { name: "הוספה" }));
    expect(screen.getByRole("alert").textContent).toBe("כבר יש נושא בשם הזה");
  });

  it("every topic in the picker has its pencil, right after its name — but כללי, which is locked", () => {
    mount({ tasks: [] });
    fireEvent.click(screen.getByRole("button", { name: /משימה חדשה/ }));
    const names = ["אולם ומקום", "ספקים", "אורחים ואישורים", "הזמנות", "אישי וטקס", "יום האירוע"];
    for (const n of names) {
      const chip = within(picker()).getByRole("button", { name: n });
      expect(chip.nextElementSibling.getAttribute("aria-label")).toBe(`עריכת הנושא ${n}`);
    }
    // 195 q12 (owner, 29.12): no rename, no delete, no pencil at all.
    expect(within(picker()).getByRole("button", { name: "כללי" }).nextElementSibling).toBeNull();
    expect(screen.queryByRole("button", { name: "עריכת הנושא כללי" })).toBeNull();
  });

  it("the pencil renames a built-in — on every task under it", () => {
    const state = mount({ tasks: [T("לסגור אולם ותאריך")] });
    fireEvent.click(screen.getByRole("button", { name: "לפי נושא" }));
    fireEvent.click(screen.getByRole("button", { name: "עריכת הנושא אולם ומקום" }));
    fireEvent.change(screen.getByLabelText("שם הנושא"), { target: { value: "האולם שלנו" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    expect(state.event().taskTopics.labels).toEqual({ venue: "האולם שלנו" });
    expect(headings()).toEqual(["האולם שלנו"]);
  });

  it("deleting a topic moves its tasks to כללי; כללי has no pencil", async () => {
    const state = mount({ tasks: [T("a", { category: "vendors" }), T("b", { category: "vendors", status: "done" }), T("c", { category: "guests" })] });
    fireEvent.click(screen.getByRole("button", { name: "לפי נושא" }));
    expect(headings()).toEqual(["ספקים", "אורחים ואישורים"]);
    fireEvent.click(screen.getByRole("button", { name: "עריכת הנושא ספקים" }));
    fireEvent.click(screen.getByRole("button", { name: /מחיקה/ }));
    expect(screen.getByRole("alertdialog").textContent).toMatch(/2 המשימות שלו יעברו ל"כללי"/);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "מחקו" }));
    await waitFor(() => expect(state.event().taskTopics.hidden).toEqual(["vendors"]));
    expect(state().map(t => t.category)).toEqual(["general", "general", "guests"]);
    expect(headings()).toEqual(["אורחים ואישורים", "כללי"]);
    // Gone from the board's idle list and from the picker.
    expect(screen.queryByRole("button", { name: "עריכת הנושא ספקים" })).toBeNull();

    // כללי, now holding them, cannot be renamed or deleted — on the board too.
    expect(screen.queryByRole("button", { name: "עריכת הנושא כללי" })).toBeNull();
  });

  it("the board lists the topics with no open task, each with its pencil (כללי without), and adds new ones", () => {
    const state = mount({ tasks: [T("a", { category: "guests" })] });
    fireEvent.click(screen.getByRole("button", { name: "לפי נושא" }));
    const bar = screen.getByRole("group", { name: "נושאים" });
    expect(within(bar).getAllByRole("button", { name: /^עריכת הנושא/ })).toHaveLength(5);
    expect(within(bar).getByText("כללי")).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: /נושא חדש/ }));
    fireEvent.change(within(bar).getByLabelText("שם הנושא החדש"), { target: { value: "מסיבת רווקות" } });
    fireEvent.keyDown(within(bar).getByLabelText("שם הנושא החדש"), { key: "Enter" });
    expect(state.event().taskTopics.custom.map(c => c.label)).toEqual(["מסיבת רווקות"]);
    expect(within(bar).getByRole("button", { name: "עריכת הנושא מסיבת רווקות" })).toBeTruthy();
  });

  it("a task whose topic is gone shows under כללי", () => {
    mount({ tasks: [T("a", { category: "t-gone" })], taskTopics: { custom: [] } });
    fireEvent.click(screen.getByRole("button", { name: "לפי נושא" }));
    expect(headings()).toEqual(["כללי"]);
  });
});
