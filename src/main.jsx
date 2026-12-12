import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './styles/global.css'
import Root from './Root.jsx'
import { firstScreenReady } from './firstScreen.js'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import ScrollToTop from './components/layout/ScrollToTop.jsx'
import { SampleLinkGuard } from './components/guest/SampleDemo.jsx'
import ConsentBanner from './components/consent/ConsentBanner.jsx'
import { installGlobalErrorReporting } from "./utils/errorReport.js";
import { initAnalytics } from "./lib/analytics.js";

// Anything that never reaches a React boundary — a listener that throws, an
// unawaited rejection, a lazy chunk that 404s after a deploy.
installGlobalErrorReporting();

// Dark until VITE_GA_ID exists AND this browser has said yes to the
// cookie question (ConsentBanner): no key or no yes — no load, no requests.
initAnalytics();

/* The first render waits until the address's app and first screen are loaded
 * (192 r3): their chunks left with the entry (index.html, routeChunks.js), and
 * rendering before they are evaluated commits a Suspense fallback that React
 * then keeps up for 300 ms after they arrive. Waiting is not a blank page:
 * index.html paints the wait inside #root with the HTML, before any script has
 * arrived, and the first commit replaces it. That is also why the cap is long —
 * the first version held a blank screen and capped it at 1 s, and on a slow
 * line it both painted a second later than before and ran out anyway (the
 * verifier, 562 ms RTT: first paint 3.1 s against 2.1 s, and the fallback was
 * committed after all on /login and /app). The cap is only for a load that
 * never settles; a failed load renders at once, and the app's own lazy() meets
 * the error and shows it. */
const FIRST_RENDER_WAIT_MS = 10000;
const render = () => createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ErrorBoundary>
        <ScrollToTop />
        <SampleLinkGuard />
        {/* The host app or the guest pages, by address (192 P-11). */}
        <Root />
        {/* No floating WhatsApp button (WORKPLAN 185, owner 10.12): where people
            want to reach us there are contact links (footer, help screen,
            the sign-in forms' SupportLine), and help choosing a package has
            its own path (181). */}
        <ConsentBanner />
      </ErrorBoundary>
    </BrowserRouter>
  </StrictMode>,
);
Promise.race([
  firstScreenReady(window.location.pathname),
  new Promise((resolve) => setTimeout(resolve, FIRST_RENDER_WAIT_MS)),
]).catch(() => {}).then(render);
