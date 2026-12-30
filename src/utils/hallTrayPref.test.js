// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readTrayCollapsed, writeTrayCollapsed, trayCollapsed } from "./hallTrayPref.js";

/* The hall tray open or closed (195 round 3, owner 30.12): the last choice
 * on this device, except while the map has no table on it. */

beforeEach(() => localStorage.clear());

describe("hallTrayPref", () => {
  it("never chosen → null; a choice reads back", () => {
    expect(readTrayCollapsed()).toBeNull();
    writeTrayCollapsed(true);
    expect(readTrayCollapsed()).toBe(true);
    writeTrayCollapsed(false);
    expect(readTrayCollapsed()).toBe(false);
  });
  it("garbage in storage reads as never chosen", () => {
    localStorage.setItem("unica_hall_tray_v1", "{x");
    expect(readTrayCollapsed()).toBeNull();
  });
  it("storage that throws: no error, read as never chosen", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try {
      expect(readTrayCollapsed()).toBeNull();
      expect(() => writeTrayCollapsed(true)).not.toThrow();
    } finally { get.mockRestore(); set.mockRestore(); }
  });
  it("open while the map is empty and nothing was chosen here — even if closed last time", () => {
    expect(trayCollapsed({ waiting: 30, onMap: 0, choice: true, chosenHere: false })).toBe(false);
    expect(trayCollapsed({ waiting: 30, onMap: 0, choice: true, chosenHere: true })).toBe(true);
  });
  it("with tables on the map: the last choice, open when there is none", () => {
    expect(trayCollapsed({ waiting: 5, onMap: 3, choice: true, chosenHere: false })).toBe(true);
    expect(trayCollapsed({ waiting: 5, onMap: 3, choice: false, chosenHere: false })).toBe(false);
    expect(trayCollapsed({ waiting: 5, onMap: 3, choice: null, chosenHere: false })).toBe(false);
  });
  it("nothing waiting → never closed", () => {
    expect(trayCollapsed({ waiting: 0, onMap: 3, choice: true, chosenHere: true })).toBe(false);
  });
});
