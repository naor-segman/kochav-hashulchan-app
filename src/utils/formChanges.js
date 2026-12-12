/* Only what the host changed on a form that was seeded from the event
 * (11.12, owner: "one name on the computer, another on the phone"). The setup
 * form used to be written back WHOLE, so a value the host never touched — the
 * name, renamed meanwhile on the other device — went back out as a fresh local
 * edit and reverted that rename in the cloud. A field the host did not touch
 * is not sent at all now. Objects compare by value. */
export function changedFields(form, initial) {
  const out = {};
  for (const k of Object.keys(form)) {
    const a = form[k], b = initial ? initial[k] : undefined;
    const same = (a && typeof a === "object") ? JSON.stringify(a) === JSON.stringify(b) : a === b;
    if (!same) out[k] = a;
  }
  return out;
}
