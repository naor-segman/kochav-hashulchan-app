import { useState } from "react";
import { useDeferredSelect } from "./useDeferredSelect.js";

/**
 * The seating screen's "which table" <select>, committing on a deliberate
 * choice only — see useDeferredSelect (AX2). `onCommit(value, element)` is
 * called once per real change; everything else is passed to the <select>.
 * `data-seat-select` marks it for refocusAfterRemoval.
 *
 * `options` (a function) is the long list, built only once the select is
 * touched — focus, a press, a key (192 P-01). Every waiting guest and every
 * seated guest in an open card has one of these, and each listed every table
 * with its live count: 39,109 <option> elements on a 1,000-row event, rebuilt
 * on every seat change. `children` are the options it always has (the
 * placeholder, the current table). A press arms it before the browser opens
 * the list: React commits a discrete event's update before the event's default
 * action runs. Once armed it stays armed — dropping the options on blur could
 * race a phone's picker, which reports its choice after the select blurs —
 * and every press rebuilds the list, so the counts in it are the ones of the
 * moment it is opened even when its card has not re-rendered since.
 */
export default function SeatSelect({ value, onCommit, children, options, onFocus, onPointerDown, onMouseDown, onTouchStart, onKeyDown, ...rest }) {
  const deferred = useDeferredSelect(value, onCommit);
  const [armed, setArmed] = useState(0);
  const arm = () => { if (options) setArmed(n => n + 1); };
  const withArm = (handler) => (e) => { arm(); handler?.(e); };
  return (
    <select
      {...rest}
      value={deferred.value}
      onChange={deferred.onChange}
      onBlur={deferred.onBlur}
      onKeyDown={(e) => { arm(); deferred.onKeyDown(e); onKeyDown?.(e); }}
      onFocus={withArm(onFocus)}
      onPointerDown={withArm(onPointerDown)}
      onMouseDown={withArm(onMouseDown)}
      onTouchStart={withArm(onTouchStart)}
      data-seat-select=""
    >
      {children}
      {armed > 0 && options ? options() : null}
    </select>
  );
}
