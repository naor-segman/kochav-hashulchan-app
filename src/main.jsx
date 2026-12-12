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
 * rendering before they are evaluated commits a spinner that React then keeps
 * up for 300 ms after they arrive. Never longer than FIRST_RENDER_WAIT_MS: on a
 * slow line the spinner is better than a blank page. A failed load renders
 * anyway, and the app's own lazy() meets the error and shows it. */
const FIRST_RENDER_WAIT_MS = 1000;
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
