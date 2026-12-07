import { useCallback, useState } from "react";
import { useAuth } from "../../hooks/useAuth.js";
import ShareGateDialog from "./ShareGate.jsx";

export function useShareGate() {
  const { user } = useAuth();
  const [pending, setPending] = useState(null);

  /**
   * guard(what, run) — runs `run` when there is an account, otherwise explains.
   * Returns true when the action went ahead, so callers can branch if needed.
   */
  const guard = useCallback((what, run) => {
    if (user) { run?.(); return true; }
    setPending({ what });
    return false;
  }, [user]);

  /**
   * copyGuard(what) — an onCopy handler for a field that SHOWS the link.
   * The "העתיקו" button went through guard(); selecting the address in the
   * field and copying it by hand did not, so a guest-mode host copied a link
   * that resolves to nothing and never saw why (owner, 7.12 — 149). Ctrl+C,
   * the context menu and a phone's long-press all fire `copy`.
   */
  const copyGuard = useCallback((what) => (e) => {
    if (user) return;
    e.preventDefault();
    setPending({ what });
  }, [user]);

  const close = useCallback(() => setPending(null), []);

  const gate = pending
    ? <ShareGateDialog what={pending.what} onClose={close} />
    : null;

  return { guard, copyGuard, gate, isGuest: !user };
}
