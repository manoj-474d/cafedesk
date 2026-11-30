import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Compass,
  HelpCircle,
  IndianRupee,
  Loader2,
  MapPin,
  PlusCircle,
  Sparkles,
  Wifi,
} from 'lucide-react';
import {
  filterCafesForSeoPage,
  LOCAL_SEO_PAGES,
  matchesIntentKey,
  parseDynamicSeoPath,
  resolveSeoPageWithAlias,
} from '../config/seoPages';
import { LOCAL_GUIDES } from '../config/guides';
import { useAuth } from '../context/AuthContext';
import { useCms } from '../context/CmsContext';
import { googleDiscoveryToLocationItem, useDiscovery } from '../context/DiscoveryContext';
import type { LocationItem, ResolvedDynamicSeoPagePayload } from '../types/cms';
import { trackAnalyticsEvent } from '../utils/analytics';
import { deduplicateCafeItems, useDocumentMeta } from '../utils/cafeHelpers';
import {
  buildBreadcrumbSchema,
  buildCollectionPageSchema,
  buildFaqSchema,
} from '../utils/seoSchemas';
import { InteractiveCafeMap } from '../components/InteractiveCafeMap';
import { LocationCard } from '../components/LocationCard';
import { NotFoundPage } from './NotFoundPage';

export function LocalSeoLandingPage() {
  const { pathname } = useLocation();
  const cleanPath = useMemo(() => pathname.replace(/\/+$/, '') || '/', [pathname]);

  const staticEntry = useMemo(() => resolveSeoPageWithAlias(cleanPath), [cleanPath]);
  const staticDef = staticEntry?.def;
  const dynamicMatch = useMemo(() => parseDynamicSeoPath(cleanPath), [cleanPath]);

  const { locations, settings } = useCms();
  const { authenticated, hasPermission } = useAuth();
  const canViewPricing = hasPermission('menu_pricing');
  const {
    getEffectiveLocation,
    nearbyPlaces,
    nearbyLoading,
    discoverCafesByAreaText,
    searchLiveCafesInBengaluru,
  } = useDiscovery();

  const [apiPayload, setApiPayload] = useState<ResolvedDynamicSeoPagePayload | null>(null);
  const [loadingApi, setLoadingApi] = useState<boolean>(!staticDef && Boolean(dynamicMatch));
  const [notFoundFromApi, setNotFoundFromApi] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    setNotFoundFromApi(false);

    if (!staticDef && !dynamicMatch) {
      setApiPayload(null);
      setLoadingApi(false);
      setNotFoundFromApi(true);
      return;
    }

    setLoadingApi(!staticDef);
    fetch(`/api/seo/page?path=${encodeURIComponent(cleanPath)}`, {
      credentials: 'include',
    })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          setApiPayload(null);
          if (!staticDef) setNotFoundFromApi(true);
          return;
        }
        const data = (await res.json()) as ResolvedDynamicSeoPagePayload;
        if (!active) return;
        setApiPayload(data);
        setNotFoundFromApi(false);
      })
      .catch(() => {
        if (!active) return;
        setApiPayload(null);
        if (!staticDef) setNotFoundFromApi(true);
      })
      .finally(() => {
        if (active) setLoadingApi(false);
      });

    return () => {
      active = false;
    };
  }, [cleanPath, staticDef, dynamicMatch]);

  const effectiveLocations = useMemo(
    () => locations.map((loc) => getEffectiveLocation(loc)),
    [locations, getEffectiveLocation]
  );

  const clientMatchedCafes = useMemo(() => {
    if (staticDef) {
      return filterCafesForSeoPage(effectiveLocations, staticDef);
    }
    if (dynamicMatch) {
      const slugTerms = dynamicMatch.localitySlug.split('-').filter((w) => w.length >= 3);
      const areaMatched = effectiveLocations.filter((loc) => {
        const hay = `${loc.area} ${loc.address}`.toLowerCase();
        return slugTerms.every((t) => hay.includes(t));
      });
      if (dynamicMatch.kind === 'locality_intent') {
        return areaMatched.filter((loc) => matchesIntentKey(loc, dynamicMatch.intent.prefix));
      }
      return areaMatched;
    }
    return [];
  }, [effectiveLocations, staticDef, dynamicMatch]);

  const displayPlaces: LocationItem[] = useMemo(() => {
    if (apiPayload && apiPayload.places.length > 0) {
      return apiPayload.places.map((loc) => getEffectiveLocation(loc));
    }
    return clientMatchedCafes;
  }, [apiPayload, clientMatchedCafes, getEffectiveLocation]);

  const liveExtras = useMemo(() => {
    if (nearbyPlaces.length === 0) return [];
    const converted = nearbyPlaces.map((gp) => googleDiscoveryToLocationItem(gp));
    const merged = deduplicateCafeItems(displayPlaces, converted);
    return merged.slice(displayPlaces.length, displayPlaces.length + 6);
  }, [nearbyPlaces, displayPlaces]);

  const pageTitle =
    apiPayload?.title ||
    staticEntry?.title ||
    (dynamicMatch
      ? `${dynamicMatch.localitySlug.replace(/-/g, ' ')} Cafes – Bengaluru | ${settings.brand_name}`
      : `Page Not Found | ${settings.brand_name}`);

  const pageDescription =
    apiPayload?.metaDescription ||
    staticEntry?.metaDescription ||
    'Explore Bengaluru cafes, coffee shops, tea counters, and bakeries on Cafe Desk.';

  const pageH1 =
    apiPayload?.h1 ||
    staticEntry?.h1 ||
    (dynamicMatch
      ? `Cafes in ${dynamicMatch.localitySlug.replace(/-/g, ' ')}, Bengaluru`
      : 'Bengaluru Cafe Guide');

  const pageKicker =
    apiPayload?.kicker || staticEntry?.kicker || 'Bengaluru Neighbourhood Guide';

  const pageIntro =
    apiPayload?.intro ||
    staticDef?.intro ||
    'Discover local coffee houses, chai spots, bakeries, and quiet workspaces across Bengaluru.';

  const pageHighlights = apiPayload?.highlights || staticDef?.highlights || [];
  const pageFaqs = apiPayload?.faqs || staticDef?.faqs || [];
  const canonicalPath = apiPayload?.canonicalPath || staticEntry?.canonicalPath || cleanPath;

  const isIndexable = apiPayload
    ? apiPayload.isIndexable
    : staticDef
    ? clientMatchedCafes.length > 0
    : false;

  const robotsDirective: 'index,follow' | 'noindex,follow' | 'noindex,nofollow' =
    !settings.seo_allow_indexing
      ? 'noindex,nofollow'
      : apiPayload
      ? apiPayload.robotsDirective
      : isIndexable
      ? 'index,follow'
      : 'noindex,follow';

  const baseOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://cafedesk.space';

  const schemas = useMemo(() => {
    if (notFoundFromApi && !staticDef) return [];
    return [
      buildBreadcrumbSchema(baseOrigin, [
        { name: 'Home', path: '/' },
        { name: 'Cafes in Bengaluru', path: '/cafes-in-bengaluru' },
        { name: pageKicker, path: canonicalPath },
      ]),
      buildCollectionPageSchema(
        baseOrigin,
        canonicalPath,
        pageH1,
        pageDescription,
        displayPlaces
      ),
      buildFaqSchema(pageFaqs),
    ].filter(Boolean) as Array<Record<string, unknown>>;
  }, [
    notFoundFromApi,
    staticDef,
    baseOrigin,
    pageKicker,
    canonicalPath,
    pageH1,
    pageDescription,
    displayPlaces,
    pageFaqs,
  ]);

  useDocumentMeta(pageTitle, pageDescription, {
    canonicalPath,
    ogImage: settings.seo_og_image,
    allowIndexing: settings.seo_allow_indexing && isIndexable,
    robots: robotsDirective,
    schemas,
    googleSiteVerification: settings.google_site_verification,
  });

  useEffect(() => {
    if (staticDef || apiPayload?.found) {
      trackAnalyticsEvent('landing_page_view', {
        page_slug: apiPayload?.slug || staticDef?.slug || cleanPath.slice(1),
        matched_count: displayPlaces.length,
      });
    }
  }, [staticDef?.slug, apiPayload?.slug, apiPayload?.found, cleanPath, displayPlaces.length]);

  if (!staticDef && !dynamicMatch) {
    return <NotFoundPage />;
  }

  if (loadingApi && !staticDef) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-24 text-center space-y-3">
        <Loader2 className="w-8 h-8 animate-spin text-[#b45309] mx-auto" aria-hidden="true" />
        <p className="text-sm font-medium text-[#5c4e45]">
          Loading Bengaluru neighbourhood directory…
        </p>
      </div>
    );
  }

  if (notFoundFromApi && !staticDef) {
    return <NotFoundPage />;
  }

  const wifiCount = displayPlaces.filter((c) => c.wifi_available === 'yes').length;
  const studyCount = displayPlaces.filter((c) => c.suitable_for_studying === 'yes').length;
  const costs = displayPlaces
    .map((c) => c.avg_cost_per_person)
    .filter((n): n is number => typeof n === 'number' && n > 0);
  const minCost = costs.length > 0 ? Math.min(...costs) : null;
  const maxCost = costs.length > 0 ? Math.max(...costs) : null;

  const relatedLinks =
    apiPayload?.relatedLinks && apiPayload.relatedLinks.length > 0
      ? apiPayload.relatedLinks
      : (staticDef?.relatedSlugs || [])
          .map((slug) => LOCAL_SEO_PAGES.find((p) => p.slug === slug))
          .filter((p): p is NonNullable<typeof p> => Boolean(p))
          .map((p) => ({ label: p.kicker, path: p.path }));

  const nearbyLocalities = apiPayload?.nearbyLocalities || [];
  const categoryCounts = apiPayload?.categoryCounts || [];
  const affordablePlaces = apiPayload?.affordablePlaces || [];
  const liveQueryText =
    apiPayload?.liveSearchQuery || staticDef?.liveSearchQuery || 'cafes coffee tea in bengaluru';
  const liveAreaName = apiPayload?.liveSearchArea || staticDef?.liveSearchArea;

  const relatedGuides = LOCAL_GUIDES.slice(0, 3);

  const handleLoadLive = () => {
    if (liveAreaName) {
      void discoverCafesByAreaText(liveAreaName, 'all', 'Bengaluru');
      return;
    }
    void searchLiveCafesInBengaluru(liveQueryText, { city: 'Bengaluru' });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-24 md:pb-16 space-y-10">
      {/* Breadcrumb Navigation */}
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs text-[#5c4e45]">
        <Link to="/" className="hover:text-[#1c1613] font-medium">
          Home
        </Link>
        <span aria-hidden="true">/</span>
        <Link to="/cafes-in-bengaluru" className="hover:text-[#1c1613] font-medium">
          Cafes in Bengaluru
        </Link>
        <span aria-hidden="true">/</span>
        <span className="font-semibold text-[#1c1613] truncate">{pageKicker}</span>
      </nav>

      {/* Editorial Intro Header */}
      <header className="bg-white rounded-3xl border border-[#e6ddd0] p-6 sm:p-10 space-y-6">
        <div className="space-y-3 max-w-4xl">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#b45309]">
            <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{pageKicker}</span>
            {apiPayload?.locality?.region && (
              <>
                <span aria-hidden="true" className="text-[#a89a8e]">·</span>
                <span className="text-[#5c4e45]">{apiPayload.locality.region}</span>
              </>
            )}
          </div>
          <h1 className="font-serif-display text-3xl sm:text-5xl font-bold text-[#1c1613] leading-[1.1] tracking-tight text-balance">
            {pageH1}
          </h1>
          <p className="text-sm sm:text-lg text-[#5c4e45] leading-relaxed">{pageIntro}</p>
          {apiPayload?.coverageNotice && (
            <p className="text-xs sm:text-sm text-[#1b4d3e] font-medium">
              {apiPayload.coverageNotice}
            </p>
          )}
        </div>

        {/* Verified Fact Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
          <div className="p-3.5 rounded-2xl bg-[#faf7f2] border border-[#e6ddd0]">
            <p className="text-[11px] font-medium text-[#5c4e45]">Matched Places</p>
            <p className="font-mono-data tabular-nums text-xl font-bold text-[#1c1613] mt-0.5">
              {displayPlaces.length}
            </p>
          </div>
          <div className="p-3.5 rounded-2xl bg-[#faf7f2] border border-[#e6ddd0]">
            <p className="text-[11px] font-medium text-[#5c4e45] inline-flex items-center gap-1">
              <IndianRupee className="w-3 h-3 text-[#b45309]" aria-hidden="true" />
              <span>Typical Spend</span>
            </p>
            <p className="font-mono-data tabular-nums text-xl font-bold text-[#1c1613] mt-0.5">
              {!canViewPricing
                ? 'Plus ₹79+'
                : minCost !== null && maxCost !== null
                ? minCost === maxCost
                  ? `~₹${minCost}`
                  : `₹${minCost}–₹${maxCost}`
                : 'Varies'}
            </p>
          </div>
          <div className="p-3.5 rounded-2xl bg-[#faf7f2] border border-[#e6ddd0]">
            <p className="text-[11px] font-medium text-[#5c4e45] inline-flex items-center gap-1">
              <Wifi className="w-3 h-3 text-[#1b4d3e]" aria-hidden="true" />
              <span>Confirmed Wi-Fi</span>
            </p>
            <p className="font-mono-data tabular-nums text-xl font-bold text-[#1b4d3e] mt-0.5">
              {wifiCount}
            </p>
          </div>
          <div className="p-3.5 rounded-2xl bg-[#faf7f2] border border-[#e6ddd0]">
            <p className="text-[11px] font-medium text-[#5c4e45]">Study-Friendly</p>
            <p className="font-mono-data tabular-nums text-xl font-bold text-[#1c1613] mt-0.5">
              {studyCount}
            </p>
          </div>
        </div>

        {/* Highlights Checklist */}
        {pageHighlights.length > 0 && (
          <ul className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-[#e6ddd0]">
            {pageHighlights.map((item) => (
              <li key={item} className="flex items-start gap-2 text-xs sm:text-sm text-[#5c4e45]">
                <CheckCircle2
                  className="w-4 h-4 text-[#1b4d3e] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        )}

        {/* Quick Budget & Intent Shortcuts */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {[
            { label: 'All Bengaluru', to: '/cafes-in-bengaluru' },
            { label: 'Affordable Cafes', to: '/affordable-cafes-in-bengaluru' },
            { label: 'Under ₹100', to: '/cafes-under-100-in-bengaluru' },
            { label: 'Tea Shops', to: '/tea-shops-in-bengaluru' },
            { label: 'Coffee Shops', to: '/coffee-shops-in-bengaluru' },
            { label: 'Bakeries', to: '/bakeries-in-bengaluru' },
            { label: 'Study-Friendly', to: '/study-friendly-cafes-in-bengaluru' },
            { label: 'Laptop-Friendly', to: '/laptop-friendly-cafes-in-bengaluru' },
          ].map((chip) => {
            const active = chip.to === canonicalPath;
            return (
              <Link
                key={chip.to}
                to={chip.to}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#1c1613] text-white border-[#1c1613]'
                    : 'bg-[#faf7f2] text-[#5c4e45] border-[#e6ddd0] hover:border-[#b45309] hover:text-[#1c1613]'
                }`}
              >
                {chip.label}
              </Link>
            );
          })}
        </div>
      </header>

      {/* Category & Budget Breakdown for this Locality/Page */}
      {(categoryCounts.length > 0 || affordablePlaces.length > 0) && (
        <section
          aria-label="Category Breakdown"
          className="bg-white rounded-2xl border border-[#e6ddd0] p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#5c4e45]">
            <span className="font-semibold text-[#1c1613]">Categories here:</span>
            {categoryCounts.slice(0, 6).map((cat) => (
              <span key={cat.category} className="tabular-nums">
                {cat.category} ({cat.count})
              </span>
            ))}
          </div>
          {affordablePlaces.length > 0 && (
            <span className="text-xs font-medium text-[#1b4d3e] tabular-nums">
              {affordablePlaces.length} budget-friendly option{affordablePlaces.length === 1 ? '' : 's'} under ₹250
            </span>
          )}
        </section>
      )}

      {/* Curated + Discovered Matching Places Grid */}
      <section aria-labelledby="curated-results-heading" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2
              id="curated-results-heading"
              className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]"
            >
              Places in This Guide ({displayPlaces.length})
            </h2>
            <p className="text-xs sm:text-sm text-[#5c4e45]">
              Curated CafeDesk venues appear alongside local neighbourhood coffee, tea, and bakery
              listings.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={nearbyLoading}
              onClick={handleLoadLive}
              className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-[#1b4d3e] hover:bg-[#133a2e] disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Compass className="w-4 h-4" aria-hidden="true" />
              <span>
                {nearbyLoading
                  ? 'Searching Google Maps...'
                  : `Load Live Places${liveAreaName ? ` in ${liveAreaName}` : ''}`}
              </span>
            </button>
            <Link
              to={`/discover${liveAreaName ? `?area=${encodeURIComponent(liveAreaName)}` : ''}`}
              className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-xs font-semibold text-[#1c1613] whitespace-nowrap shrink-0"
            >
              <span>Open Full Directory</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {displayPlaces.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {displayPlaces.map((cafe) => (
              <LocationCard key={cafe.id} location={cafe} />
            ))}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-[#e6ddd0] p-8 text-center space-y-3">
            <p className="font-serif-display text-xl font-bold text-[#1c1613]">
              No indexed cafes in {liveAreaName || 'this filter'} yet
            </p>
            <p className="text-sm text-[#5c4e45] max-w-lg mx-auto">
              Tap &quot;Load Live Places&quot; above to search Google Maps around{' '}
              {liveAreaName || 'Bengaluru'}, or suggest a local cafe or tea shop directly.
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-1">
              <Link
                to="/discover"
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b45309] text-white text-xs font-semibold"
              >
                <span>Browse All Bengaluru Cafes</span>
              </Link>
              <Link
                to="/submit"
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] text-[#1c1613] text-xs font-semibold"
              >
                <span>Submit a Local Spot</span>
              </Link>
            </div>
          </div>
        )}

        {/* Live Google Places Append Section */}
        {liveExtras.length > 0 && (
          <div className="pt-6 border-t border-[#e6ddd0] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-serif-display text-xl font-bold text-[#1c1613] inline-flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                <span>Additional Live Local Spots from Google Maps</span>
              </h3>
              <span className="text-xs text-[#5c4e45]">
                Work specs unverified until field-checked
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {liveExtras.map((loc) => (
                <LocationCard key={loc.id} location={loc} />
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Locality Interactive Map Preview */}
      {displayPlaces.some((p) => p.lat !== null && p.lng !== null) && (
        <section aria-labelledby="locality-map-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="locality-map-heading"
              className="font-serif-display text-2xl font-bold text-[#1c1613]"
            >
              Interactive Map View
            </h2>
            {liveAreaName && (
              <span className="text-xs text-[#5c4e45]">Centered near {liveAreaName}</span>
            )}
          </div>
          <InteractiveCafeMap
            curatedLocations={displayPlaces}
            focusCenter={
              apiPayload?.locality
                ? { lat: apiPayload.locality.lat, lng: apiPayload.locality.lng }
                : null
            }
            heightClassName="h-[340px]"
            selectedArea={liveAreaName}
          />
        </section>
      )}

      {/* Nearby Bengaluru Localities Grid */}
      {nearbyLocalities.length > 0 && (
        <section
          aria-labelledby="nearby-localities-heading"
          className="bg-white rounded-3xl border border-[#e6ddd0] p-6 sm:p-8 space-y-4"
        >
          <div>
            <h2
              id="nearby-localities-heading"
              className="font-serif-display text-2xl font-bold text-[#1c1613]"
            >
              Explore Nearby Bengaluru Localities
            </h2>
            <p className="text-xs sm:text-sm text-[#5c4e45] mt-1">
              Discover coffee shops, tea counters, and bakeries in neighbouring localities.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {nearbyLocalities.map((nl) => (
              <Link
                key={nl.slug}
                to={nl.path}
                className="p-3.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] hover:border-[#b45309] transition-colors flex flex-col justify-between gap-1"
              >
                <span className="text-sm font-bold text-[#1c1613]">{nl.name}</span>
                <span className="text-xs text-[#5c4e45] tabular-nums">
                  {nl.placeCount > 0 ? `${nl.placeCount} places` : nl.region}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Frequently Asked Questions */}
      {pageFaqs.length > 0 && (
        <section
          aria-labelledby="seo-faq-heading"
          className="bg-white rounded-3xl border border-[#e6ddd0] p-6 sm:p-8 space-y-5"
        >
          <div className="flex items-center gap-2">
            <HelpCircle className="w-5 h-5 text-[#b45309]" aria-hidden="true" />
            <h2
              id="seo-faq-heading"
              className="font-serif-display text-2xl font-bold text-[#1c1613]"
            >
              Frequently Asked Questions
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pageFaqs.map((faq) => (
              <div
                key={faq.question}
                className="p-4 rounded-2xl bg-[#faf7f2] border border-[#e6ddd0] space-y-1.5"
              >
                <h3 className="text-sm font-bold text-[#1c1613]">{faq.question}</h3>
                <p className="text-xs sm:text-sm text-[#5c4e45] leading-relaxed">{faq.answer}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Related Localities, Guides & Owner Claim CTA */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white rounded-3xl border border-[#e6ddd0] p-6 space-y-4">
          <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
            Related Category &amp; Area Guides
          </h2>
          <div className="flex flex-wrap gap-2">
            {relatedLinks.map((rp) => (
              <Link
                key={rp.path}
                to={rp.path}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] hover:border-[#b45309] text-xs font-semibold text-[#1c1613] inline-flex items-center gap-1.5"
              >
                <span>{rp.label}</span>
                <ArrowRight className="w-3 h-3 text-[#b45309]" aria-hidden="true" />
              </Link>
            ))}
          </div>

          <div className="pt-3 border-t border-[#e6ddd0] space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#1b4d3e] inline-flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Editorial Local Guides</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {relatedGuides.map((g) => (
                <Link
                  key={g.slug}
                  to={`/guides/${g.slug}`}
                  className="p-3 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] hover:border-[#b45309] transition-colors space-y-1"
                >
                  <p className="text-xs font-medium text-[#b45309]">{g.category}</p>
                  <p className="text-xs font-bold text-[#1c1613] line-clamp-2">{g.title}</p>
                </Link>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#1c1613] text-[#faf7f2] rounded-3xl p-6 sm:p-7 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#f59e0b]">
              Cafe Owners &amp; Community
            </p>
            <h2 className="font-serif-display text-2xl font-bold text-white">
              {authenticated ? 'Know a spot missing here?' : 'Run a cafe or spotted updated prices?'}
            </h2>
            <p className="text-xs sm:text-sm text-[#d6cbba] leading-relaxed">
              Submit a Bengaluru coffee shop, chai stall, bakery, or update opening hours and menu
              pricing for verified inclusion.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link
              to="/submit"
              className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-xs font-semibold"
            >
              <PlusCircle className="w-4 h-4" aria-hidden="true" />
              <span>Suggest or Update a Cafe</span>
            </Link>
            <Link
              to="/owners"
              className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold"
            >
              <span>For Cafe Owners</span>
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
