import { useState } from "react";
import { useLocation } from "react-router-dom";
import SiteNoticeBar from "./SiteNoticeBar.jsx";
import { useSiteNotice } from "../../hooks/useSiteNotice.js";
import { isDismissed, dismissNotice, noticeShowsOn } from "../../utils/siteNotice.js";

/**
 * Where the notice is mounted: once, in App.jsx, above the route table — so
 * the landing page, sign-in, pricing, the service pages and every signed-in
 * screen get it. Never on /admin (the panel has its own preview of it), on
 * the event-day door or on the host's guest previews (noticeShowsOn), and
 * never in GuestApp: guest pages keep the host's own theme (a decision
 * already made).
 */
export default function SiteNoticeGate() {
  const { pathname } = useLocation();
  if (!noticeShowsOn(pathname)) return null;
  return <LiveNotice />;
}

function LiveNotice() {
  const notice = useSiteNotice();
  const [closed, setClosed] = useState(null);
  if (!notice || closed === notice.version || isDismissed(notice)) return null;
  return (
    <SiteNoticeBar notice={notice} onDismiss={(n) => { dismissNotice(n); setClosed(n.version); }} />
  );
}
