/* Which of an event's pages guests can open — "site:1,saveTheDate:0,…" — as
 * kept beside the sync base (107, 31.12). Its own file because both
 * syncBase.js and normalizeEvent write it, and the first imports the second. */
export const publishedString = (ev) => [["site", ev?.eventSite?.enabled],
  ...Object.entries(ev?.announcements ?? {}).map(([k, a]) => [k, a?.enabled])]
  .map(([k, on]) => `${k}:${on === true ? 1 : 0}`).join(",");
