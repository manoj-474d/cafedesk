import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { APIProvider } from '@vis.gl/react-google-maps';
import { AlertTriangle, X } from 'lucide-react';
import { GOOGLE_MAPS_API_KEY } from './config/constants';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CmsProvider } from './context/CmsContext';
import { DiscoveryProvider } from './context/DiscoveryContext';
import { trackPageView } from './utils/analytics';
import { PublicLayout } from './components/PublicLayout';
import { HomePage } from './pages/HomePage';

const CompareCafesDrawer = lazy(() =>
  import('./components/CompareCafesDrawer').then((m) => ({ default: m.CompareCafesDrawer }))
);
const RazorpayCheckoutModal = lazy(() =>
  import('./components/RazorpayCheckoutModal').then((m) => ({ default: m.RazorpayCheckoutModal }))
);
const SuggestIdeaModal = lazy(() =>
  import('./components/SuggestIdeaModal').then((m) => ({ default: m.SuggestIdeaModal }))
);
const UpgradeModal = lazy(() =>
  import('./components/UpgradeModal').then((m) => ({ default: m.UpgradeModal }))
);

// Route-split secondary pages so the mobile initial bundle stays lean and fast
const LocationsPage = lazy(() =>
  import('./pages/LocationsPage').then((m) => ({ default: m.LocationsPage }))
);
const LocationDetailPage = lazy(() =>
  import('./pages/LocationDetailPage').then((m) => ({ default: m.LocationDetailPage }))
);
const CafeFinderPage = lazy(() =>
  import('./pages/CafeFinderPage').then((m) => ({ default: m.CafeFinderPage }))
);
const AboutPage = lazy(() =>
  import('./pages/AboutPage').then((m) => ({ default: m.AboutPage }))
);
const PricingPage = lazy(() =>
  import('./pages/PricingPage').then((m) => ({ default: m.PricingPage }))
);
const AuthPage = lazy(() =>
  import('./pages/AuthPage').then((m) => ({ default: m.AuthPage }))
);
const AccountPage = lazy(() =>
  import('./pages/AccountPage').then((m) => ({ default: m.AccountPage }))
);
const ContactPage = lazy(() =>
  import('./pages/ContactPage').then((m) => ({ default: m.ContactPage }))
);
const SubmitCafePage = lazy(() =>
  import('./pages/SubmitCafePage').then((m) => ({ default: m.SubmitCafePage }))
);
const OwnersPage = lazy(() =>
  import('./pages/OwnersPage').then((m) => ({ default: m.OwnersPage }))
);
const LocalSeoLandingPage = lazy(() =>
  import('./pages/LocalSeoLandingPage').then((m) => ({ default: m.LocalSeoLandingPage }))
);
const GuidesPage = lazy(() =>
  import('./pages/GuidesPage').then((m) => ({ default: m.GuidesPage }))
);
const GuideDetailPage = lazy(() =>
  import('./pages/GuideDetailPage').then((m) => ({ default: m.GuideDetailPage }))
);
const SharedCollectionPage = lazy(() =>
  import('./pages/SharedCollectionPage').then((m) => ({ default: m.SharedCollectionPage }))
);
const PartnerPortalPage = lazy(() =>
  import('./pages/PartnerPortalPage').then((m) => ({ default: m.PartnerPortalPage }))
);
const AskCafeDeskPage = lazy(() =>
  import('./pages/AskCafeDeskPage').then((m) => ({ default: m.AskCafeDeskPage }))
);
const StudyCommunityPage = lazy(() =>
  import('./pages/StudyCommunityPage').then((m) => ({ default: m.StudyCommunityPage }))
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
);
const AdminLoginPage = lazy(() =>
  import('./pages/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage }))
);
const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      const target = document.getElementById(hash.slice(1));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);
  return null;
}

function RouteTracker() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      trackPageView(`${pathname}${search}`, document.title);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [pathname, search]);
  return null;
}

function PageRouteFallback() {
  return (
    <div className="min-h-[55vh] flex flex-col items-center justify-center px-4 text-center bg-[#faf7f2] text-[#5c4e45] gap-3">
      <div className="w-8 h-8 rounded-full border-2 border-[#e6ddd0] border-t-[#b45309] animate-spin" />
      <p className="text-xs font-medium tracking-wide">Loading Cafe Desk…</p>
    </div>
  );
}

function DeferredGlobalOverlays() {
  const { compareList, upgradePrompt, checkoutPlan } = useAuth();
  const [suggestMounted, setSuggestMounted] = useState(false);

  useEffect(() => {
    const onOpenSuggest = () => setSuggestMounted(true);
    window.addEventListener('cafedesk:open-suggest-idea', onOpenSuggest);
    return () => window.removeEventListener('cafedesk:open-suggest-idea', onOpenSuggest);
  }, []);

  return (
    <Suspense fallback={null}>
      {suggestMounted && <SuggestIdeaModal defaultOpen />}
      {compareList.length > 0 && <CompareCafesDrawer />}
      {upgradePrompt && <UpgradeModal />}
      {checkoutPlan && <RazorpayCheckoutModal />}
    </Suspense>
  );
}

function AppRoutes() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <RouteTracker />
      <Suspense fallback={<PageRouteFallback />}>
        <Routes>
          <Route element={<PublicLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/discover" element={<LocationsPage />} />
            <Route path="/locations" element={<LocationsPage />} />
            <Route path="/locations/:slug" element={<LocationDetailPage />} />
            <Route path="/cafe/:id" element={<LocationDetailPage />} />
            <Route path="/finder" element={<CafeFinderPage />} />
            <Route path="/ask" element={<AskCafeDeskPage />} />
            <Route path="/community" element={<StudyCommunityPage />} />
            <Route path="/study-community" element={<StudyCommunityPage />} />
            <Route path="/guides" element={<GuidesPage />} />
            <Route path="/guides/:slug" element={<GuideDetailPage />} />
            <Route path="/pricing" element={<PricingPage />} />
            <Route path="/login" element={<AuthPage />} />
            <Route path="/signup" element={<AuthPage />} />
            <Route path="/forgot-password" element={<AuthPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/submit" element={<SubmitCafePage />} />
            <Route path="/owners" element={<OwnersPage />} />
            <Route path="/partner-portal" element={<PartnerPortalPage />} />
            <Route path="/collections/:slug" element={<SharedCollectionPage />} />
            <Route path="/:seoSlug" element={<LocalSeoLandingPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/admin" element={<AdminDashboardPage />} />
          <Route path="/admin/dashboard" element={<AdminDashboardPage />} />
          <Route path="/owner/login" element={<AdminLoginPage />} />
          <Route path="/owner" element={<AdminDashboardPage />} />
          <Route path="/owner/dashboard" element={<AdminDashboardPage />} />
        </Routes>
      </Suspense>
      <DeferredGlobalOverlays />
    </BrowserRouter>
  );
}

export function App() {
  const [quotaBannerVisible, setQuotaBannerVisible] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setQuotaBannerVisible(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  const inner = (
    <CmsProvider>
      <AuthProvider>
        <DiscoveryProvider>
          {quotaBannerVisible && (
            <div
              role="alert"
              className="sticky top-0 z-[60] bg-[#fffbeb] border-b border-[#fde68a] text-[#92400e] px-4 py-2.5 text-xs sm:text-sm"
            >
              <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-[#b45309]" aria-hidden="true" />
                  <p className="truncate sm:whitespace-normal">
                    Live Google Maps quota limit reached.{' '}
                    <a
                      href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold underline underline-offset-2 text-[#1c1613]"
                    >
                      Learn how to upgrade your Maps API key
                    </a>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuotaBannerVisible(false)}
                  aria-label="Dismiss Maps quota notice"
                  className="w-7 h-7 rounded-lg hover:bg-[#fef3c7] flex items-center justify-center shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
          <AppRoutes />
        </DiscoveryProvider>
      </AuthProvider>
    </CmsProvider>
  );

  if (!GOOGLE_MAPS_API_KEY) {
    return inner;
  }

  return (
    <APIProvider apiKey={GOOGLE_MAPS_API_KEY} libraries={['places']}>
      {inner}
    </APIProvider>
  );
}

export default App;
