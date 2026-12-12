/**
 * The Excel library, loaded when a host first asks for a spreadsheet — and a
 * sentence for when it cannot be (192, PWA-05).
 *
 * `xlsx` (425 kB) is left out of the offline cache on purpose, so at a venue
 * with no signal, or after a deploy replaced the chunk the open page still
 * names, `import("xlsx")` fails. Every caller awaited it bare: the tap threw
 * "Cannot read properties of undefined (reading 'utils')" (the app's update
 * handler can make the import resolve to nothing), the page reloaded, and the
 * host got no file and no word about why.
 */
export async function loadXlsx() {
  const mod = await import("xlsx");
  if (!mod?.utils) throw new Error("xlsx did not load");
  return mod;
}

/** What to tell the host when loadXlsx failed. */
export function xlsxLoadMessage() {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return offline
    ? "קובצי אקסל צריכים חיבור לאינטרנט — נסו שוב כשיש קליטה."
    : "לא הצלחנו לטעון את האקסל. רעננו את הדף ונסו שוב.";
}
