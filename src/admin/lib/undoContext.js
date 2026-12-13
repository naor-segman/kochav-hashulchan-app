import { createContext, useContext } from "react";

/* The undo toast's channel (spec §6.4 tiers 0 and 1). UndoProvider (in
   components/UndoToast.jsx) owns the one toast; a screen calls
     const showUndo = useUndo();
     showUndo({ message: "החבילה ניתנה", undo: async () => …, onUndone: reload });
   `undo` is whatever reverses THIS action — admin_undo(audit_id) for the
   actions the server can undo, admin_revoke_package for a grant. */
export const UndoContext = createContext(() => {});

export function useUndo() {
  return useContext(UndoContext);
}

/** Tier 0 shows the toast 8 s, tier 1 10 s (spec §6.4). */
export const UNDO_MS = { tier0: 8_000, tier1: 10_000 };
