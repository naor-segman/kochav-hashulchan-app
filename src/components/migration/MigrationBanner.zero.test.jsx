// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render } from "../../test/dom.js";
import MigrationBanner from "./MigrationBanner.jsx";
import { MIGRATION_STATUS } from "../../hooks/useMigration.js";

/* 192 ACC-11 — after a signup carried the draft in, the dashboard read
 * "נמצאו אירועים מקומיים במכשיר הזה | נמצא 0 אירועים מקומיים — ניתן לייבא",
 * with both events already in the cloud. */
const idle = (unsyncedCount) => ({
  status: MIGRATION_STATUS.IDLE, progress: { done: 0, total: 0 }, error: null,
  migrate: vi.fn(), dismiss: vi.fn(), unsyncedCount, draftNames: [],
});

describe("the import offer with nothing to import (192 ACC-11)", () => {
  it("renders nothing for zero", () => {
    const { container } = render(<MigrationBanner migration={idle(0)} />);
    expect(container.textContent).toBe("");
  });
  it("still offers one when there is one", () => {
    const { container } = render(<MigrationBanner migration={idle(1)} />);
    expect(container.textContent).toMatch(/אירוע מקומי אחד/);
  });
});
