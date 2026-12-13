/* Seed localStorage in a harness so the seed survives the app's own first write.
 *
 * WHAT HAPPENED (sweep 13.12). On mount the app writes its own store — an
 * empty {"events":[]} when it found nothing. Since App.jsx left the entry chunk
 * (192 P-11) that mount can land AFTER the page's load event, so the shape
 * every harness used —
 *
 *     await page.goto(base + '/app');
 *     await page.evaluate(() => localStorage.setItem(KEY, seed));
 *
 * — could seed first and be wiped a moment later. Four harnesses failed on it
 * (announceNames, guestsBars, tables192, hallWhole). Worse are the ones that
 * did NOT fail: a tap-target or overflow pass that loses its seed walks empty
 * screens, finds nothing small on them, and prints a clean pass.
 *
 * seedAfterMount waits for the boot placeholder ([data-boot], index.html) to
 * leave, lets the mount's write land, writes the seed, and then READS IT BACK
 * after a beat. If the store no longer holds what was written it throws — a
 * harness that cannot prove its seed is there must not print a pass count.
 */

/**
 * @param {import('playwright').Page} page   already on a page of the app (e.g. /app)
 * @param {Record<string, unknown>} entries  localStorage key → value (objects are JSON-encoded)
 * @param {{ settleMs?: number }} [opts]
 */
export async function seedAfterMount(page, entries, { settleMs = 300 } = {}) {
  await waitForMount(page, { settleMs });
  const enc = Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  await page.evaluate((e) => { for (const [k, v] of Object.entries(e)) localStorage.setItem(k, v); }, enc);
  await page.waitForTimeout(settleMs);
  const lost = await page.evaluate((e) => Object.keys(e).filter(k => localStorage.getItem(k) !== e[k]), enc);
  if (lost.length) throw new Error(`seedAfterMount: the seed did not survive for ${lost.join(', ')} — something wrote over it`);
}

/** The boot placeholder has left and the mount's own first write has landed. */
export async function waitForMount(page, { settleMs = 300 } = {}) {
  await page.waitForFunction(() => !document.querySelector('[data-boot]'), null, { timeout: 30000 });
  await page.waitForTimeout(settleMs);
}

/**
 * After a navigation: is the seeded event still in the store? Call it on each
 * screen a pass measures, so a store wiped later in the run is a failure, not
 * a walk over empty screens.
 */
export async function assertEventSeeded(page, eventId, key = 'kochav_hashulchan_v1') {
  const ok = await page.evaluate(({ id, k }) => {
    try { return !!JSON.parse(localStorage.getItem(k) || '{}').events?.some(e => e.id === id); }
    catch { return false; }
  }, { id: eventId, k: key });
  if (!ok) throw new Error(`assertEventSeeded: event ${eventId} is no longer in ${key} at ${page.url()}`);
}

/**
 * For a harness that seeds with its own page.evaluate (several keys, values
 * built in the page): call waitForMount BEFORE that evaluate and this AFTER
 * it. It reads the keys, waits a beat and reads them again — a key that is
 * missing, or that something rewrote meanwhile, throws, as seedAfterMount
 * does. `keys` are the app's store keys the harness wrote (the guest bucket
 * by default; a signed-in harness passes its `::u_<id>` bucket too).
 *
 * @param {import('playwright').Page} page
 * @param {string[]} [keys]
 * @param {{ settleMs?: number }} [opts]
 */
export async function assertSeedHeld(page, keys = ['kochav_hashulchan_v1'], { settleMs = 300 } = {}) {
  const read = () => page.evaluate((ks) => ks.map(k => localStorage.getItem(k)), keys);
  const before = await read();
  const missing = keys.filter((_, i) => before[i] == null);
  if (missing.length) throw new Error(`assertSeedHeld: nothing seeded under ${missing.join(', ')}`);
  await page.waitForTimeout(settleMs);
  const after = await read();
  const lost = keys.filter((_, i) => after[i] !== before[i]);
  if (lost.length) throw new Error(`assertSeedHeld: the seed did not survive for ${lost.join(', ')} — something wrote over it`);
}
