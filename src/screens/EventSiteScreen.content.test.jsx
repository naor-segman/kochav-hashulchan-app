// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../test/dom.js";
import EventSiteScreen from "./EventSiteScreen.jsx";
import { defaultEventSite } from "../data/eventSiteTemplates.js";

/* 192 SI-10, SI-19: what the host typed reaches the guest as the host meant
 * it — an empty step is not a lone "•", a Waze link with no scheme opens
 * Waze. */
const renderSite = (patch) => {
  const base = defaultEventSite("חתונה");
  const site = { ...base, enabled: true, ...patch, sections: { ...base.sections, ...(patch.sections || {}) } };
  render(
    <MemoryRouter>
      <EventSiteScreen localEvent={{ name: "החתונה", type: "חתונה", date: "2027-06-10",
        venue: "אולמי הגן", brideName: "דנה", groomName: "יוסי", eventSite: site, tokens: {} }} />
    </MemoryRouter>
  );
};

describe("event site — what the host typed (192)", () => {
  it("SI-10: a schedule step left empty is not drawn", () => {
    renderSite({ schedule: [
      { id: "1", time: "18:00", title: "קבלת פנים", icon: "🥂" },
      { id: "2", time: "", title: "", icon: "•" },
    ] });
    const items = [...document.querySelectorAll("ol li")].map(li => li.textContent.trim());
    expect(items).toEqual(["18:00קבלת פנים"]);
  });
  it("SI-10: a shuttle with neither place nor time is not drawn, nor its section", () => {
    renderSite({ shuttles: [{ id: "s1", direction: "הלוך", place: "", time: "" }], sections: { shuttles: true } });
    expect(screen.queryByRole("heading", { name: "הסעות" })).toBeNull();
  });
  it("SI-19: a Waze link pasted without https:// opens Waze", () => {
    renderSite({ wazeUrl: "waze.com/ul?q=abc" });
    expect(screen.getByRole("link", { name: /Waze/ }).getAttribute("href")).toBe("https://waze.com/ul?q=abc");
  });
});
