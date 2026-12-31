/** After an answer: back to the line to write in, only if the focus never left. */
export function backToInput(inputRef) {
  const input = inputRef.current;
  const at = document.activeElement;
  if (!input || (at && at !== document.body && !input.closest("dialog")?.contains(at))) return;
  if (at === document.body && window.matchMedia?.("(pointer: coarse)").matches) return;
  input.focus({ preventScroll: true });
}
