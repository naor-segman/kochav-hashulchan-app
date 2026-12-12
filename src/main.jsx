import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './styles/global.css'
import Root from './Root.jsx'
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

createRoot(document.getElementById('root')).render(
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
)
