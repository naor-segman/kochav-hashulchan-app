import { describe, it, expect } from "vitest";
import { timelineGroups, categoryGroups, ownerNames, daysBetween } from "./taskGroups.js";
import { taskCategory } from "../data/taskTemplates.js";

const T = (id, o = {}) => ({ id, title: id, status: "todo", priority: "normal", due: "", ...o });
const keys = gs => gs.map(g => g.key);
const ids = g => g.list.map(t => t.id);

describe("daysBetween", () => {
  it("counts calendar days across the Israeli DST change", () => {
    expect(daysBetween("2027-03-20", "2027-03-30")).toBe(10);
    expect(daysBetween("2027-10-25", "2027-11-04")).toBe(10);
  });
});

describe("timelineGroups — counted back from the event (170)", () => {
  const EVENT = "2027-06-10", TODAY = "2026-12-08";
  it("puts each task in its bucket by days before the event", () => {
    const gs = timelineGroups([
      T("venue", { due: "2026-12-10" }),   // 182 days — just under half a year
      T("photo", { due: "2027-01-11" }),   // 150
      T("list",  { due: "2027-04-01" }),   // 70
      T("count", { due: "2027-05-31" }),   // 10
      T("seat",  { due: "2027-06-03" }),   // 7
      T("day",   { due: "2027-06-10" }),
      T("thanks",{ due: "2027-06-20" }),
      T("far",   { due: "2026-12-20", title: "x" }), // 172
      T("free"),
    ], EVENT, TODAY);
    expect(keys(gs)).toEqual(["q", "m", "month", "week", "day", "after", "none"]);
    expect(ids(gs[0])).toEqual(["venue", "far", "photo"]);
  });

  it("the edges: 365/366 and 30/31 and 7/8 days", () => {
    const gs = timelineGroups([
      T("a", { due: "2026-06-09" }), T("b", { due: "2026-06-10" }),
      T("c", { due: "2027-05-10" }), T("d", { due: "2027-05-11" }),
      T("e", { due: "2027-06-02" }), T("f", { due: "2027-06-03" }),
    ], EVENT, "2026-01-01");
    const where = id => gs.find(g => g.list.some(t => t.id === id)).key;
    expect([where("a"), where("b"), where("c"), where("d"), where("e"), where("f")])
      .toEqual(["year", "half", "m", "month", "month", "week"]);
  });

  it("overdue first, done nowhere, undated last", () => {
    const gs = timelineGroups([
      T("late", { due: "2026-12-01" }), T("gone", { due: "2026-11-01", status: "done" }), T("u"),
      T("ok", { due: "2027-06-09" }),
    ], EVENT, TODAY);
    expect(keys(gs)).toEqual(["late", "week", "none"]);
    expect(gs.flatMap(g => g.list).some(t => t.id === "gone")).toBe(false);
  });

  it("same day: high priority first", () => {
    const [g] = timelineGroups([T("n", { due: "2027-06-09" }), T("h", { due: "2027-06-09", priority: "high" })], EVENT, TODAY);
    expect(ids(g)).toEqual(["h", "n"]);
  });

  it("with no event date, groups by calendar month", () => {
    const gs = timelineGroups([T("a", { due: "2027-02-14" }), T("b", { due: "2027-01-03" }), T("c")], "", TODAY);
    expect(gs.map(g => g.label)).toEqual(["ינואר 2027", "פברואר 2027", "בלי תאריך"]);
  });
});

describe("categoryGroups and taskCategory", () => {
  it("a starter task with no category field is found by its title", () => {
    expect(taskCategory({ title: "לחתום עם צלם" })).toBe("vendors");
    expect(taskCategory({ title: "משהו שלי" })).toBe("general");
    expect(taskCategory({ title: "לחתום עם צלם", category: "day" })).toBe("day");
    expect(taskCategory({ title: "x", category: "nonsense" })).toBe("general");
  });
  it("groups open tasks in the fixed category order", () => {
    const gs = categoryGroups([T("a", { category: "guests" }), T("b", { title: "לסגור אולם ותאריך" }), T("c", { category: "guests", status: "done" })]);
    expect(keys(gs)).toEqual(["venue", "guests"]);
    expect(ids(gs[1])).toEqual(["a"]);
  });
});

describe("ownerNames", () => {
  it("אני first, then names already used, once each, trimmed", () => {
    expect(ownerNames([T("a", { owner: " נועה " }), T("b", { owner: "אמא" }), T("c", { owner: "נועה" }), T("d", { owner: "אני" }), T("e")]))
      .toEqual(["אני", "נועה", "אמא"]);
  });
});
