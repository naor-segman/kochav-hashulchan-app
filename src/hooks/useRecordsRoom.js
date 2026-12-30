import { useAuth } from "./useAuth.js";
import { usePackageRecords } from "./usePackageRecords.js";
import { recordAllowance, recordsCount, recordsRoom, FREE_RECORDS } from "../utils/packageRecords.js";

/**
 * How many NEW records this event can still take (owner, 30.12 — WORKPLAN 195
 * decision 27): the package's allowance (admin override → purchased → free
 * 100) less the records the list holds (every row, the declined included,
 * plus rows sent a message and since deleted — decision 27b).
 *
 *   room: Infinity → nothing to measure against: a paid package that names no
 *                    number, or the numbers are not known (loading, the read
 *                    failed). The server still refuses what does not fit
 *                    (20261230100400_records_block), and says so in Hebrew.
 *   room: 0        → full: a new record is blocked on every way in.
 *
 * A signed-in host's event that is not in the cloud yet is a new event — no
 * purchase can name it — so it is measured as free, the number the server
 * will hold it to when it is first saved.
 */
export function useRecordsRoom(ev) {
  const pkg = usePackageRecords(ev);
  const { user } = useAuth();
  const fresh = !pkg.ready && !!user && !!ev && !ev.cloudId;
  const known = pkg.ready || fresh;
  const allowance = pkg.ready ? recordAllowance(pkg) : fresh ? FREE_RECORDS : null;
  const used = recordsCount(ev?.guests, pkg.usedIds);
  const room = known ? recordsRoom(used, allowance) : Infinity;
  return {
    ready: known,
    plan: pkg.ready ? pkg.plan : fresh ? "free" : null,
    paid: pkg.paid ?? null,
    usedIds: pkg.usedIds || [],
    allowance,
    used,
    room,
    full: room === 0,
    over: !!allowance && used > allowance,
  };
}
