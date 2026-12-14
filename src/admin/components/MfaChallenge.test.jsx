// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";
import { LOST_DEVICE, MFA_MESSAGES } from "../lib/adminMfa.js";

vi.mock("../../lib/supabase.js", () => ({ supabase: null }));
const { default: MfaChallenge } = await import("./MfaChallenge.jsx");

/* The code after the password (176, spec night2 §5.2). */
const client = (factors) => {
  const verify = vi.fn(async ({ code }) => (code === "123456" ? { data: {}, error: null } : { data: null, error: { code: "mfa_verification_failed" } }));
  return { verify, auth: { mfa: { listFactors: async () => ({ data: { all: factors, totp: factors }, error: null }), challengeAndVerify: verify } } };
};
const F = (id, n) => ({ id, status: "verified", friendly_name: n });

describe("MfaChallenge", () => {
  it("one device: no choice; six digits submit by themselves; a right code calls onDone", async () => {
    const c = client([F("a", "מכשיר 1")]);
    const onDone = vi.fn();
    render(<MfaChallenge client={c} onDone={onDone} onSignOut={vi.fn()} />);
    expect(screen.getByText("הקלידו את הקוד מאפליקציית האימות")).toBeTruthy();
    const input = await screen.findByLabelText("הקוד מהאפליקציה");
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.change(input, { target: { value: "123456" } });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(c.verify).toHaveBeenCalledWith({ factorId: "a", code: "123456" });
  });
  it("two devices: a choice by name, and the chosen one is challenged", async () => {
    const c = client([F("a", "טלפון"), F("b", "מחשב")]);
    render(<MfaChallenge client={c} onDone={vi.fn()} onSignOut={vi.fn()} />);
    fireEvent.click(await screen.findByLabelText("מחשב"));
    fireEvent.change(screen.getByLabelText("הקוד מהאפליקציה"), { target: { value: "123456" } });
    await waitFor(() => expect(c.verify).toHaveBeenCalledWith({ factorId: "b", code: "123456" }));
  });
  it("a wrong code says so; onDone is not called", async () => {
    const onDone = vi.fn();
    render(<MfaChallenge client={client([F("a", "x")])} onDone={onDone} onSignOut={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("הקוד מהאפליקציה"), { target: { value: "000000" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(MFA_MESSAGES.badCode);
    expect(onDone).not.toHaveBeenCalled();
  });
  it("'יציאה' and 'איבדתם את המכשיר?' (the two lines, inline)", async () => {
    const onSignOut = vi.fn();
    render(<MfaChallenge client={client([F("a", "x")])} onDone={vi.fn()} onSignOut={onSignOut} />);
    fireEvent.click(screen.getByRole("button", { name: "איבדתם את המכשיר?" }));
    for (const l of LOST_DEVICE) expect(screen.getByText(l)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "יציאה" }));
    expect(onSignOut).toHaveBeenCalled();
  });
});
