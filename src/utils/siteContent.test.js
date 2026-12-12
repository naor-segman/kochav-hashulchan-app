import { describe, it, expect } from "vitest";
import { scheduleShown, shuttlesShown, faqShown, externalUrl } from "./siteContent.js";

describe("siteContent (192)", () => {
  it("SI-10: an empty schedule step is not shown; a time or a title is enough", () => {
    const s = [
      { id: "1", time: "18:00", title: "קבלת פנים", icon: "🥂" },
      { id: "2", time: "", title: "", icon: "•" },
      { id: "3", time: "", title: "ריקודים", icon: "•" },
      { id: "4", time: "21:00", title: " ", icon: "•" },
      null,
    ];
    expect(scheduleShown(s).map(x => x.id)).toEqual(["1", "3", "4"]);
    expect(scheduleShown(undefined)).toEqual([]);
  });
  it("SI-10: a shuttle with neither place nor time is not shown", () => {
    expect(shuttlesShown([{ id: "a", place: "", time: "" }, { id: "b", place: "נס ציונה", time: "" }, { id: "c", time: "17:00" }]).map(x => x.id))
      .toEqual(["b", "c"]);
  });
  it("SI-09: only answered questions are shown", () => {
    expect(faqShown([{ q: "חניה?", a: "" }, { q: "כשרות?", a: "כן" }, { q: "", a: "x" }]).length).toBe(1);
  });
  it("SI-19: a Waze link without a scheme opens Waze, not a relative 404", () => {
    expect(externalUrl("waze.com/ul?q=%D7%90")).toBe("https://waze.com/ul?q=%D7%90");
    expect(externalUrl("https://waze.com/ul?q=x")).toBe("https://waze.com/ul?q=x");
    expect(externalUrl("HTTP://waze.com/x")).toBe("HTTP://waze.com/x");
    expect(externalUrl("  www.waze.com/ul  ")).toBe("https://www.waze.com/ul");
    expect(externalUrl("waze.com:443/ul")).toBe("https://waze.com:443/ul");
    expect(externalUrl("")).toBe("");
    expect(externalUrl("javascript:alert(1)")).toBe("");
    expect(externalUrl("tel:0521234567")).toBe("");
  });
});
