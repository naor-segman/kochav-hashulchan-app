import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/**
 * A text field that keeps what is being typed to itself and hands it to the
 * event in one piece: after a pause in typing (400ms), when the field loses
 * focus, when the page is hidden, and when the field goes away.
 *
 * Why (192 CD-06): the event-site editor wrote the event on every keystroke —
 * a version bump, a JSON.stringify and localStorage write of the whole account
 * (~1.1MB on a big event with a hall sketch) and a re-render of the app, per
 * character. Measured on an iPhone-class CPU: 51–128ms a character, against
 * 11–17ms on a form that keeps its own state. Typing a paragraph lagged.
 *
 * Persistence itself is untouched (useEvents still writes every change it is
 * given); this only gives it fewer, whole changes.
 *
 * `as` is "input" or "textarea"; every other prop goes to the element, so a
 * <Field> label still pairs with it by id.
 */
export const COMMIT_MS = 400;

export default function DraftText({ as: Tag = "input", value, onCommit, delay = COMMIT_MS, onBlur, ...rest }) {
  const outside = value ?? "";
  const [draft, setDraft] = useState(outside);
  const [dirty, setDirty] = useState(false);
  // The value the event last gave us. When it changes from outside (another
  // tab, an undo) and nothing is being typed, the field follows it.
  const [seen, setSeen] = useState(outside);
  if (outside !== seen) {
    setSeen(outside);
    if (!dirty) setDraft(outside);
  }

  const pending = useRef(null);      // typed and not yet handed over, or null
  const timer = useRef(0);
  const commitRef = useRef(onCommit);
  useEffect(() => { commitRef.current = onCommit; });

  const flushRef = useRef(null);
  useEffect(() => {
    flushRef.current = (now = false) => {
      clearTimeout(timer.current);
      if (pending.current === null) return;
      const v = pending.current;
      pending.current = null;
      const commit = () => { setDirty(false); commitRef.current?.(v); };
      // The page is going away (reload, full navigation, tab closed). The
      // event reaches localStorage in useEvents' effect on [events], and a
      // plain setState here would schedule that render for after the unload,
      // i.e. never: the last words typed were lost (192 CD-06, verifier).
      // flushSync renders AND runs the passive effects of a sync update before
      // it returns, so the write happens inside this handler.
      if (now) flushSync(commit); else commit();
    };
  });

  // Hidden (tab switched, phone locked, app closed), the page unloading, and
  // unmounted (the host moved to another screen inside the pause): nothing
  // typed is left behind.
  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === "hidden") flushRef.current?.(true); };
    const onPageHide = () => flushRef.current?.(true);
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      flushRef.current?.();
    };
  }, []);

  return (
    <Tag
      {...rest}
      value={draft}
      onChange={e => {
        const v = e.target.value;
        setDraft(v);
        setDirty(true);
        pending.current = v;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => flushRef.current?.(), delay);
      }}
      onBlur={e => { flushRef.current?.(); onBlur?.(e); }}
    />
  );
}
