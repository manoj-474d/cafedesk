import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Coffee,
  Compass,
  IndianRupee,
  Laptop,
  LocateFixed,
  Lock,
  Map as MapIcon,
  MapPin,
  MessageCircle,
  MessageSquare,
  Plug,
  PlusCircle,
  Quote,
  Search,
  SlidersHorizontal,
  Sparkles,
  Users,
  Utensils,
  Wifi,
} from 'lucide-react';
import {
  BENGALURU_AREAS,
  BENGALURU_CENTER,
  BENGALURU_REGIONS,
  BROWSING_MODES,
  BUDGET_BRACKETS,
  DISCOVERY_CATEGORY_TABS,
  HOME_QUICK_FILTERS,
} from '../config/constants';
import type { BengaluruRegionName } from '../types/cms';
import { useCms } from '../context/CmsContext';
import { getUserAuthHeaders, resolveApiUrl, useAuth } from '../context/AuthContext';
import { googleDiscoveryToLocationItem, useDiscovery } from '../context/DiscoveryContext';
import {
  buildWhatsAppUrl,
  deduplicateCafeItems,
  getCafeDetailRoute,
  matchesDiscoveryCategoryTab,
  useDocumentMeta,
} from '../utils/cafeHelpers';
import {
  CURATED_COLLECTIONS,
  getRecentlyViewedSlugs,
  isFamilyFriendlyCafe,
  isGoodForDates,
  isHiddenGem,
  isRecentlyAddedCafe,
  isTrendingCafe,
} from '../utils/cafeRecommendations';
import {
  compareCafesBudgetFirst,
  extractCafeMenuEntries,
  getCafeBrandKey,
  getCafeLowestVerifiedMenuPrice,
  interleaveDifferentBrands,
  matchCafeToFoodSearch,
  type ParsedMenuEntry,
} from '../utils/smartFoodSearch';
import { HOME_SEO_CATEGORY_LINKS, TOTAL_LOCAL_GUIDES_COUNT } from '../config/homeSeoIndex';
import {
  buildImageObjectSchema,
  buildOrganizationSchema,
  buildWebPageSchema,
  buildWebSiteSchema,
  OFFICIAL_BRAND_IMAGE_ALT,
  OFFICIAL_BRAND_IMAGE_PATH,
} from '../utils/seoSchemas';
import { CafeAutocompleteSearch } from '../components/CafeAutocompleteSearch';
import { LocationCard } from '../components/LocationCard';
import { ResilientPhoto } from '../components/ResilientPhoto';
import { trackPlatformEvent } from '../utils/analytics';
import type { HomepageSectionKey, LocationItem } from '../types/cms';

const LazyInteractiveCafeMap = lazy(() =>
  import('../components/InteractiveCafeMap').then((m) => ({ default: m.InteractiveCafeMap }))
);

function DeferredHomeCafeMap(props: React.ComponentProps<typeof LazyInteractiveCafeMap>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [shouldLoad, setShouldLoad] = useState(false);

  useEffect(() => {
    if (shouldLoad) return;
    if (typeof IntersectionObserver === 'undefined') {
      setShouldLoad(true);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: '450px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldLoad]);

  return (
    <div ref={containerRef}>
      {shouldLoad ? (
        <Suspense
          fallback={
            <div className="h-[380px] rounded-2xl border border-[#e6ddd0] bg-[#faf7f2] flex items-center justify-center text-xs text-[#5c4e45]">
              Loading interactive Bengaluru map…
            </div>
          }
        >
          <LazyInteractiveCafeMap {...props} />
        </Suspense>
      ) : (
        <div className="h-[380px] rounded-2xl border border-[#e6ddd0] bg-[#faf7f2] flex flex-col items-center justify-center gap-2 text-center px-4">
          <MapIcon className="w-6 h-6 text-[#b45309]" aria-hidden="true" />
          <p className="text-xs font-semibold text-[#1c1613]">Interactive Bengaluru Cafe Map</p>
          <button
            type="button"
            onClick={() => setShouldLoad(true)}
            className="text-xs font-semibold text-[#b45309] hover:underline"
          >
            Load map now
          </button>
        </div>
      )}
    </div>
  );
}

export function HomePage() {
  const { locations, settings, testimonials, activePromotions, isFeatureEnabled } = useCms();
  const { authenticated, hasPlus, hasPermission, openUpgradeModal, user } = useAuth();
  const menuPricingUnlocked =
    settings.access_control?.sections?.menu_pricing === 'public' ||
    hasPermission('menu_pricing');
  const {
    userLocation,
    requestUserLocation,
    getEffectiveLocation,
    nearbyPlaces,
    nearbyLoading,
    discoverCafesNear,
    discoverCafesByAreaText,
    localities,
    localitiesByRegion,
  } = useDiscovery();
  const navigate = useNavigate();

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://cafedesk.space';
  useDocumentMeta(settings.seo_home_title, settings.seo_home_description, {
    canonicalPath: '/',
    ogImage: settings.seo_og_image || OFFICIAL_BRAND_IMAGE_PATH,
    ogImageAlt: OFFICIAL_BRAND_IMAGE_ALT,
    allowIndexing: settings.seo_allow_indexing,
    googleSiteVerification: settings.google_site_verification,
    schemas: [
      buildOrganizationSchema(origin, settings),
      buildWebSiteSchema(origin, settings.brand_name),
      buildWebPageSchema(origin, {
        path: '/',
        title: settings.seo_home_title,
        description: settings.seo_home_description,
        imageUrl: settings.seo_og_image || OFFICIAL_BRAND_IMAGE_PATH,
        imageAlt: OFFICIAL_BRAND_IMAGE_ALT,
      }),
      buildImageObjectSchema(
        origin,
        settings.seo_og_image || OFFICIAL_BRAND_IMAGE_PATH,
        OFFICIAL_BRAND_IMAGE_ALT
      ),
    ],
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [searchArea, setSearchArea] = useState('');
  const [searchMode, setSearchMode] = useState('');
  const [customMaxBudget, setCustomMaxBudget] = useState('');
  const [activeRegionTab, setActiveRegionTab] = useState<'All' | BengaluruRegionName>('All');
  const [activeAreaTab, setActiveAreaTab] = useState('All');
  const [spotlightTab, setSpotlightTab] = useState<
    'budget' | 'coffee' | 'family' | 'hidden-gems' | 'trending' | 'laptop' | 'study' | 'dates' | 'recent'
  >('budget');
  const [mapFocusCenter, setMapFocusCenter] = useState<{ lat: number; lng: number } | null>(null);

  const [homeDirLimit, setHomeDirLimit] = useState(12);
  const [matchPurpose, setMatchPurpose] = useState<'studying' | 'working' | 'meeting' | 'relaxing'>('studying');
  const [matchBudget, setMatchBudget] = useState<'any' | 'under-100' | 'under-200' | 'under-300' | 'under-500'>('under-200');
  const [matchArea, setMatchArea] = useState('');
  const [matchWifi, setMatchWifi] = useState(true);
  const [matchSockets, setMatchSockets] = useState(true);

  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterState, setNewsletterState] = useState<'idle' | 'submitting' | 'sent' | 'error'>(
    'idle'
  );
  const [newsletterMsg, setNewsletterMsg] = useState('');

  useEffect(() => {
    trackPlatformEvent('homepage_visit', 'Home', '/');
  }, []);

  const [userPrefs, setUserPrefs] = useState<{
    favourite_areas: string[];
    favourite_categories: string[];
    preferred_max_budget: number | null;
    personalisation_enabled: boolean;
    save_visit_history: boolean;
  } | null>(null);

  useEffect(() => {
    if (!authenticated || !isFeatureEnabled('personalisation')) {
      setUserPrefs(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/user/preferences'), {
          credentials: 'include',
          headers: await getUserAuthHeaders(),
        });
        const ct = res.headers.get('content-type') || '';
        if (!cancelled && res.ok && ct.includes('application/json')) {
          const data = await res.json();
          if (data?.preferences) {
            setUserPrefs({
              favourite_areas: Array.isArray(data.preferences.favourite_areas)
                ? data.preferences.favourite_areas
                : [],
              favourite_categories: Array.isArray(data.preferences.favourite_categories)
                ? data.preferences.favourite_categories
                : [],
              preferred_max_budget:
                data.preferences.preferred_max_budget !== null &&
                data.preferences.preferred_max_budget !== undefined
                  ? Number(data.preferences.preferred_max_budget)
                  : null,
              personalisation_enabled: data.preferences.personalisation_enabled !== false,
              save_visit_history: data.preferences.save_visit_history !== false,
            });
          }
        }
      } catch {
        // Non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authenticated, isFeatureEnabled]);

  const effectiveLocations = useMemo(
    () => locations.map((loc) => getEffectiveLocation(loc)),
    [locations, getEffectiveLocation]
  );

  const liveConvertedPlaces = useMemo(
    () => nearbyPlaces.map((gp) => googleDiscoveryToLocationItem(gp)),
    [nearbyPlaces]
  );

  const combinedLocalCafes = useMemo(
    () => deduplicateCafeItems(effectiveLocations, liveConvertedPlaces),
    [effectiveLocations, liveConvertedPlaces]
  );

  const { budgetDiscoveryShelves, usedHomeCafeIds, usedHomeBrandKeys } = useMemo(() => {
    type ShelfCard = {
      loc: LocationItem & { distanceKm?: number | null };
      matchedItems?: ParsedMenuEntry[];
    };
    type DiscoveryShelf = {
      id: string;
      eyebrow: string;
      title: string;
      subtitle: string;
      to: string;
      showLiveButton?: boolean;
      cards: ShelfCard[];
    };

    const usedIds = new Set<string>();
    const usedBrands = new Set<string>();

    const isFresh = (loc: LocationItem): boolean => {
      if (usedIds.has(loc.id)) return false;
      const bk = getCafeBrandKey(loc.name);
      if (bk && usedBrands.has(bk)) return false;
      return true;
    };

    const markUsed = (loc: LocationItem) => {
      usedIds.add(loc.id);
      const bk = getCafeBrandKey(loc.name);
      if (bk) usedBrands.add(bk);
    };

    const takeUnique = (
      candidates: Array<{ loc: LocationItem & { distanceKm?: number | null }; matchedItems?: ParsedMenuEntry[] }>,
      maxCount: number
    ): ShelfCard[] => {
      const picked: ShelfCard[] = [];
      const pickedIds = new Set<string>();
      for (const item of candidates) {
        if (picked.length >= maxCount) break;
        if (!isFresh(item.loc) || pickedIds.has(item.loc.id)) continue;
        markUsed(item.loc);
        pickedIds.add(item.loc.id);
        picked.push({ loc: item.loc, matchedItems: item.matchedItems });
      }
      if (picked.length < maxCount) {
        for (const item of candidates) {
          if (picked.length >= maxCount) break;
          if (pickedIds.has(item.loc.id)) continue;
          pickedIds.add(item.loc.id);
          picked.push({ loc: item.loc, matchedItems: item.matchedItems });
        }
      }
      return picked;
    };

    const indexMap = new Map<string, number>();
    effectiveLocations.forEach((loc, idx) => indexMap.set(loc.id, idx));

    const sortPreservingBudget = (a: LocationItem, b: LocationItem) => {
      if (menuPricingUnlocked) {
        return compareCafesBudgetFirst(a, b);
      }
      return (indexMap.get(a.id) ?? 9999) - (indexMap.get(b.id) ?? 9999);
    };

    const sortedCurated = [...effectiveLocations].sort(sortPreservingBudget);

    const liveOnlyCards: ShelfCard[] = takeUnique(
      liveConvertedPlaces
        .filter((gp) => gp.isLiveGooglePlace)
        .map((loc) => ({ loc })),
      3
    );

    // 1. Trending Cafes in Bengaluru
    const trendingCards = takeUnique(
      [...effectiveLocations]
        .filter((loc) => isTrendingCafe(loc) || loc.featured || (loc.rating ?? 0) >= 4.2)
        .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.rating_count ?? 0) - (a.rating_count ?? 0))
        .map((loc) => ({ loc })),
      3
    );

    // 2. Best Cafes for Students
    const studentCards = takeUnique(
      sortedCurated
        .filter(
          (loc) =>
            loc.suitable_for_studying === 'yes' ||
            loc.modes.includes('calm') ||
            loc.modes.includes('budget') ||
            loc.best_for.some((b) => /student|study|college|budget/i.test(b))
        )
        .map((loc) => ({
          loc,
          matchedItems: menuPricingUnlocked
            ? extractCafeMenuEntries(loc).filter((e) => e.priceInr !== null && e.priceInr <= 120)
            : [],
        })),
      3
    );

    // 3. Work-Friendly Cafes
    const workFriendlyCards = takeUnique(
      sortedCurated
        .filter(
          (loc) =>
            loc.laptop_friendly ||
            loc.suitable_for_working === 'yes' ||
            loc.modes.includes('work')
        )
        .sort((a, b) => (b.wifi_mbps ?? 0) - (a.wifi_mbps ?? 0))
        .map((loc) => ({ loc })),
      3
    );

    // 4. Affordable Cafes
    const affordableCards = takeUnique(
      sortedCurated
        .filter(
          (loc) =>
            loc.modes.includes('budget') ||
            (loc.avg_cost_per_person !== null && loc.avg_cost_per_person <= 250) ||
            Boolean(loc.tea_price || loc.coffee_price)
        )
        .sort(compareCafesBudgetFirst)
        .map((loc) => ({
          loc,
          matchedItems: menuPricingUnlocked
            ? extractCafeMenuEntries(loc)
                .filter((e) => e.priceInr !== null && e.priceInr <= 100)
                .sort((a, b) => (a.priceInr ?? 999) - (b.priceInr ?? 999))
            : [],
        })),
      3
    );

    // 5. Cafes with Wi-Fi
    const wifiCards = takeUnique(
      [...effectiveLocations]
        .filter((loc) => loc.wifi_available === 'yes' || (loc.wifi_mbps !== null && loc.wifi_mbps > 0))
        .sort((a, b) => (b.wifi_verified ? 1 : 0) - (a.wifi_verified ? 1 : 0) || (b.wifi_mbps ?? 0) - (a.wifi_mbps ?? 0))
        .map((loc) => ({ loc })),
      3
    );

    // 6. Cafes with Charging Sockets
    const socketCards = takeUnique(
      [...effectiveLocations]
        .filter(
          (loc) =>
            loc.charging_sockets === 'yes' ||
            loc.sockets_claimed ||
            (loc.sockets_count !== null && loc.sockets_count > 0)
        )
        .sort((a, b) => (b.sockets_verified ? 1 : 0) - (a.sockets_verified ? 1 : 0) || (b.sockets_count ?? 0) - (a.sockets_count ?? 0))
        .map((loc) => ({ loc })),
      3
    );

    // 7. Popular Cafes Near You
    const nearYouCards = takeUnique(
      [...combinedLocalCafes]
        .sort((a, b) => {
          if (userLocation) {
            const da = a.distanceKm ?? Number.MAX_SAFE_INTEGER;
            const db = b.distanceKm ?? Number.MAX_SAFE_INTEGER;
            if (da !== db) return da - db;
          }
          return (b.rating_count ?? 0) - (a.rating_count ?? 0) || (b.rating ?? 0) - (a.rating ?? 0);
        })
        .map((loc) => ({ loc })),
      3
    );

    // 8. Recently Added Cafes
    const recentAddedCards = takeUnique(
      [...effectiveLocations]
        .sort((a, b) => {
          const da = a.last_verified_date ? Date.parse(a.last_verified_date) || 0 : (a.updated_at ?? 0);
          const db = b.last_verified_date ? Date.parse(b.last_verified_date) || 0 : (b.updated_at ?? 0);
          if (db !== da) return db - da;
          return (isRecentlyAddedCafe(b) ? 1 : 0) - (isRecentlyAddedCafe(a) ? 1 : 0);
        })
        .map((loc) => ({ loc })),
      3
    );

    const shelves: DiscoveryShelf[] = [
      ...(liveOnlyCards.length > 0
        ? [
            {
              id: 'live-google-places',
              eyebrow: 'Live Google Maps Discovery',
              title: 'Live Local Cafes Near You',
              subtitle: 'Real-time local spots fetched from Google Maps around your selected area.',
              to: '/discover?nearby=1',
              showLiveButton: true,
              cards: liveOnlyCards,
            },
          ]
        : []),
      {
        id: 'trending-cafes-bengaluru',
        eyebrow: '01 · Citywide Favourites',
        title: 'Trending Cafes in Bengaluru',
        subtitle: 'Highly visited coffeehouses, student corners, and work-friendly hangouts right now.',
        to: '/discover?collection=trending',
        cards: trendingCards,
      },
      {
        id: 'best-cafes-students',
        eyebrow: '02 · Campus & Exam Prep',
        title: 'Best Cafes for Students',
        subtitle: 'Affordable chai, coffee, calm study seating, and college-corridor favourites.',
        to: '/study-cafes-in-bengaluru',
        cards: studentCards,
      },
      {
        id: 'work-friendly-cafes',
        eyebrow: '03 · Remote Work & Laptops',
        title: 'Work-Friendly Cafes',
        subtitle: 'Laptop-friendly tables, supportive seating, and dependable work atmospheres.',
        to: '/laptop-friendly-cafes-in-bengaluru',
        cards: workFriendlyCards,
      },
      {
        id: 'affordable-cafes',
        eyebrow: '04 · Budget-First Discovery',
        title: 'Affordable Cafes',
        subtitle: 'Pocket-friendly neighbourhood bakeries, filter kaapi counters, and everyday cafes.',
        to: '/affordable-cafes-in-bengaluru',
        cards: affordableCards,
      },
      {
        id: 'cafes-with-wifi',
        eyebrow: '05 · Reliable Connectivity',
        title: 'Cafes with Wi-Fi',
        subtitle: 'Bengaluru cafes listing customer Wi-Fi availability and CafeDesk verified badges.',
        to: '/wifi-cafes-in-bengaluru',
        cards: wifiCards,
      },
      {
        id: 'cafes-with-sockets',
        eyebrow: '06 · Plug-In Ready Desks',
        title: 'Cafes with Charging Sockets',
        subtitle: 'Keep laptops and phones charged during long coding, writing, or study sessions.',
        to: '/cafes-with-charging-sockets-in-bengaluru',
        cards: socketCards,
      },
      {
        id: 'popular-cafes-near-you',
        eyebrow: userLocation ? '07 · Sorted by Distance From You' : '07 · Popular Across Bengaluru',
        title: 'Popular Cafes Near You',
        subtitle: userLocation
          ? 'Closest curated and live Bengaluru spots ordered by distance from your location.'
          : 'Enable GPS or pick your area below to see distance-sorted cafes around you.',
        to: '/discover?nearby=1',
        showLiveButton: true,
        cards: nearYouCards,
      },
      {
        id: 'recently-added-cafes',
        eyebrow: '08 · Freshly Listed & Updated',
        title: 'Recently Added Cafes',
        subtitle: 'Newest Bengaluru cafes and recently updated community listings.',
        to: '/discover?sort=recent',
        cards: recentAddedCards,
      },
    ];

    return {
      budgetDiscoveryShelves: shelves.filter((s) => s.cards.length > 0),
      usedHomeCafeIds: usedIds,
      usedHomeBrandKeys: usedBrands,
    };
  }, [effectiveLocations, combinedLocalCafes, liveConvertedPlaces, menuPricingUnlocked, userLocation]);

  const areaSortedLocations = useMemo(() => {
    if (activeAreaTab === 'All') return [];
    const pool = combinedLocalCafes.filter((l) =>
      `${l.area} ${l.address}`.toLowerCase().includes(activeAreaTab.toLowerCase())
    );

    const sorted = [...pool].sort((a, b) => {
      if (userLocation) {
        const da = a.distanceKm ?? Number.MAX_SAFE_INTEGER;
        const db = b.distanceKm ?? Number.MAX_SAFE_INTEGER;
        if (da !== db) return da - db;
      }
      return compareCafesBudgetFirst(a, b);
    });
    return interleaveDifferentBrands(sorted);
  }, [combinedLocalCafes, activeAreaTab, userLocation]);

  const filteredHomeLocations = useMemo(
    () => areaSortedLocations.slice(0, homeDirLimit),
    [areaSortedLocations, homeDirLimit]
  );

  const areaSummaryTiles = useMemo(() => {
    const sourceList =
      activeRegionTab === 'All'
        ? localities
        : localitiesByRegion[activeRegionTab] || [];
    return sourceList
      .map((locRecord) => {
        const terms = [
          locRecord.name.toLowerCase(),
          ...locRecord.alt_spellings.map((a) => a.toLowerCase()),
          ...locRecord.local_names.map((n) => n.toLowerCase()),
        ].filter((t) => t.length >= 3);
        const matches = effectiveLocations.filter((l) => {
          const hay = `${l.area} ${l.address}`.toLowerCase();
          return terms.some((t) => hay.includes(t));
        });
        const prices = matches
          .map((l) => l.avg_cost_per_person ?? getCafeLowestVerifiedMenuPrice(l))
          .filter((p): p is number => p !== null && p > 0);
        return {
          areaName: locRecord.name,
          slug: locRecord.slug,
          region: locRecord.region,
          count: matches.length,
          indexedCount: locRecord.unique_place_count,
          minAvg: prices.length > 0 ? Math.min(...prices) : null,
        };
      })
      .filter((t) => activeRegionTab !== 'All' || t.count > 0 || t.indexedCount > 0 || BENGALURU_AREAS.includes(t.areaName))
      .slice(0, activeRegionTab === 'All' ? 24 : 40);
  }, [effectiveLocations, localities, localitiesByRegion, activeRegionTab]);

  const discoveryModeSummaries = useMemo(() => {
    const modeDefs = [
      {
        id: 'budget' as const,
        label: 'Budget Under ₹200',
        subtitle: 'Tea stalls, bakeries & student-friendly bites',
        to: '/discover?budget=under-200',
        match: (l: LocationItem) =>
          l.modes.includes('budget') ||
          (l.avg_cost_per_person !== null && l.avg_cost_per_person <= 200),
      },
      {
        id: 'coffee' as const,
        label: 'Coffee & Tea Picks',
        subtitle: 'Verified filter kaapi, chai & espresso spots',
        to: '/discover?category=coffee',
        match: (l: LocationItem) =>
          Boolean(
            l.coffee_price ||
              l.tea_price ||
              /coffee|espresso|latte|kaapi|tea|chai/i.test(`${l.verdict} ${l.popular_items.join(' ')}`)
          ),
      },
      {
        id: 'family' as const,
        label: 'Family-Friendly Places',
        subtitle: 'All-day brunch rooms, bakeries & spacious tables for everyone',
        to: '/discover?family=1',
        match: isFamilyFriendlyCafe,
      },
      {
        id: 'hidden-gems' as const,
        label: 'Hidden Local Gems',
        subtitle: 'Independent bakeries & neighbourhood counters',
        to: '/discover?collection=hidden-gems',
        match: isHiddenGem,
      },
      {
        id: 'study' as const,
        label: 'Quiet Study Spots',
        subtitle: 'Calm corners suited for reading & exam prep',
        to: '/discover?mode=calm',
        match: (l: LocationItem) => l.suitable_for_studying === 'yes' || l.modes.includes('calm'),
      },
      {
        id: 'laptop' as const,
        label: 'Laptop-Friendly Work',
        subtitle: 'Power sockets, steady Wi-Fi & work tables',
        to: '/discover?workFriendly=1',
        match: (l: LocationItem) => l.laptop_friendly,
      },
      {
        id: 'trending' as const,
        label: 'Trending Spots',
        subtitle: 'Highly rated Bengaluru favourites right now',
        to: '/discover?collection=trending',
        match: isTrendingCafe,
      },
      {
        id: 'dates' as const,
        label: 'Meetings & Catchups',
        subtitle: 'Warm seating for casual meetings & friends',
        to: '/discover?collection=dates',
        match: isGoodForDates,
      },
      {
        id: 'recent' as const,
        label: 'Recently Verified',
        subtitle: 'Freshly audited menus, speeds & pricing',
        to: '/discover?sort=recent',
        match: isRecentlyAddedCafe,
      },
    ];
    return modeDefs.map((m) => ({
      ...m,
      count: effectiveLocations.filter(m.match).length,
    }));
  }, [effectiveLocations]);

  const spotlightModeMeta = discoveryModeSummaries.find((m) => m.id === spotlightTab) ?? discoveryModeSummaries[0];

  const recentlyViewedCafes = useMemo(() => {
    if (userPrefs && userPrefs.save_visit_history === false) return [];
    const slugs = getRecentlyViewedSlugs();
    if (slugs.length === 0) return [];
    const bySlug = new Map(effectiveLocations.map((l) => [l.slug, l]));
    return slugs
      .map((slug) => bySlug.get(slug))
      .filter((loc): loc is NonNullable<typeof loc> => Boolean(loc))
      .slice(0, 3);
  }, [effectiveLocations, userPrefs]);

  const personalisedPicks = useMemo(() => {
    if (!isFeatureEnabled('personalisation')) return [];
    if (userPrefs && userPrefs.personalisation_enabled === false) return [];

    const favAreas = new Set((userPrefs?.favourite_areas || []).map((a) => a.toLowerCase()));
    const favCats = (userPrefs?.favourite_categories || []).map((c) => c.toLowerCase());
    const maxBudget = userPrefs?.preferred_max_budget ?? null;

    if (favAreas.size > 0 || favCats.length > 0 || maxBudget !== null) {
      const scored = effectiveLocations
        .filter((l) =>
          maxBudget !== null && l.avg_cost_per_person !== null
            ? l.avg_cost_per_person <= maxBudget
            : true
        )
        .map((loc) => {
          let score = 0;
          if (favAreas.has(loc.area.toLowerCase())) score += 4;
          const hay = `${loc.category || ''} ${loc.verdict} ${loc.best_for.join(' ')}`.toLowerCase();
          if (favCats.some((c) => hay.includes(c.split(' ')[0]))) score += 3;
          if (recentlyViewedCafes.some((r) => r.id === loc.id)) score += 1;
          return { loc, score };
        })
        .sort((a, b) => b.score - a.score || compareCafesBudgetFirst(a.loc, b.loc))
        .map((x) => x.loc);

      return interleaveDifferentBrands(scored).slice(0, 3);
    }

    if (recentlyViewedCafes.length > 0) {
      const seen = new Set(recentlyViewedCafes.map((c) => c.id));
      const areaHints = new Set(recentlyViewedCafes.map((c) => c.area.toLowerCase()));
      const related = effectiveLocations
        .filter((l) => !seen.has(l.id) && areaHints.has(l.area.toLowerCase()))
        .sort(compareCafesBudgetFirst)
        .slice(0, 3 - Math.min(2, recentlyViewedCafes.length));
      return interleaveDifferentBrands([...recentlyViewedCafes.slice(0, 2), ...related]).slice(0, 3);
    }
    if (!authenticated) return [];
    return interleaveDifferentBrands(
      effectiveLocations.filter((l) => l.verified && l.photos_approved).sort(compareCafesBudgetFirst)
    ).slice(0, 3);
  }, [isFeatureEnabled, userPrefs, recentlyViewedCafes, effectiveLocations, authenticated]);

  const sponsoredCafes = useMemo(() => {
    if (!isFeatureEnabled('promotions')) return [];
    const promotedFromRecords = activePromotions
      .map((promo) => effectiveLocations.find((l) => l.id === promo.cafe_id))
      .filter((loc): loc is NonNullable<typeof loc> => Boolean(loc));
    const seen = new Set(promotedFromRecords.map((l) => l.id));
    const fallbackFeatured = [...effectiveLocations]
      .filter(
        (l) =>
          l.featured &&
          !seen.has(l.id) &&
          !usedHomeCafeIds.has(l.id) &&
          !usedHomeBrandKeys.has(getCafeBrandKey(l.name))
      )
      .sort(compareCafesBudgetFirst);
    return [...promotedFromRecords, ...fallbackFeatured].slice(0, 3);
  }, [isFeatureEnabled, activePromotions, effectiveLocations, usedHomeCafeIds, usedHomeBrandKeys]);

  const activeAnnouncements = settings.announcements.filter((a) => a.active);

  const orderedSections = useMemo(() => {
    return [...settings.homepage_sections]
      .filter((s) => s.visible)
      .sort((a, b) => a.order - b.order);
  }, [settings.homepage_sections]);

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    trackPlatformEvent('search_performed', searchQuery.trim() || searchArea || 'home_search', '/discover');
    const params = new URLSearchParams();
    if (searchQuery.trim()) {
      params.set('q', searchQuery.trim());
      params.set('live', '1');
    }
    if (searchArea) params.set('area', searchArea);
    if (searchMode) params.set('mode', searchMode);
    const qs = params.toString();
    navigate(qs ? `/discover?${qs}` : '/discover');
  };

  const handleSmartMatchLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    params.set('purpose', matchPurpose);
    if (matchBudget !== 'any') params.set('budget', matchBudget);
    if (matchArea) params.set('area', matchArea);
    if (matchWifi) params.set('wifi', '1');
    if (matchSockets) params.set('sockets', '1');
    navigate(`/finder?${params.toString()}`);
  };

  const handleFindNearMe = async () => {
    await requestUserLocation();
    navigate('/discover?nearby=1');
  };

  const handleAreaSelect = (areaName: string) => {
    setActiveAreaTab(areaName);
    setHomeDirLimit(12);
    if (areaName === 'All') {
      setMapFocusCenter(null);
      return;
    }
    const matchWithCoords = effectiveLocations.find(
      (l) =>
        l.area.toLowerCase().includes(areaName.toLowerCase()) &&
        l.lat !== null &&
        l.lng !== null
    );
    if (matchWithCoords && matchWithCoords.lat !== null && matchWithCoords.lng !== null) {
      setMapFocusCenter({ lat: matchWithCoords.lat, lng: matchWithCoords.lng });
    }
  };

  const handleDiscoverAreaOnMaps = async (areaName: string) => {
    const center = await discoverCafesByAreaText(areaName);
    if (center) {
      setMapFocusCenter(center);
    }
  };

  const handleNewsletterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newsletterEmail.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setNewsletterState('error');
      setNewsletterMsg('Please enter a valid email address.');
      return;
    }

    setNewsletterState('submitting');
    setNewsletterMsg('');
    try {
      const res = await fetch('/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'newsletter',
          contactInfo: trimmed,
          notes: 'Weekly Bengaluru cafe dispatch opt-in from homepage',
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setNewsletterState('error');
        setNewsletterMsg(data.error || 'Could not save subscription.');
        return;
      }
      setNewsletterState('sent');
      setNewsletterMsg('Thank you — you are subscribed to our weekly Bengaluru cafe updates.');
      setNewsletterEmail('');
    } catch {
      setNewsletterState('error');
      setNewsletterMsg('Network error. Please try again.');
    }
  };

  const waConciergeUrl = buildWhatsAppUrl(
    `Hi ${settings.brand_name}! I'd like help finding a work or study cafe in Bengaluru.`,
    settings.whatsapp_number
  );

  const renderSection = (key: HomepageSectionKey) => {
    switch (key) {
      case 'hero': {
        const legacyHeroHeadings = new Set([
          'Find Your Perfect Cafe in Bengaluru.',
          'Find Your Perfect Workspace.',
          'Find Your Perfect Cafe. Work, Study & Relax.',
          'Best Cafes in Bengaluru — Coffee, Tea & Wi-Fi Spaces.',
        ]);
        const heroHeading =
          !settings.hero_tagline || legacyHeroHeadings.has(settings.hero_tagline)
            ? 'Find Your Perfect Cafe.'
            : settings.hero_tagline;
        const heroSub =
          !settings.hero_subtitle ||
          settings.hero_subtitle.startsWith("Discover Bengaluru's cafes for affordable coffee") ||
          settings.hero_subtitle === 'Discover cafes to work, study, meet and relax.' ||
          settings.hero_subtitle === 'Discover affordable, laptop-friendly cafes around Bengaluru.'
            ? 'Discover the best places to study, work, relax and enjoy coffee around Bengaluru.'
            : settings.hero_subtitle;

        return (
          <section
            key="hero"
            className="relative bg-[#261308] text-[#fff8ee] overflow-hidden"
          >
            {settings.hero_image_url && (
              <div className="absolute inset-0 pointer-events-none">
                <img
                  src={settings.hero_image_url}
                  alt=""
                  width={1600}
                  height={900}
                  loading="eager"
                  fetchPriority="high"
                  decoding="async"
                  className="w-full h-full object-cover opacity-25"
                />
                <div className="absolute inset-0 bg-gradient-to-b from-[#261308]/85 via-[#261308]/80 to-[#261308]" />
              </div>
            )}

            <div className="relative max-w-7xl mx-auto px-4 sm:px-6 pt-7 pb-9 sm:pt-14 sm:pb-14">
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] items-center gap-6 lg:gap-10">
                <div className="max-w-3xl space-y-4 sm:space-y-5">
                  <div className="flex items-center gap-3 sm:gap-4">
                    <img
                      src={OFFICIAL_BRAND_IMAGE_PATH}
                      alt={OFFICIAL_BRAND_IMAGE_ALT}
                      width={240}
                      height={240}
                      loading="eager"
                      fetchPriority="high"
                      decoding="sync"
                      className="lg:hidden w-28 h-28 sm:w-32 sm:h-32 rounded-2xl object-cover border-2 border-[#fb923c]/50 shadow-lg shrink-0 bg-[#3d1e0d]"
                    />
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#fb923c]">
                        {settings.hero_kicker && settings.hero_kicker !== 'Bengaluru Work & Study Cafes'
                          ? settings.hero_kicker
                          : 'Bengaluru · Mobile-First Cafe Discovery'}
                      </p>

                      <h1 className="font-serif-display text-3xl sm:text-5xl lg:text-[3.5rem] font-bold leading-[1.08] tracking-tight text-white text-balance">
                        {heroHeading}
                      </h1>
                    </div>
                  </div>

                  <p className="text-base sm:text-lg text-[#d6cbba] leading-relaxed max-w-xl">
                    {heroSub}
                  </p>

                  {/* Mobile-First One-Handed Action Row */}
                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3 pt-1">
                    <button
                      type="button"
                      onClick={handleFindNearMe}
                      className="inline-flex items-center justify-center gap-2 min-h-[46px] px-4 sm:px-5 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                    >
                      <LocateFixed className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{settings.hero_cta_secondary_label || 'Find Near Me'}</span>
                    </button>

                    <Link
                      to="/ask"
                      className="inline-flex items-center justify-center gap-2 min-h-[46px] px-4 sm:px-5 py-2.5 rounded-xl bg-white hover:bg-[#faf7f2] text-[#1c1613] text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                    >
                      <MessageSquare className="w-4 h-4 text-[#b45309] shrink-0" aria-hidden="true" />
                      <span>Ask CafeDesk</span>
                    </Link>

                    <Link
                      to="/finder"
                      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 sm:px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <SlidersHorizontal className="w-4 h-4 text-[#f59e0b] shrink-0" aria-hidden="true" />
                      <span>Smart Match</span>
                    </Link>

                    <Link
                      to="/discover?view=map"
                      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 sm:px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <MapIcon className="w-4 h-4 text-[#f59e0b] shrink-0" aria-hidden="true" />
                      <span>{settings.hero_cta_tertiary_label || 'Cafe Map'}</span>
                    </Link>
                  </div>
                </div>

                <div className="hidden lg:flex justify-end">
                  <div className="p-2 rounded-3xl bg-[#3d1e0d]/70 border border-[#fb923c]/35 shadow-2xl">
                    <img
                      src={OFFICIAL_BRAND_IMAGE_PATH}
                      alt={OFFICIAL_BRAND_IMAGE_ALT}
                      width={240}
                      height={240}
                      loading="eager"
                      fetchPriority="high"
                      decoding="sync"
                      className="w-56 h-56 xl:w-60 xl:h-60 rounded-2xl object-cover bg-[#3d1e0d]"
                    />
                  </div>
                </div>
              </div>

              {/* Integrated Warm Search Card */}
              <div className="mt-6 sm:mt-9 rounded-2xl bg-white text-[#1c1613] border border-[#e6ddd0] shadow-xs p-4 sm:p-6 space-y-4">
                <form
                  onSubmit={handleQuickSearch}
                  aria-label="Smart food and cafe discovery search"
                  className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                >
                  <div className="sm:col-span-5">
                    <label
                      htmlFor="home-search-q"
                      className="block text-xs font-medium text-[#5c4e45] mb-1.5"
                    >
                      Smart Cafe Search
                    </label>
                    <CafeAutocompleteSearch
                      id="home-search-q"
                      value={searchQuery}
                      onChange={setSearchQuery}
                      onSubmitQuery={(q) => {
                        trackPlatformEvent('search_performed', q, '/discover');
                        navigate(`/discover?q=${encodeURIComponent(q)}&live=1`);
                      }}
                      placeholder="Search coffee, cafes, areas, food..."
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:col-span-5 gap-3">
                    <div>
                      <label
                        htmlFor="home-search-area"
                        className="block text-xs font-medium text-[#5c4e45] mb-1.5"
                      >
                        Area
                      </label>
                      <select
                        id="home-search-area"
                        value={searchArea}
                        onChange={(e) => setSearchArea(e.target.value)}
                        className="w-full h-12 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs sm:text-sm font-medium text-[#1c1613]"
                      >
                        <option value="">All Bengaluru ({localities.length}+ areas)</option>
                        {BENGALURU_REGIONS.map((reg) => {
                          const regLocs = localitiesByRegion[reg] || [];
                          if (regLocs.length === 0) return null;
                          return (
                            <optgroup key={reg} label={reg}>
                              {regLocs.map((loc) => (
                                <option key={loc.slug} value={loc.name}>
                                  {loc.name}
                                </option>
                              ))}
                            </optgroup>
                          );
                        })}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="home-search-mode"
                        className="block text-xs font-medium text-[#5c4e45] mb-1.5"
                      >
                        Purpose
                      </label>
                      <select
                        id="home-search-mode"
                        value={searchMode}
                        onChange={(e) => setSearchMode(e.target.value)}
                        className="w-full h-12 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs sm:text-sm font-medium text-[#1c1613]"
                      >
                        <option value="">All purposes</option>
                        {BROWSING_MODES.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      className="w-full h-12 px-4 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Search</span>
                    </button>
                  </div>
                </form>

                {/* Quick Filter Chips — Wrapped cleanly (No Horizontal Scroll) */}
                <div className="pt-3 border-t border-[#e6ddd0] flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[#5c4e45] mr-1">
                    Quick filters:
                  </span>
                  {HOME_QUICK_FILTERS.map((qf) => {
                    const iconProps = {
                      className: 'w-3.5 h-3.5 text-[#b45309] shrink-0',
                      'aria-hidden': true as const,
                    };
                    const IconEl =
                      qf.id === 'coffee' || qf.id === 'tea' ? (
                        <Coffee {...iconProps} />
                      ) : qf.id === 'workspaces' ? (
                        <Laptop {...iconProps} />
                      ) : qf.id === 'budget' ? (
                        <IndianRupee {...iconProps} />
                      ) : qf.id === 'wifi' ? (
                        <Wifi {...iconProps} />
                      ) : qf.id === 'sockets' ? (
                        <Plug {...iconProps} />
                      ) : (
                        <Sparkles {...iconProps} />
                      );

                    const safeLabel =
                      menuPricingUnlocked
                        ? qf.label
                        : qf.id === 'tea'
                        ? 'Tea & Chai'
                        : qf.id === 'coffee'
                        ? 'Coffee & Kaapi'
                        : qf.id === 'snacks'
                        ? 'Snacks & Bakeries'
                        : qf.id === 'budget'
                        ? 'Budget Spots'
                        : qf.label;

                    const safeTo =
                      menuPricingUnlocked
                        ? qf.to
                        : qf.id === 'tea'
                        ? '/discover?q=Tea'
                        : qf.id === 'coffee'
                        ? '/discover?q=Coffee'
                        : qf.id === 'snacks'
                        ? '/discover?category=snacks'
                        : qf.id === 'budget'
                        ? '/discover?mode=budget'
                        : qf.to;

                    return (
                      <Link
                        key={qf.id}
                        to={safeTo}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl bg-[#faf7f2] hover:bg-[#fef3c7] border border-[#e6ddd0] text-xs font-medium text-[#1c1613] transition-colors"
                      >
                        {IconEl}
                        <span>{safeLabel}</span>
                      </Link>
                    );
                  })}
                  <Link
                    to="/discover?family=1"
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl bg-[#faf7f2] hover:bg-[#fef3c7] border border-[#e6ddd0] text-xs font-medium text-[#1c1613] transition-colors"
                  >
                    <Users className="w-3.5 h-3.5 text-[#1b4d3e] shrink-0" aria-hidden="true" />
                    <span>Family-Friendly</span>
                  </Link>
                  <Link
                    to="/discover?category=desserts"
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl bg-[#faf7f2] hover:bg-[#fef3c7] border border-[#e6ddd0] text-xs font-medium text-[#1c1613] transition-colors"
                  >
                    <Utensils className="w-3.5 h-3.5 text-[#b45309] shrink-0" aria-hidden="true" />
                    <span>Desserts &amp; Cakes</span>
                  </Link>
                </div>
              </div>
            </div>
          </section>
        );
      }

      case 'announcements':
        if (activeAnnouncements.length === 0) return null;
        return (
          <section
            key="announcements"
            aria-label="Announcements and updates"
            className="bg-[#f3ede3] border-b border-[#e6ddd0]"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {activeAnnouncements.map((ann) => (
                  <Link
                    key={ann.id}
                    to={ann.link || '/discover'}
                    className="flex items-start justify-between gap-4 p-4 rounded-2xl bg-white border border-[#e6ddd0] hover:border-[#b45309]/40 transition-colors"
                  >
                    <div className="space-y-1">
                      <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#fef3c7] text-[#92400e] text-[10px] font-semibold uppercase tracking-wider">
                        {ann.badge || 'Discovery Guide'}
                      </span>
                      <h2 className="font-serif-display text-lg font-bold text-[#1c1613]">
                        {ann.title}
                      </h2>
                      <p className="text-sm text-[#5c4e45]">{ann.detail}</p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#b45309] shrink-0 mt-1" aria-hidden="true" />
                  </Link>
                ))}
              </div>
            </div>
          </section>
        );

      case 'locations': {
        const cotw = settings.cafe_of_the_week;
        const featuredWeekCafe =
          cotw && cotw.enabled !== false
            ? effectiveLocations.find(
                (l) =>
                  (cotw.cafe_slug && l.slug === cotw.cafe_slug) ||
                  (cotw.cafe_id && l.id === cotw.cafe_id)
              ) || effectiveLocations.find((l) => l.featured && l.photos_approved && l.photos.length > 0)
            : null;
        const featuredWeekPhoto =
          featuredWeekCafe && featuredWeekCafe.photos_approved && featuredWeekCafe.photos.length > 0
            ? featuredWeekCafe.photos[0]
            : null;

        return (
          <div key="locations">
            {/* Local Discovery Categories + Cafe of the Week + Ask CafeDesk + Find My Perfect Cafe */}
            <section
              aria-labelledby="home-locations-heading"
              className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-14 space-y-10 sm:space-y-12"
            >
              {/* Ask CafeDesk & Study Community Mobile-First Launch Row */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Link
                  to="/ask"
                  className="p-5 rounded-2xl bg-[#1c1613] text-[#faf7f2] hover:bg-[#312722] flex items-center justify-between gap-4 transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-semibold text-[#f59e0b]">
                      AI Discovery Assistant
                    </p>
                    <h2 className="font-serif-display text-xl sm:text-2xl font-bold text-white">
                      Ask CafeDesk
                    </h2>
                    <p className="text-xs sm:text-sm text-[#d6cbba] line-clamp-2">
                      Ask for quiet study corners near Jalahalli, budget cafes under ₹200, or
                      laptop-friendly spots with sockets.
                    </p>
                  </div>
                  <ArrowRight className="w-5 h-5 text-[#f59e0b] shrink-0" aria-hidden="true" />
                </Link>

                <Link
                  to="/community"
                  className="p-5 rounded-2xl bg-white border border-[#e6ddd0] hover:border-[#b45309] flex items-center justify-between gap-4 transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-semibold text-[#1b4d3e]">
                      Peer Tips &amp; Check-Ins
                    </p>
                    <h2 className="font-serif-display text-xl sm:text-2xl font-bold text-[#1c1613]">
                      Study Community
                    </h2>
                    <p className="text-xs sm:text-sm text-[#5c4e45] line-clamp-2">
                      Browse real Wi-Fi notes, socket updates, and affordable picks shared by
                      Bengaluru students and remote workers.
                    </p>
                  </div>
                  <ArrowRight className="w-5 h-5 text-[#b45309] shrink-0" aria-hidden="true" />
                </Link>
              </div>

              {/* Admin-Configurable Cafe of the Week Spotlight */}
              {featuredWeekCafe && (
                <div className="rounded-2xl bg-white border border-[#e6ddd0] overflow-hidden shadow-xs grid grid-cols-1 lg:grid-cols-12 items-stretch">
                  {featuredWeekPhoto && (
                    <Link
                      to={getCafeDetailRoute(featuredWeekCafe.slug, authenticated)}
                      className="lg:col-span-5 block relative aspect-[16/10] lg:aspect-auto lg:min-h-[260px] bg-[#f3ede3]"
                    >
                      <ResilientPhoto
                        src={featuredWeekPhoto}
                        alt={`${featuredWeekCafe.name} in ${featuredWeekCafe.area}, Bengaluru`}
                        width={800}
                        height={520}
                        className="w-full h-full"
                        imgClassName="w-full h-full object-cover"
                      />
                    </Link>
                  )}
                  <div
                    className={`${
                      featuredWeekPhoto ? 'lg:col-span-7' : 'lg:col-span-12'
                    } p-5 sm:p-7 flex flex-col justify-between space-y-4`}
                  >
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-[#b45309]">
                        Cafe of the Week · {featuredWeekCafe.area}
                      </p>
                      <h2 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
                        {featuredWeekCafe.name}
                      </h2>
                      <p className="text-sm text-[#5c4e45] leading-relaxed">
                        {cotw?.headline_reason || featuredWeekCafe.verdict}
                      </p>
                      {(cotw?.highlights && cotw.highlights.length > 0) && (
                        <p className="text-xs font-medium text-[#1b4d3e]">
                          {cotw.highlights.join(' · ')}
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-[#e6ddd0] flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-[#5c4e45] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        {featuredWeekCafe.avg_cost_per_person !== null && (
                          <span className="font-mono-data tabular-nums font-semibold text-[#1c1613]">
                            ~₹{featuredWeekCafe.avg_cost_per_person} avg
                          </span>
                        )}
                        {featuredWeekCafe.wifi_available === 'yes' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Wi-Fi Available</span>
                          </>
                        )}
                        {featuredWeekCafe.laptop_friendly && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Laptop-Friendly</span>
                          </>
                        )}
                      </div>

                      <Link
                        to={getCafeDetailRoute(featuredWeekCafe.slug, authenticated)}
                        className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#1c1613] hover:bg-[#b45309] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                      >
                        <span>View Details</span>
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </div>
              )}

              {/* Compact Explore Cafe Option + Local Food & Workspace Category Shortcuts */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Link
                    to="/discover"
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold transition-colors"
                  >
                    <span>Explore All Cafes</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                  <Link
                    to="/discover?nearby=1"
                    className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-semibold text-[#1b4d3e] hover:underline"
                  >
                    <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Discover live shops &amp; cafes nearby &rarr;</span>
                  </Link>
                </div>

                <div className="bg-white rounded-2xl border border-[#e6ddd0] p-4 sm:p-5 space-y-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#b45309]">
                    Browse Real Local Spots via CafeDesk &amp; Google Maps
                  </p>
                  <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
                    {DISCOVERY_CATEGORY_TABS.map((cat) => (
                      <Link
                        key={cat.id}
                        to={cat.id === 'all' ? '/discover' : `/discover?category=${cat.id}`}
                        className="min-h-[44px] px-2.5 py-2 rounded-xl bg-[#faf7f2] hover:bg-[#fef3c7] border border-[#e6ddd0] hover:border-[#b45309]/50 text-xs font-semibold text-[#1c1613] flex items-center justify-center text-center transition-colors"
                      >
                        {cat.label}
                      </Link>
                    ))}
                  </div>
                </div>
              </div>

              {/* Smart Cafe Match ("Find My Perfect Cafe") */}
              <form
                onSubmit={handleSmartMatchLaunch}
                className="bg-white rounded-2xl border border-[#e6ddd0] p-5 sm:p-6 shadow-xs flex flex-col justify-between space-y-5"
              >
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#1b4d3e]">
                      Smart Cafe Match
                    </p>
                    <h2 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
                      Find My Perfect Cafe
                    </h2>
                    <p className="text-xs sm:text-sm text-[#5c4e45]">
                      Answer 4 quick questions and we will rank the best Bengaluru cafes for your session.
                    </p>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <p className="text-xs font-semibold text-[#5c4e45] mb-2">
                        1. What are you looking to do today?
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {[
                          { id: 'studying' as const, label: 'Study' },
                          { id: 'working' as const, label: 'Work' },
                          { id: 'meeting' as const, label: 'Meet Friends' },
                          { id: 'relaxing' as const, label: 'Relax' },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setMatchPurpose(opt.id)}
                            className={`min-h-[40px] px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                              matchPurpose === opt.id
                                ? 'bg-[#1c1613] text-white border-[#1c1613]'
                                : 'bg-[#faf7f2] text-[#1c1613] border-[#e6ddd0] hover:border-[#b45309]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="home-match-budget" className="block text-xs font-semibold text-[#5c4e45] mb-1.5">
                          2. What is your budget?
                        </label>
                        <select
                          id="home-match-budget"
                          value={matchBudget}
                          onChange={(e) => setMatchBudget(e.target.value as typeof matchBudget)}
                          className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs sm:text-sm font-medium text-[#1c1613]"
                        >
                          <option value="any">Any budget</option>
                          <option value="under-100">Under ₹100</option>
                          <option value="under-200">Under ₹200</option>
                          <option value="under-300">Under ₹300</option>
                          <option value="under-500">Under ₹500</option>
                        </select>
                      </div>

                      <div>
                        <label htmlFor="home-match-area" className="block text-xs font-semibold text-[#5c4e45] mb-1.5">
                          3. Which area do you prefer?
                        </label>
                        <select
                          id="home-match-area"
                          value={matchArea}
                          onChange={(e) => setMatchArea(e.target.value)}
                          className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs sm:text-sm font-medium text-[#1c1613]"
                        >
                          <option value="">Any Bengaluru area</option>
                          {BENGALURU_AREAS.map((areaName) => (
                            <option key={areaName} value={areaName}>
                              {areaName}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <p className="text-xs font-semibold text-[#5c4e45] mb-2">
                        4. Do you need Wi-Fi &amp; charging sockets?
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setMatchWifi((v) => !v)}
                          className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                            matchWifi
                              ? 'bg-[#1b4d3e] text-white border-[#1b4d3e]'
                              : 'bg-[#faf7f2] text-[#1c1613] border-[#d6cbba]'
                          }`}
                        >
                          <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Wi-Fi Needed</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setMatchSockets((v) => !v)}
                          className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                            matchSockets
                              ? 'bg-[#1b4d3e] text-white border-[#1b4d3e]'
                              : 'bg-[#faf7f2] text-[#1c1613] border-[#d6cbba]'
                          }`}
                        >
                          <Plug className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Charging Sockets Needed</span>
                        </button>
                      </div>
                    </div>
                  </div>

                <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-[#e6ddd0]">
                  <span className="text-xs text-[#5c4e45]">
                    Uses verified Bengaluru workspace &amp; budget records
                  </span>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-xs sm:text-sm font-semibold transition-colors"
                  >
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                    <span>Find My Perfect Cafe</span>
                  </button>
                </div>
              </form>

              {/* Budget Finder Bar (Under ₹100, Under ₹200, Under ₹300, Under ₹500) */}
              <div className="bg-[#f3ede3] rounded-2xl border border-[#e6ddd0] p-4 sm:p-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#1b4d3e]">
                      Budget Finder
                    </p>
                    <p className="font-serif-display text-lg sm:text-xl font-bold text-[#1c1613]">
                      Browse Bengaluru cafes by average budget
                    </p>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const val = Number(customMaxBudget);
                      if (Number.isFinite(val) && val > 0) {
                        trackPlatformEvent('search_performed', `maxPrice:${Math.round(val)}`, '/discover');
                        navigate(`/discover?maxPrice=${Math.round(val)}`);
                      }
                    }}
                    className="flex items-center gap-2 shrink-0"
                  >
                    <label htmlFor="home-custom-max-budget" className="sr-only">
                      Custom max budget in rupees
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#5c4e45]">
                        ₹
                      </span>
                      <input
                        id="home-custom-max-budget"
                        type="number"
                        min={20}
                        max={2000}
                        value={customMaxBudget}
                        onChange={(e) => setCustomMaxBudget(e.target.value)}
                        placeholder="Max ₹ (e.g. 250)"
                        className="w-40 h-10 pl-7 pr-3 rounded-xl bg-white border border-[#d6cbba] text-xs font-semibold text-[#1c1613] placeholder:text-[#8c7a6b]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="h-10 px-4 rounded-xl bg-[#1c1613] hover:bg-[#b45309] text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors"
                    >
                      <span>Filter</span>
                    </button>
                  </form>
                </div>

                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'under-100', label: 'Under ₹100' },
                    { id: 'under-200', label: 'Under ₹200' },
                    { id: 'under-300', label: 'Under ₹300' },
                    { id: 'under-500', label: 'Under ₹500' },
                    { id: '300-plus', label: '₹300+ Specialty' },
                  ].map((b) => (
                    <Link
                      key={b.id}
                      to={`/discover?budget=${b.id}`}
                      onClick={() => trackPlatformEvent('search_performed', b.label, '/discover')}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white hover:bg-[#1c1613] hover:text-white border border-[#e6ddd0] text-xs font-semibold text-[#1c1613] inline-flex items-center transition-colors"
                    >
                      {b.label}
                    </Link>
                  ))}
                  {!menuPricingUnlocked && (
                    <Link
                      to="/pricing"
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#fef3c7] border border-[#fde68a] text-xs font-semibold text-[#92400e] inline-flex items-center gap-1.5"
                    >
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      <span>Itemized food &amp; drink prices unlocked with Premium</span>
                    </Link>
                  )}
                </div>
              </div>

              {/* 12 Budget-First Local Discovery Sections (Vertical Grids Only) */}
              <div className="space-y-10">
                {budgetDiscoveryShelves.map((shelf) => (
                  <div key={shelf.id} id={shelf.id} className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 border-b border-[#e6ddd0] pb-3">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#b45309] mb-0.5">
                          {shelf.eyebrow}
                        </p>
                        <h2 className="font-serif-display text-2xl sm:text-[1.75rem] font-bold text-[#1c1613]">
                          {shelf.title}
                        </h2>
                        <p className="text-xs sm:text-sm text-[#5c4e45] mt-0.5">{shelf.subtitle}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {shelf.showLiveButton && (
                          <button
                            type="button"
                            disabled={nearbyLoading}
                            onClick={() =>
                              void discoverCafesNear(
                                userLocation ?? BENGALURU_CENTER,
                                userLocation ? 'Near You' : 'Bengaluru',
                                5000,
                                'all'
                              )
                            }
                            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#ecfdf5] hover:bg-[#d1fae5] border border-[#a7f3d0] text-[#1b4d3e] text-xs font-semibold transition-colors disabled:opacity-60"
                          >
                            <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {nearbyLoading
                                ? 'Loading...'
                                : nearbyPlaces.length > 0
                                ? `Live Places (${nearbyPlaces.length})`
                                : 'Load Live Google Places'}
                            </span>
                          </button>
                        )}
                        <Link
                          to={shelf.to}
                          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-[#d6cbba] hover:border-[#b45309] text-xs font-semibold text-[#1c1613] transition-colors whitespace-nowrap"
                        >
                          <span>See all</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
                      {shelf.cards.map(({ loc, matchedItems }) => (
                        <div key={`${shelf.id}-${loc.id}`} className="flex flex-col">
                          <LocationCard location={loc} matchedMenuItems={matchedItems} />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Instant Discovery Mode Shortcuts — Zero Duplicate Cafe Cards */}
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#b45309] mb-1">
                      Instant Discovery Modes
                    </p>
                    <h2 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
                      Pick what fits your mood today
                    </h2>
                  </div>
                  <Link
                    to="/finder"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#b45309] hover:underline self-start sm:self-auto"
                  >
                    <Compass className="w-4 h-4" aria-hidden="true" />
                    <span>Interactive Cafe Finder &rarr;</span>
                  </Link>
                </div>

                <div className="flex flex-wrap gap-2">
                  {discoveryModeSummaries.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSpotlightTab(tab.id)}
                      className={`min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold border transition-colors ${
                        spotlightTab === tab.id
                          ? 'bg-[#1c1613] text-white border-[#1c1613]'
                          : 'bg-white text-[#5c4e45] border-[#e6ddd0] hover:border-[#b45309] hover:text-[#1c1613]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {spotlightModeMeta && (
                  <div className="p-5 sm:p-6 rounded-2xl bg-white border border-[#e6ddd0] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#b45309]">
                        {spotlightModeMeta.count} Bengaluru spots match this filter
                      </p>
                      <h3 className="font-serif-display text-xl font-bold text-[#1c1613]">
                        {spotlightModeMeta.label}
                      </h3>
                      <p className="text-xs sm:text-sm text-[#5c4e45]">
                        {spotlightModeMeta.subtitle} — sorted from lowest price to upper budget.
                      </p>
                    </div>
                    <Link
                      to={spotlightModeMeta.to}
                      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-xs sm:text-sm font-semibold transition-colors shrink-0 whitespace-nowrap"
                    >
                      <span>View {spotlightModeMeta.label}</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  </div>
                )}
              </div>

              {/* Personalised & Recently Viewed Strip */}
              {isFeatureEnabled('personalisation') && personalisedPicks.length > 0 && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#e6ddd0] pb-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#1b4d3e] mb-0.5">
                        {recentlyViewedCafes.length > 0
                          ? 'Recently Viewed & Nearby Matches'
                          : 'Personalised For Your Bengaluru Exploring'}
                      </p>
                      <h2 className="font-serif-display text-2xl sm:text-[1.75rem] font-bold text-[#1c1613]">
                        {user
                          ? `Picked for ${user.name.split(' ')[0]}`
                          : 'Continue exploring where you left off'}
                      </h2>
                    </div>
                    <Link
                      to="/account"
                      className="text-xs font-semibold text-[#b45309] hover:underline underline-offset-4"
                    >
                      Manage taste &amp; privacy settings &rarr;
                    </Link>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
                    {personalisedPicks.map((loc) => (
                      <div key={`pers-${loc.id}`} className="flex flex-col">
                        <LocationCard location={loc} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Curated Bengaluru Collections — Balanced 3x2 Responsive Grid */}
              <div className="space-y-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#b45309] mb-1">
                    Curated Collections
                  </p>
                  <h2 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
                    Editorial Bengaluru cafe trails
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {CURATED_COLLECTIONS.map((col) => {
                    const count = effectiveLocations.filter(col.match).length;
                    return (
                      <Link
                        key={col.id}
                        to={col.to}
                        className="w-full p-5 rounded-2xl bg-white border border-[#e6ddd0] hover:border-[#b45309]/50 shadow-xs flex flex-col justify-between space-y-4 transition-colors"
                      >
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#1b4d3e]">
                            {col.areaLabel}
                          </span>
                          <h3 className="font-serif-display text-lg font-bold text-[#1c1613] leading-snug">
                            {col.title}
                          </h3>
                          <p className="text-xs text-[#5c4e45] leading-relaxed">
                            {col.subtitle}
                          </p>
                        </div>
                        <div className="pt-3 border-t border-[#e6ddd0] flex items-center justify-between text-xs font-semibold text-[#b45309]">
                          <span className="font-mono-data">{count} cafes</span>
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </div>

              {/* Sponsored Partner Spotlight — Transparent Paid Placement */}
              {isFeatureEnabled('promotions') && sponsoredCafes.length > 0 && (
                <div className="p-5 sm:p-7 rounded-2xl bg-[#f3ede3] border border-[#e6ddd0] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#b45309] mb-1">
                        Sponsored · Paid Placement Never Affects Quality Scores
                      </p>
                      <h2 className="font-serif-display text-xl sm:text-2xl font-bold text-[#1c1613]">
                        Featured partner cafes in Bengaluru
                      </h2>
                    </div>
                    <Link
                      to="/partner-portal"
                      className="text-xs font-semibold text-[#b45309] hover:underline underline-offset-4"
                    >
                      Claim or promote your cafe &rarr;
                    </Link>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {sponsoredCafes.map((sp) => (
                      <Link
                        key={`sp-${sp.id}`}
                        to={getCafeDetailRoute(sp.slug, authenticated)}
                        className="p-4 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309]/50 space-y-1.5 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-[#b45309]">Sponsored</span>
                          <span className="font-medium text-[#5c4e45]">{sp.area}</span>
                        </div>
                        <p className="font-serif-display text-lg font-bold text-[#1c1613]">
                          {sp.name}
                        </p>
                        <p className="text-xs text-[#5c4e45] line-clamp-2">{sp.verdict}</p>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Directory by Locality Section — Vertical Scrolling Only */}
            <section className="bg-[#f3ede3]/60 border-y border-[#e6ddd0]">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-8">
                <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
                  <div className="space-y-2 max-w-2xl">
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#b45309]">
                      09 · Explore Cafes by Location
                    </p>
                    <h2
                      id="home-locations-heading"
                      className="font-serif-display text-3xl sm:text-4xl font-bold text-[#1c1613]"
                    >
                      Explore Cafes by Location
                    </h2>
                    <p className="text-sm sm:text-base text-[#5c4e45]">
                      Browse Jalahalli, Nagasandra, Hesaraghatta, Yelahanka, Koramangala, Indiranagar,
                      and 25+ Bengaluru neighbourhoods — affordable cafes, study corners, Wi-Fi, and sockets.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    {hasPlus && user && (
                      <Link
                        to="/account"
                        className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-1.5 rounded-xl bg-white border border-[#e6ddd0] text-xs font-semibold text-[#1c1613] hover:border-[#b45309] whitespace-nowrap"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                        <span>For You ({user.name.split(' ')[0]})</span>
                      </Link>
                    )}
                    <Link
                      to="/discover"
                      className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                    >
                      <span>Open Full Discovery ({locations.length}+)</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  </div>
                </div>

                {/* 6-Region Filter Bar + Quick-Jump Neighbourhoods */}
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {(['All', ...BENGALURU_REGIONS] as const).map((regName) => (
                      <button
                        key={regName}
                        type="button"
                        onClick={() => {
                          setActiveRegionTab(regName);
                          setActiveAreaTab('All');
                        }}
                        className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                          activeRegionTab === regName && activeAreaTab === 'All'
                            ? 'bg-[#1b4d3e] text-white border-[#1b4d3e]'
                            : 'bg-white text-[#5c4e45] border-[#e6ddd0] hover:border-[#1b4d3e] hover:text-[#1c1613]'
                        }`}
                      >
                        {regName === 'All'
                          ? `All Regions (${localities.length}+)`
                          : `${regName} (${(localitiesByRegion[regName] || []).length})`}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleAreaSelect('All')}
                      className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-semibold border transition-colors ${
                        activeAreaTab === 'All'
                          ? 'bg-[#1c1613] text-white border-[#1c1613]'
                          : 'bg-white text-[#5c4e45] border-[#e6ddd0] hover:border-[#b45309] hover:text-[#1c1613]'
                      }`}
                    >
                      All {activeRegionTab === 'All' ? 'Bengaluru' : activeRegionTab}
                    </button>
                    {(activeRegionTab === 'All'
                      ? localities.filter((l) =>
                          [
                            'Jalahalli',
                            'Nagasandra',
                            'Hesaraghatta',
                            'Peenya',
                            'Yelahanka',
                            'BEL Road',
                            'RR Nagar',
                            'Kengeri',
                            'Rajajinagar',
                            'Jayanagar',
                            'JP Nagar',
                            'Banashankari',
                            'HSR Layout',
                            'Koramangala',
                            'Indiranagar',
                            'Whitefield',
                            'Marathahalli',
                            'KR Puram',
                            'Electronic City',
                            'Sarjapur Road',
                            'Church Street',
                          ].includes(l.name)
                        )
                      : localitiesByRegion[activeRegionTab] || []
                    ).map((loc) => (
                      <button
                        key={loc.slug}
                        type="button"
                        onClick={() => handleAreaSelect(loc.name)}
                        className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-semibold border transition-colors ${
                          activeAreaTab === loc.name
                            ? 'bg-[#1c1613] text-white border-[#1c1613]'
                            : 'bg-white text-[#5c4e45] border-[#e6ddd0] hover:border-[#b45309] hover:text-[#1c1613]'
                        }`}
                      >
                        {loc.name}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-[#5c4e45]">
                  {activeAreaTab === 'All'
                    ? `Browse ${localities.length}+ neighbourhoods across North, South, East, West, Central, and Outer Bengaluru — including residential and outer hubs. Select any neighbourhood to explore verified listings and live Google Places.`
                    : `Showing ${areaSortedLocations.length} cafes in ${activeAreaTab}, ordered from lowest price to upper budget.`}
                </p>

                {activeAreaTab === 'All' ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
                    {areaSummaryTiles.map((tile) => (
                      <button
                        key={tile.slug}
                        type="button"
                        onClick={() => navigate(`/discover?area=${encodeURIComponent(tile.areaName)}`)}
                        className="p-4 rounded-2xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-left flex flex-col justify-between gap-2 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#1b4d3e] block">
                              {tile.region.replace(' Bengaluru', '')}
                            </span>
                            <span className="font-serif-display text-base font-bold text-[#1c1613]">
                              {tile.areaName}
                            </span>
                          </div>
                          <ArrowRight className="w-4 h-4 text-[#b45309] shrink-0 mt-1" aria-hidden="true" />
                        </div>
                        <p className="text-xs text-[#5c4e45]">
                          {tile.count > 0
                            ? `${tile.count} verified`
                            : tile.indexedCount > 0
                            ? `${tile.indexedCount} indexed`
                            : 'Explore via Google Maps'}
                          {tile.count > 0 && tile.indexedCount > 0
                            ? ` · ${tile.indexedCount} live`
                            : ''}
                          {menuPricingUnlocked && tile.minAvg !== null ? ` · ₹${tile.minAvg} avg` : ''}
                        </p>
                      </button>
                    ))}
                  </div>
                ) : filteredHomeLocations.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-[#e6ddd0] p-6 sm:p-8 text-center space-y-3">
                    <p className="text-base font-semibold text-[#1c1613]">
                      No curated listings yet in {activeAreaTab}
                    </p>
                    <p className="text-sm text-[#5c4e45]">
                      Search Google Maps live to discover cafes around {activeAreaTab}, or suggest
                      your favourite spot.
                    </p>
                    <div className="flex flex-wrap justify-center gap-3 pt-1">
                      <button
                        type="button"
                        disabled={nearbyLoading}
                        onClick={() => handleDiscoverAreaOnMaps(activeAreaTab)}
                        className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#1b4d3e] hover:bg-[#133a2e] text-white text-xs font-semibold transition-colors"
                      >
                        <MapPin className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {nearbyLoading
                            ? 'Searching Google Maps...'
                            : `Discover Live Cafes in ${activeAreaTab}`}
                        </span>
                      </button>
                      <Link
                        to={`/submit?area=${encodeURIComponent(activeAreaTab)}`}
                        className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] text-[#1c1613] text-xs font-semibold"
                      >
                        <PlusCircle className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                        <span>Suggest a {activeAreaTab} Cafe</span>
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
                      {filteredHomeLocations.map((loc) => (
                        <div key={loc.id} className="flex flex-col">
                          <LocationCard location={loc} />
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-3">
                      {areaSortedLocations.length > filteredHomeLocations.length && (
                        <button
                          type="button"
                          onClick={() => setHomeDirLimit((n) => n + 12)}
                          className="inline-flex items-center justify-center min-h-[44px] px-6 py-2.5 rounded-xl bg-white border border-[#d6cbba] hover:border-[#b45309] text-[#1c1613] text-xs sm:text-sm font-semibold transition-colors"
                        >
                          Load More Cafes ({areaSortedLocations.length - filteredHomeLocations.length} more)
                        </button>
                      )}
                      <Link
                        to={`/discover?area=${encodeURIComponent(activeAreaTab)}`}
                        className="inline-flex items-center gap-2 min-h-[44px] px-6 py-2.5 rounded-xl bg-[#1c1613] hover:bg-[#312722] text-white text-xs sm:text-sm font-semibold transition-colors"
                      >
                        <span>Explore All {activeAreaTab} &amp; Live Google Places</span>
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                )}

                {/* Interactive Bengaluru Map Section */}
                <div className="pt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="font-serif-display text-2xl font-bold text-[#1c1613]">
                      Interactive Bengaluru Cafe Map
                    </h3>
                    <Link
                      to="/discover?view=map"
                      className="text-xs font-semibold text-[#b45309] hover:underline underline-offset-4"
                    >
                      Open full map explorer &rarr;
                    </Link>
                  </div>
                  <DeferredHomeCafeMap
                    curatedLocations={effectiveLocations}
                    googleCafes={nearbyPlaces}
                    userLocation={userLocation}
                    focusCenter={mapFocusCenter}
                    selectedArea={activeAreaTab === 'All' ? '' : activeAreaTab}
                    onSelectArea={(val) => handleAreaSelect(val || 'All')}
                    onRequestNearMe={handleFindNearMe}
                    heightClassName="h-[380px]"
                  />
                </div>

                {/* Crawl-Friendly Bengaluru Neighbourhoods, Category Guides & Editorial Index */}
                <div className="pt-8 border-t border-[#e6ddd0] space-y-6">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="max-w-3xl space-y-1.5">
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#1b4d3e]">
                        Bengaluru Local Discovery Index
                      </p>
                      <h3 className="font-serif-display text-2xl font-bold text-[#1c1613]">
                        Best cafes in Bangalore &amp; Bengaluru by area, Wi-Fi &amp; budget
                      </h3>
                      <p className="text-sm text-[#5c4e45] leading-relaxed">
                        CafeDesk maps affordable cafes, coffee shops, tea stalls, bakeries, study
                        spots, and laptop-friendly workspaces with Wi-Fi and charging sockets across
                        every Bengaluru zone — from Koramangala and Indiranagar to North and West
                        corridors.
                      </p>
                    </div>
                    <Link
                      to="/guides"
                      className="text-xs font-semibold text-[#b45309] hover:underline underline-offset-4 shrink-0"
                    >
                      Read all editorial guides ({TOTAL_LOCAL_GUIDES_COUNT}) &rarr;
                    </Link>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 space-y-3">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#b45309]">
                        Bengaluru Cafe Categories &amp; Budget Guides
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
                        {HOME_SEO_CATEGORY_LINKS.map((p) => (
                            <Link
                              key={p.slug}
                              to={p.path}
                              className="group flex items-center justify-between py-1.5 border-b border-[#f3ede3] text-xs font-medium text-[#1c1613] hover:text-[#b45309] transition-colors"
                            >
                              <span className="truncate">{p.kicker}</span>
                              <ArrowRight
                                className="w-3.5 h-3.5 text-[#a89a8e] group-hover:text-[#b45309] shrink-0"
                                aria-hidden="true"
                              />
                            </Link>
                          ))}
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 space-y-3">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#1b4d3e]">
                        Bengaluru Neighbourhood Directories
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2">
                        {[
                          { label: 'Jalahalli', path: '/cafes-in-jalahalli' },
                          { label: 'Hesaraghatta', path: '/cafes-in-hesaraghatta' },
                          { label: 'Nagasandra', path: '/cafes-in-nagasandra' },
                          { label: 'Peenya', path: '/cafes-in-peenya' },
                          { label: 'Yelahanka', path: '/cafes-in-yelahanka' },
                          { label: 'Mathikere', path: '/cafes-in-mathikere' },
                          { label: 'Koramangala', path: '/cafes-in-koramangala' },
                          { label: 'Indiranagar', path: '/cafes-in-indiranagar' },
                          { label: 'HSR Layout', path: '/cafes-in-hsr-layout' },
                          { label: 'Jayanagar', path: '/cafes-in-jayanagar' },
                          { label: 'Whitefield', path: '/cafes-in-whitefield' },
                          { label: 'MG Road', path: '/cafes-in-mg-road' },
                          { label: 'Rajajinagar', path: '/cafes-in-rajajinagar' },
                          { label: 'Electronic City', path: '/cafes-in-electronic-city' },
                          { label: 'Malleshwaram', path: '/cafes-in-malleshwaram' },
                        ].map((locLink) => (
                          <Link
                            key={locLink.path}
                            to={locLink.path}
                            className="py-1.5 border-b border-[#f3ede3] text-xs font-medium text-[#1c1613] hover:text-[#1b4d3e] hover:underline underline-offset-4 truncate transition-colors"
                          >
                            Cafes in {locLink.label}
                          </Link>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        );
      }

      case 'experience':
        if (!settings.editorial_gallery || settings.editorial_gallery.length === 0) return null;
        return (
          <section
            key="experience"
            aria-labelledby="home-experience-heading"
            className="bg-[#faf7f2]"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8 sm:mb-10">
                <div className="space-y-1.5 max-w-2xl">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#b45309]">
                    Craft &amp; Atmosphere
                  </p>
                  <h2
                    id="home-experience-heading"
                    className="font-serif-display text-3xl sm:text-4xl font-bold text-[#1c1613]"
                  >
                    Specialty coffee meets quiet productivity
                  </h2>
                </div>
                <Link
                  to="/about"
                  className="text-sm font-semibold text-[#b45309] hover:underline underline-offset-4 whitespace-nowrap"
                >
                  About our directory &rarr;
                </Link>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
                {settings.editorial_gallery.map((item, idx) => (
                  <div key={`${item.url}-${idx}`}>
                    <figure className="bg-white rounded-2xl border border-[#e6ddd0] overflow-hidden shadow-xs">
                      <ResilientPhoto
                        src={item.url}
                        alt={item.alt}
                        width={800}
                        height={600}
                        className="w-full aspect-[4/3]"
                        imgClassName="w-full h-full object-cover"
                      />
                      {item.caption && (
                        <figcaption className="p-4 text-sm font-semibold text-[#1c1613] border-t border-[#e6ddd0]">
                          {item.caption}
                        </figcaption>
                      )}
                    </figure>
                  </div>
                ))}
              </div>
            </div>
          </section>
        );

      case 'services':
        return (
          <section
            key="services"
            aria-labelledby="home-services-heading"
            className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
              <div className="lg:col-span-5">
                <ResilientPhoto
                  src={settings.services_image_url}
                  alt="Remote worker enjoying sunlit window desk with power outlets and specialty cold brew"
                  width={800}
                  height={600}
                  className="w-full h-full min-h-[300px] rounded-2xl border border-[#e6ddd0] shadow-xs"
                  imgClassName="w-full h-full object-cover"
                />
              </div>

              <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#1b4d3e]">
                    Discovery Standards
                  </p>
                  <h2
                    id="home-services-heading"
                    className="font-serif-display text-3xl sm:text-4xl font-bold text-[#1c1613]"
                  >
                    {settings.services_heading}
                  </h2>
                  <p className="text-base text-[#5c4e45] leading-relaxed">
                    {settings.services_subtitle}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {settings.services_items.map((srv) => (
                    <div
                      key={srv.title}
                      className="p-5 rounded-2xl bg-white border border-[#e6ddd0] space-y-2 h-full"
                    >
                      <h3 className="font-serif-display text-lg font-bold text-[#1c1613]">
                        {srv.title}
                      </h3>
                      <p className="text-sm text-[#5c4e45] leading-relaxed">{srv.description}</p>
                      {srv.highlight && (
                        <p className="text-xs font-semibold text-[#1b4d3e] pt-1">
                          {srv.highlight}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                {settings.facilities_items.length > 0 && (
                  <div className="pt-4 border-t border-[#e6ddd0] grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {settings.facilities_items.map((fac) => (
                      <div key={fac.name} className="flex items-start gap-2.5">
                        <CheckCircle2
                          className="w-4 h-4 text-[#1b4d3e] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="text-sm font-semibold text-[#1c1613]">{fac.name}</p>
                          <p className="text-xs text-[#5c4e45]">{fac.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        );

      case 'offers':
        return (
          <section
            key="offers"
            aria-labelledby="home-offers-heading"
            className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12"
          >
            <div className="rounded-3xl bg-[#1c1613] text-[#faf7f2] p-6 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-center">
              <div className="lg:col-span-7 space-y-4">
                <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#f59e0b]">
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Browse by Mood &amp; Membership</span>
                </div>
                <h2
                  id="home-offers-heading"
                  className="font-serif-display text-2xl sm:text-4xl font-bold text-white"
                >
                  Choose your ideal coffeehouse setting
                </h2>
                <p className="text-sm sm:text-base text-[#d6cbba] max-w-xl leading-relaxed">
                  Filter instantly for fast Wi-Fi work sessions, budget-friendly study coffee,
                  quiet reading corners, or unlock verified Wi-Fi credentials &amp; menu pricing.
                </p>
                <div className="pt-1">
                  <Link
                    to="/pricing"
                    className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold transition-colors"
                  >
                    <span>View Membership Plans</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {BROWSING_MODES.map((m) => (
                  <Link
                    key={m.id}
                    to={`/discover?mode=${m.id}`}
                    className="p-4 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/15 transition-colors space-y-1"
                  >
                    <p className="font-serif-display text-lg font-bold text-white">{m.title}</p>
                    <p className="text-xs text-[#d6cbba] leading-snug">{m.subtitle}</p>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        );

      case 'testimonials':
        if (testimonials.length === 0) return null;
        return (
          <section
            key="testimonials"
            aria-labelledby="home-testimonials-heading"
            className="bg-[#f3ede3]/70 border-y border-[#e6ddd0]"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
              <div className="space-y-2 max-w-2xl mb-8 sm:mb-10">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#b45309]">
                  Community Notes
                </p>
                <h2
                  id="home-testimonials-heading"
                  className="font-serif-display text-2xl sm:text-4xl font-bold text-[#1c1613]"
                >
                  Stories from Bengaluru students &amp; remote workers
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
                {testimonials.map((t) => (
                  <div key={t.id} className="flex">
                    <blockquote className="w-full p-5 sm:p-6 rounded-2xl bg-white border border-[#e6ddd0] flex flex-col justify-between space-y-4">
                      <div className="space-y-3">
                        <Quote className="w-5 h-5 text-[#b45309]" aria-hidden="true" />
                        <p className="text-sm text-[#1c1613] leading-relaxed">{t.quote}</p>
                      </div>
                      <footer className="pt-3 border-t border-[#e6ddd0] text-xs">
                        <p className="font-semibold text-[#1c1613]">{t.author_name}</p>
                        <p className="text-[#5c4e45]">
                          {[t.author_role, t.branch_name, t.verified_visit_date]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </footer>
                    </blockquote>
                  </div>
                ))}
              </div>
            </div>
          </section>
        );

      case 'contact_cta':
        return (
          <section
            key="contact_cta"
            aria-labelledby="home-contact-cta"
            className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-stretch">
              <div className="lg:col-span-6 p-7 sm:p-10 rounded-2xl bg-[#f3ede3] border border-[#e6ddd0] flex flex-col justify-between space-y-6">
                <div className="space-y-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#1b4d3e]">
                    Community Directory
                  </p>
                  <h2
                    id="home-contact-cta"
                    className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]"
                  >
                    Know a Great Bengaluru Work or Study Cafe?
                  </h2>
                  <p className="text-sm sm:text-base text-[#5c4e45] leading-relaxed">
                    Help fellow students and remote workers by sharing updated Wi-Fi details, socket
                    availability, or beverage pricing from your favourite neighbourhood cafe.
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Link
                    to="/submit"
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold transition-colors"
                  >
                    <PlusCircle className="w-4 h-4" aria-hidden="true" />
                    <span>Know a Great Cafe? Suggest It!</span>
                  </Link>
                  <Link
                    to="/discover?view=map"
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-white border border-[#e6ddd0] text-[#1c1613] text-sm font-semibold hover:border-[#b45309] transition-colors"
                  >
                    <MapIcon className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                    <span>Explore Interactive Map</span>
                  </Link>
                  <a
                    href={waConciergeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-white border border-[#e6ddd0] text-[#1c1613] text-sm font-semibold hover:border-[#1b4d3e] transition-colors"
                  >
                    <MessageCircle className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                    <span>WhatsApp Us</span>
                  </a>
                </div>
              </div>

              <div className="lg:col-span-6 p-7 sm:p-10 rounded-2xl bg-white border border-[#e6ddd0] flex flex-col justify-between space-y-6">
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#b45309]">
                    Weekly Cafe Dispatch
                  </p>
                  <h3 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
                    Receive newly discovered cafes &amp; student perks
                  </h3>
                  <p className="text-sm text-[#5c4e45]">
                    One curated Bengaluru email whenever new work-ready cafes or menu guides are
                    published.
                  </p>
                </div>

                {newsletterState === 'sent' ? (
                  <div
                    role="status"
                    className="p-4 rounded-xl bg-[#ecfdf5] border border-[#a7f3d0] text-sm font-medium text-[#1b4d3e]"
                  >
                    {newsletterMsg}
                  </div>
                ) : (
                  <form onSubmit={handleNewsletterSubmit} noValidate className="space-y-2.5">
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <label htmlFor="home-newsletter-email" className="sr-only">
                        Email address
                      </label>
                      <input
                        id="home-newsletter-email"
                        type="email"
                        required
                        value={newsletterEmail}
                        onChange={(e) => setNewsletterEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="flex-1 h-12 px-4 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613]"
                      />
                      <button
                        type="submit"
                        disabled={newsletterState === 'submitting'}
                        className="h-12 px-6 rounded-xl bg-[#1c1613] hover:bg-[#b45309] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap transition-colors"
                      >
                        {newsletterState === 'submitting' ? 'Saving...' : 'Subscribe'}
                      </button>
                    </div>
                    {newsletterState === 'error' && newsletterMsg && (
                      <p role="alert" className="text-xs font-medium text-[#b91c1c]">
                        {newsletterMsg}
                      </p>
                    )}
                  </form>
                )}
              </div>
            </div>
          </section>
        );
    }
  };

  return <div>{orderedSections.map((section) => renderSection(section.key))}</div>;
}
