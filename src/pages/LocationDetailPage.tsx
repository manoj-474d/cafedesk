import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Armchair,
  Award,
  Bell,
  BookOpen,
  Bookmark,
  Briefcase,
  CalendarCheck,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Coffee,
  Copy,
  Flag,
  FolderPlus,
  GitCompareArrows,
  Globe,
  GraduationCap,
  Heart,
  Images,
  Instagram,
  Laptop,
  Loader2,
  LocateFixed,
  Lock,
  MapPin,
  Maximize2,
  MessageCircle,
  Navigation,
  Phone,
  Plug,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  Sun,
  Tag,
  ThumbsUp,
  Upload,
  Utensils,
  Volume2,
  Wifi,
  X,
} from 'lucide-react';
import { CORRECTION_ISSUE_TYPES, getNoiseSummary, NOISE_LABELS } from '../config/constants';
import {
  getUserAuthHeaders,
  getUserSessionHeaders,
  locationToLibrarySnapshot,
  resolveApiUrl,
  useAuth,
} from '../context/AuthContext';
import { useCms } from '../context/CmsContext';
import {
  googleDiscoveryToLocationItem,
  useDiscovery,
  type GoogleDiscoveryCafe,
} from '../context/DiscoveryContext';
import type {
  AccessSectionKey,
  AmenityState,
  CafeReviewRecord,
  CommunityContributionRecord,
  LocationItem,
} from '../types/cms';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsViewUrl,
  buildWhatsAppUrl,
  formatDistanceKm,
  getCafeOpenStatus,
  getCafeSourceMeta,
  getStartingPriceLabel,
  getWorkspaceTypesForCafe,
  safeExternalHttpUrl,
  savePendingAuthNext,
  stripInlineRupeePrice,
  useDocumentMeta,
} from '../utils/cafeHelpers';
import {
  isOutdoorFriendly,
  recordRecentlyViewedSlug,
} from '../utils/cafeRecommendations';
import {
  buildCafeMenuIntelligence,
  computeInformationConfidenceScore,
  computeWorkReadyScore,
  type MenuIntelligenceBucket,
} from '../utils/cafeScoring';
import { getAreaSeoRoute } from '../config/seoPages';
import { trackAnalyticsEvent } from '../utils/analytics';
import { buildBreadcrumbSchema, buildCafeSchema } from '../utils/seoSchemas';
import { InteractiveCafeMap } from '../components/InteractiveCafeMap';
import { LocationCard } from '../components/LocationCard';
import { PremiumLockCard } from '../components/PremiumLockCard';
import { ResilientPhoto } from '../components/ResilientPhoto';

function formatAmenityLabel(state: AmenityState, yesText: string, noText: string): string {
  if (state === 'yes') return yesText;
  if (state === 'no') return noText;
  return 'Not verified yet';
}

export function LocationDetailPage() {
  const routeLocation = useLocation();
  const navigate = useNavigate();
  const { id, slug } = useParams<{ id?: string; slug?: string }>();
  const lookupKey = slug ?? id ?? '';
  const isGoogleRoute = lookupKey.startsWith('google:');
  const googlePlaceId = useMemo(
    () => (isGoogleRoute ? decodeURIComponent(lookupKey.slice(7)) : ''),
    [isGoogleRoute, lookupKey]
  );

  const { locations, settings, isFeatureEnabled, loading: cmsLoading } = useCms();
  const {
    loading: authLoading,
    authenticated,
    user,
    subscription,
    tier,
    isSubscribed,
    isExpired,
    isSuspended,
    expiredPlanName,
    hasPermission,
    plans,
    openCheckout,
    openUpgradeModal,
    isCafeSaved,
    isCafeFavourite,
    toggleSaveCafe,
    collections,
    addCafeToCollection,
    compareList,
    toggleCompareCafe,
  } = useAuth();
  const {
    userLocation,
    requestUserLocation,
    enrichLocationFromPlaces,
    getEffectiveLocation,
    livePlaceCache,
    fetchGooglePlaceDetails,
    placesReady,
  } = useDiscovery();

  const [serverCafe, setServerCafe] = useState<LocationItem | null>(null);
  const [serverLoading, setServerLoading] = useState<boolean>(() => !isGoogleRoute);

  const contextLocation = useMemo(
    () => (isGoogleRoute ? undefined : locations.find((l) => l.slug === lookupKey || l.id === lookupKey)),
    [locations, lookupKey, isGoogleRoute]
  );

  const baseLocation = serverCafe ?? contextLocation;

  const [fetchedGooglePlace, setFetchedGooglePlace] = useState<GoogleDiscoveryCafe | null>(null);
  const [loadingGooglePlace, setLoadingGooglePlace] = useState(false);
  const [collectionMenuOpen, setCollectionMenuOpen] = useState(false);
  const [collectionAddedNotice, setCollectionAddedNotice] = useState('');
  const [copiedShare, setCopiedShare] = useState(false);
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [copiedWifiPass, setCopiedWifiPass] = useState(false);

  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionIssueType, setCorrectionIssueType] = useState<string>('wrong_address');
  const [correctionProposedValue, setCorrectionProposedValue] = useState('');
  const [correctionNotes, setCorrectionNotes] = useState('');
  const [correctionName, setCorrectionName] = useState('');
  const [correctionEmail, setCorrectionEmail] = useState('');
  const [correctionBusy, setCorrectionBusy] = useState(false);
  const [correctionError, setCorrectionError] = useState('');
  const [correctionSuccess, setCorrectionSuccess] = useState('');
  const viewedEventKeyRef = useRef<string>('');

  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookName, setBookName] = useState('');
  const [bookEmail, setBookEmail] = useState('');
  const [bookPhone, setBookPhone] = useState('');
  const [bookWorkspace, setBookWorkspace] = useState('Laptop Desk');
  const [bookDate, setBookDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bookSlot, setBookSlot] = useState('09:00 AM - 12:00 PM');
  const [bookGuests, setBookGuests] = useState(1);
  const [bookNotes, setBookNotes] = useState('');
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState('');
  const [bookingSuccessRef, setBookingSuccessRef] = useState('');

  useEffect(() => {
    if (user) {
      setBookName((prev) => prev || user.name || '');
      setBookEmail((prev) => prev || user.email || '');
      setCorrectionName((prev) => prev || user.name || '');
      setCorrectionEmail((prev) => prev || user.email || '');
    }
  }, [user]);

  useEffect(() => {
    if (authLoading) return;
    if (!authenticated) {
      savePendingAuthNext(`${routeLocation.pathname}${routeLocation.search}`);
      setServerLoading(false);
      return;
    }
    if (isGoogleRoute) {
      setServerLoading(false);
      setServerCafe(null);
      return;
    }
    if (!lookupKey) return;
    let cancelled = false;
    setServerLoading(true);

    void (async () => {
      try {
        const headers = await getUserAuthHeaders();
        const res = await fetch(resolveApiUrl(`/api/cafes/${encodeURIComponent(lookupKey)}`), {
          credentials: 'include',
          headers,
        });
        if (cancelled) return;
        if (res.ok) {
          const ct = res.headers.get('content-type') || '';
          if (!ct.includes('application/json')) return;
          const data = (await res.json()) as { cafe?: LocationItem };
          if (!cancelled && data.cafe) {
            setServerCafe(data.cafe);
          }
        }
      } catch {
        // Fallback to context/live place if applicable
      } finally {
        if (!cancelled) setServerLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    lookupKey,
    isGoogleRoute,
    authLoading,
    authenticated,
    isSubscribed,
    isExpired,
    isSuspended,
    tier,
    routeLocation.pathname,
    routeLocation.search,
  ]);

  const [isFollowingCafe, setIsFollowingCafe] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);

  useEffect(() => {
    if (!authenticated) {
      setIsFollowingCafe(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const headers = await getUserAuthHeaders();
        const [followRes, prefRes] = await Promise.all([
          fetch(resolveApiUrl('/api/user/follows'), { credentials: 'include', headers }),
          baseLocation
            ? fetch(resolveApiUrl('/api/user/preferences'), { credentials: 'include', headers })
            : Promise.resolve(null),
        ]);

        if (!cancelled && followRes.ok) {
          const fd = (await followRes.json()) as {
            follows?: Array<{ cafe_key: string }>;
          };
          const targetKey = baseLocation?.slug || lookupKey;
          const matched = Boolean(
            Array.isArray(fd.follows) &&
              fd.follows.some((f) => f.cafe_key === targetKey || f.cafe_key === lookupKey)
          );
          setIsFollowingCafe(matched);
        }

        if (!cancelled && baseLocation) {
          let allowHistory = true;
          if (prefRes && prefRes.ok) {
            const pd = (await prefRes.json()) as {
              preferences?: { save_visit_history?: boolean };
            };
            if (pd.preferences?.save_visit_history === false) {
              allowHistory = false;
            }
          }
          if (allowHistory) {
            recordRecentlyViewedSlug(baseLocation.slug);
          }
        }
      } catch {
        if (!cancelled && baseLocation) {
          recordRecentlyViewedSlug(baseLocation.slug);
        }
      }
    })();

    if (baseLocation) {
      void enrichLocationFromPlaces(baseLocation);
    }
    return () => {
      cancelled = true;
    };
  }, [baseLocation, authenticated, lookupKey, enrichLocationFromPlaces]);

  useEffect(() => {
    if (authLoading || !authenticated || !isGoogleRoute || !googlePlaceId) return;
    let cancelled = false;
    setLoadingGooglePlace(true);
    void fetchGooglePlaceDetails(googlePlaceId).then((res) => {
      if (!cancelled) {
        if (res) setFetchedGooglePlace(res);
        setLoadingGooglePlace(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authLoading, authenticated, isGoogleRoute, googlePlaceId, placesReady, fetchGooglePlaceDetails]);

  const activeGooglePlace = isGoogleRoute
    ? fetchedGooglePlace ?? livePlaceCache[googlePlaceId] ?? null
    : null;

  const location = useMemo(() => {
    if (baseLocation) return getEffectiveLocation(baseLocation);
    if (activeGooglePlace) return googleDiscoveryToLocationItem(activeGooglePlace);
    return undefined;
  }, [baseLocation, activeGooglePlace, getEffectiveLocation]);

  useEffect(() => {
    if (!authenticated || !location) return;
    const key = location.slug || lookupKey;
    if (!key || viewedEventKeyRef.current === key) return;
    viewedEventKeyRef.current = key;
    void (async () => {
      try {
        await fetch(resolveApiUrl('/api/explorer/event'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...(await getUserAuthHeaders()) },
          body: JSON.stringify({ eventType: 'view_place', cafeKey: key }),
        });
      } catch {
        // Non-blocking telemetry
      }
    })();
  }, [authenticated, location, lookupKey]);

  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const touchStartXRef = useRef<number | null>(null);
  const [openSections, setOpenSections] = useState({
    menu: true,
    amenities: false,
    reviews: false,
    plans: false,
    map: true,
  });
  const toggleSection = (key: keyof typeof openSections) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const [showScoreBreakdown, setShowScoreBreakdown] = useState(false);
  const [activeMenuBucket, setActiveMenuBucket] = useState<'All' | MenuIntelligenceBucket>('All');
  const [visitChecklist, setVisitChecklist] = useState<{
    hours: boolean;
    budget: boolean;
    workspace: boolean;
    route: boolean;
    note: string;
  }>({ hours: false, budget: false, workspace: false, route: false, note: '' });
  const [checklistSynced, setChecklistSynced] = useState(false);
  const checklistSyncTimerRef = useRef<number | null>(null);

  const [communityFeed, setCommunityFeed] = useState<{
    reviewsEnabled: boolean;
    photosEnabled: boolean;
    pricingUnlocked: boolean;
    summary: {
      count: number;
      avgRating: number | null;
      wifiYes: number;
      wifiNo: number;
      socketsYes: number;
      socketsNo: number;
      avgNoise: number | null;
    };
    reviews: CafeReviewRecord[];
    myPendingReviews: CafeReviewRecord[];
    contributions: CommunityContributionRecord[];
    myPendingContributions: CommunityContributionRecord[];
  } | null>(null);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewPurpose, setReviewPurpose] = useState<string>('coffee_food');
  const [reviewWifi, setReviewWifi] = useState<AmenityState>('unknown');
  const [reviewSockets, setReviewSockets] = useState<AmenityState>('unknown');
  const [reviewNoise, setReviewNoise] = useState<string>('');
  const [reviewText, setReviewText] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [reviewSuccess, setReviewSuccess] = useState('');
  const [helpfulBusyId, setHelpfulBusyId] = useState<number | null>(null);

  const [contribModalOpen, setContribModalOpen] = useState(false);
  const [contribTab, setContribTab] = useState<'photo' | 'menu_price' | 'facility_update'>('photo');
  const [contribPhotoDataUrl, setContribPhotoDataUrl] = useState('');
  const [contribPhotoCaption, setContribPhotoCaption] = useState('');
  const [contribPhotoCategory, setContribPhotoCategory] = useState('interior');
  const [contribMenuItem, setContribMenuItem] = useState('');
  const [contribMenuCategory, setContribMenuCategory] = useState('Coffee');
  const [contribMenuPrice, setContribMenuPrice] = useState('');
  const [contribMenuSource, setContribMenuSource] = useState('');
  const [contribFacField, setContribFacField] = useState('wifi_mbps');
  const [contribFacValue, setContribFacValue] = useState('');
  const [contribFacNote, setContribFacNote] = useState('');
  const [contribBusy, setContribBusy] = useState(false);
  const [contribError, setContribError] = useState('');
  const [contribSuccess, setContribSuccess] = useState('');

  const refreshCommunityFeed = async () => {
    if (!lookupKey || !authenticated) return;
    try {
      const res = await fetch(resolveApiUrl(`/api/cafes/${encodeURIComponent(lookupKey)}/community`), {
        credentials: 'include',
        headers: await getUserAuthHeaders(),
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = await res.json();
        setCommunityFeed(data);
      }
    } catch {
      // Non-blocking
    }
  };

  useEffect(() => {
    if (!lookupKey) return;
    let initial = { hours: false, budget: false, workspace: false, route: false, note: '' };
    try {
      const savedRaw = window.localStorage.getItem(`cafedesk_checklist_${lookupKey}`);
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw) as Partial<typeof initial>;
        initial = {
          hours: Boolean(parsed.hours),
          budget: Boolean(parsed.budget),
          workspace: Boolean(parsed.workspace),
          route: Boolean(parsed.route),
          note: typeof parsed.note === 'string' ? parsed.note : '',
        };
      }
    } catch {
      // Ignore storage read errors
    }
    setVisitChecklist(initial);
    setChecklistSynced(false);

    if (!authenticated) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          resolveApiUrl(`/api/user/checklist/${encodeURIComponent(lookupKey)}`),
          {
            credentials: 'include',
            headers: await getUserAuthHeaders(),
          }
        );
        const ct = res.headers.get('content-type') || '';
        if (!cancelled && res.ok && ct.includes('application/json')) {
          const data = (await res.json()) as {
            checklist?: Partial<typeof initial> | null;
          };
          if (data.checklist) {
            const merged = {
              hours: Boolean(data.checklist.hours),
              budget: Boolean(data.checklist.budget),
              workspace: Boolean(data.checklist.workspace),
              route: Boolean(data.checklist.route),
              note: typeof data.checklist.note === 'string' ? data.checklist.note : '',
            };
            setVisitChecklist(merged);
            setChecklistSynced(true);
            try {
              window.localStorage.setItem(`cafedesk_checklist_${lookupKey}`, JSON.stringify(merged));
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // Fallback to localStorage
      }
    })();

    void refreshCommunityFeed();

    return () => {
      cancelled = true;
    };
  }, [lookupKey, authenticated, isSubscribed]);

  useEffect(() => {
    return () => {
      if (checklistSyncTimerRef.current) {
        window.clearTimeout(checklistSyncTimerRef.current);
      }
    };
  }, []);

  const updateVisitChecklist = (
    updater: (prev: typeof visitChecklist) => typeof visitChecklist
  ) => {
    setVisitChecklist((prev) => {
      const next = updater(prev);
      if (lookupKey) {
        try {
          window.localStorage.setItem(`cafedesk_checklist_${lookupKey}`, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        if (authenticated) {
          if (checklistSyncTimerRef.current) {
            window.clearTimeout(checklistSyncTimerRef.current);
          }
          checklistSyncTimerRef.current = window.setTimeout(() => {
            void (async () => {
              try {
                const res = await fetch(
                  resolveApiUrl(`/api/user/checklist/${encodeURIComponent(lookupKey)}`),
                  {
                    method: 'PUT',
                    credentials: 'include',
                    headers: {
                      'Content-Type': 'application/json',
                      ...(await getUserAuthHeaders()),
                    },
                    body: JSON.stringify(next),
                  }
                );
                if (res.ok) setChecklistSynced(true);
              } catch {
                // Keep localStorage copy
              }
            })();
          }, 350);
        }
      }
      return next;
    });
  };

  const workReadyScore = useMemo(
    () => (location ? computeWorkReadyScore(location, settings.scoring_config) : null),
    [location, settings.scoring_config]
  );

  const confidenceScore = useMemo(
    () => (location ? computeInformationConfidenceScore(location, settings.scoring_config) : null),
    [location, settings.scoring_config]
  );

  const menuIntelligence = useMemo(
    () => (location ? buildCafeMenuIntelligence(location) : null),
    [location]
  );

  const approvedPhotosList =
    location && location.photos_approved ? location.photos : [];

  useEffect(() => {
    setActivePhotoIdx(0);
    setLightboxOpen(false);
    setCollectionMenuOpen(false);
    setCollectionAddedNotice('');
    setBookingOpen(false);
    setBookingError('');
    setBookingSuccessRef('');
    setCorrectionOpen(false);
    setCorrectionSuccess('');
    setCorrectionError('');
    setActiveMenuBucket('All');
    setShowScoreBreakdown(false);
  }, [lookupKey]);

  useEffect(() => {
    if (!lightboxOpen || approvedPhotosList.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      } else if (e.key === 'ArrowRight') {
        setActivePhotoIdx((i) => (i + 1) % approvedPhotosList.length);
      } else if (e.key === 'ArrowLeft') {
        setActivePhotoIdx(
          (i) => (i - 1 + approvedPhotosList.length) % approvedPhotosList.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen, approvedPhotosList.length]);

  const publicVerdict = location
    ? stripInlineRupeePrice(
        location.verdict ||
          location.description ||
          `${location.name} in ${location.area}, ${location.city || 'Bengaluru'}.`
      )
    : '';
  const publicFacilitySummary = location
    ? [
        location.wifi_available === 'yes' ? 'Wi-Fi available' : null,
        location.charging_sockets === 'yes' ? 'charging sockets' : null,
        location.laptop_friendly ? 'laptop-friendly seating' : null,
        location.suitable_for_studying === 'yes' ? 'study-friendly ambience' : null,
      ].filter((x): x is string => Boolean(x))
    : [];

  const metaDescription = location
    ? authenticated
      ? [
          location.verdict || location.claims[0] || `${location.name} in ${location.area}`,
          location.wifi_mbps !== null
            ? `Wi-Fi ${location.wifi_mbps} Mbps`
            : location.wifi_available === 'yes'
            ? 'Wi-Fi available'
            : 'Wi-Fi unverified',
          location.access?.unlockedSections?.menu_pricing && location.avg_cost_per_person !== null
            ? `Avg ₹${location.avg_cost_per_person}`
            : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : [
          publicVerdict,
          publicFacilitySummary.length > 0
            ? `Highlights: ${publicFacilitySummary.join(', ')}.`
            : null,
          location.address ? `Address: ${location.address}.` : null,
          'Sign in free on CafeDesk for full facilities, menus, pricing, and directions.',
        ]
          .filter(Boolean)
          .join(' ')
          .slice(0, 300)
    : 'Explore work and study cafes in Bengaluru.';

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://cafedesk.space';
  const isCuratedCanonical = Boolean(location && !location.isLiveGooglePlace);
  const canonicalCafePath =
    isCuratedCanonical && location
      ? `/cafe/${encodeURIComponent(location.slug || location.id)}`
      : undefined;
  const areaSeoPath = location ? getAreaSeoRoute(location.area) : null;
  const allowCafeIndexing = Boolean(settings.seo_allow_indexing && isCuratedCanonical);

  useDocumentMeta(
    location
      ? `${location.name} – ${location.area}, ${location.city || 'Bengaluru'} | ${settings.brand_name}`
      : isGoogleRoute && !authenticated
      ? `Login to Explore More – ${settings.brand_name}`
      : isGoogleRoute && loadingGooglePlace
      ? `Loading Cafe Details – ${settings.brand_name}`
      : `Location Not Found – ${settings.brand_name}`,
    !location && isGoogleRoute && !authenticated
      ? 'Create your free CafeDesk account to discover cafe details, facilities, prices, menus, and more.'
      : metaDescription,
    {
      canonicalPath: canonicalCafePath,
      ogType: location && isCuratedCanonical ? 'place' : 'website',
      ogImage:
        location && location.photos_approved && location.photos.length > 0
          ? location.photos[0]
          : settings.seo_og_image,
      allowIndexing: allowCafeIndexing,
      robots: allowCafeIndexing ? 'index,follow' : 'noindex,nofollow',
      googleSiteVerification: settings.google_site_verification,
      schemas:
        isCuratedCanonical && location && canonicalCafePath
          ? [
              buildBreadcrumbSchema(origin, [
                { name: 'Home', path: '/' },
                { name: 'Discover Cafes', path: '/discover' },
                ...(areaSeoPath ? [{ name: `${location.area} Cafes`, path: areaSeoPath }] : []),
                { name: location.name, path: canonicalCafePath },
              ]),
              buildCafeSchema(
                origin,
                location.access?.unlockedSections?.menu_pricing
                  ? location
                  : {
                      ...location,
                      verdict: publicVerdict,
                      description: stripInlineRupeePrice(location.description || ''),
                      price_range: '',
                    }
              ),
            ]
          : [],
    }
  );

  useEffect(() => {
    if (!authenticated || !location) return;
    trackAnalyticsEvent('cafe_view', {
      cafe_slug: location.slug || location.id,
      cafe_name: location.name,
      area: location.area,
    });
  }, [authenticated, location?.id]);

  if (!isGoogleRoute && cmsLoading && !location) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-24 text-center space-y-4">
        <Loader2 className="w-8 h-8 animate-spin text-[#b45309] mx-auto" aria-hidden="true" />
        <h1 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
          Loading cafe guide...
        </h1>
      </div>
    );
  }

  if (!authenticated) {
    if (isGoogleRoute) {
      const returnUrl = `${routeLocation.pathname}${routeLocation.search}`;
      return <Navigate to={`/login?next=${encodeURIComponent(returnUrl)}`} replace />;
    }

    if (!location) {
      return (
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-20 text-center space-y-4">
          <div className="bg-white rounded-2xl border border-[#e6ddd0] p-8 space-y-4">
            <h1 className="font-serif-display text-3xl font-bold text-[#1c1613]">Cafe not found</h1>
            <p className="text-sm text-[#5c4e45]">
              This cafe listing may have been moved or unpublished.
            </p>
            <Link
              to="/discover"
              className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold transition-colors"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Explore all Bengaluru cafes</span>
            </Link>
          </div>
        </div>
      );
    }

    const nextTarget = canonicalCafePath || routeLocation.pathname;
    const loginHref = `/login?next=${encodeURIComponent(nextTarget)}`;
    const signupHref = `/signup?next=${encodeURIComponent(nextTarget)}`;
    const guestApprovedPhotos = location.photos_approved ? location.photos : [];
    const guestPopularItems = (location.popular_items || [])
      .map((item) => stripInlineRupeePrice(item))
      .filter(Boolean)
      .slice(0, 6);

    return (
      <article className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs text-[#5c4e45]">
          <Link to="/" className="hover:text-[#b45309] transition-colors">
            Home
          </Link>
          <span aria-hidden="true">/</span>
          <Link to="/discover" className="hover:text-[#b45309] transition-colors">
            Discover Cafes
          </Link>
          {areaSeoPath && (
            <>
              <span aria-hidden="true">/</span>
              <Link to={areaSeoPath} className="hover:text-[#b45309] transition-colors">
                Cafes in {location.area}
              </Link>
            </>
          )}
          <span aria-hidden="true">/</span>
          <span className="font-semibold text-[#1c1613]">{location.name}</span>
        </nav>

        <div className="bg-white rounded-3xl border border-[#e6ddd0] overflow-hidden shadow-xs">
          {guestApprovedPhotos.length > 0 && (
            <div className="aspect-[16/7] w-full bg-[#f3ede3] overflow-hidden">
              <ResilientPhoto
                src={guestApprovedPhotos[0]}
                alt={`${location.name} in ${location.area}, ${location.city || 'Bengaluru'}`}
                width={1200}
                height={525}
                priority
                className="w-full h-full"
                imgClassName="w-full h-full object-cover"
              />
            </div>
          )}

          <div className="p-6 sm:p-8 space-y-5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-[#fef3c7] text-[#92400e] font-semibold">
                {location.category || 'Cafe'}
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#faf7f2] border border-[#e6ddd0] text-[#5c4e45] font-medium">
                <MapPin className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                <span>
                  {location.area}, {location.city || 'Bengaluru'}
                </span>
              </span>
              {location.verified && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#ecfdf5] text-[#1b4d3e] font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Curated Listing</span>
                </span>
              )}
            </div>

            <div className="space-y-2">
              <h1 className="font-serif-display text-3xl sm:text-4xl font-bold text-[#1c1613] leading-tight">
                {location.name} — {location.area}, {location.city || 'Bengaluru'}
              </h1>
              {publicVerdict && (
                <p className="text-sm sm:text-base text-[#5c4e45] leading-relaxed max-w-3xl">
                  {publicVerdict}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#e6ddd0] text-sm">
              {location.address && (
                <div className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-[#b45309] shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#5c4e45]">
                      Address
                    </p>
                    <p className="text-[#1c1613]">{location.address}</p>
                  </div>
                </div>
              )}
              {location.timings && (
                <div className="flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-[#1b4d3e] shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#5c4e45]">
                      Opening Hours
                    </p>
                    <p className="text-[#1c1613]">{location.timings}</p>
                  </div>
                </div>
              )}
            </div>

            {(publicFacilitySummary.length > 0 || guestPopularItems.length > 0) && (
              <div className="space-y-3 pt-2 border-t border-[#e6ddd0]">
                {publicFacilitySummary.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {location.wifi_available === 'yes' && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#ecfdf5] border border-[#a7f3d0] text-xs font-semibold text-[#1b4d3e]">
                        <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Wi-Fi Available</span>
                      </span>
                    )}
                    {location.charging_sockets === 'yes' && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#faf7f2] border border-[#e6ddd0] text-xs font-semibold text-[#1c1613]">
                        <Plug className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                        <span>Charging Sockets</span>
                      </span>
                    )}
                    {location.laptop_friendly && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#faf7f2] border border-[#e6ddd0] text-xs font-semibold text-[#1c1613]">
                        <Laptop className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                        <span>Laptop-Friendly</span>
                      </span>
                    )}
                    {location.suitable_for_studying === 'yes' && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#faf7f2] border border-[#e6ddd0] text-xs font-semibold text-[#1c1613]">
                        <GraduationCap className="w-3.5 h-3.5 text-[#1b4d3e]" aria-hidden="true" />
                        <span>Study-Friendly</span>
                      </span>
                    )}
                  </div>
                )}

                {guestPopularItems.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#5c4e45] mb-1.5">
                      Popular Menu Highlights
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {guestPopularItems.map((item) => (
                        <span
                          key={item}
                          className="px-2.5 py-1 rounded-lg bg-[#faf7f2] border border-[#e6ddd0] text-xs font-medium text-[#1c1613]"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Mandatory Login Gate */}
        <section
          aria-labelledby="mandatory-login-gate-heading"
          className="rounded-3xl bg-[#1c1613] text-[#faf7f2] p-6 sm:p-10 space-y-5 shadow-lg"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-white/10 text-[#f59e0b] text-xs font-semibold uppercase tracking-wider">
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Free Member Access Required</span>
          </div>

          <div className="space-y-2 max-w-2xl">
            <h2
              id="mandatory-login-gate-heading"
              className="font-serif-display text-2xl sm:text-3xl font-bold text-white"
            >
              Login to Explore More!
            </h2>
            <p className="text-sm sm:text-base text-[#d6cbba] leading-relaxed">
              Create your free CafeDesk account to discover cafe details, facilities, prices,
              menus, and more for {location.name}.
            </p>
          </div>

          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs sm:text-sm text-[#e6ddd0]">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#f59e0b] shrink-0" aria-hidden="true" />
              <span>Full coffee, tea, snack &amp; food menu insights</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#f59e0b] shrink-0" aria-hidden="true" />
              <span>Workspace seating, Wi-Fi speed &amp; socket breakdowns</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#f59e0b] shrink-0" aria-hidden="true" />
              <span>Google Maps navigation, official links &amp; timings</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#f59e0b] shrink-0" aria-hidden="true" />
              <span>Community reviews, bookmarks &amp; study collections</span>
            </li>
          </ul>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link
              to={loginHref}
              className="inline-flex items-center justify-center min-h-[44px] px-6 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold transition-colors"
            >
              Sign In to View Full Details
            </Link>
            <Link
              to={signupHref}
              className="inline-flex items-center justify-center min-h-[44px] px-6 py-2.5 rounded-xl bg-white hover:bg-[#faf7f2] text-[#1c1613] text-sm font-semibold transition-colors"
            >
              Create Free Account
            </Link>
          </div>
        </section>

        <nav
          aria-label="Explore related Bengaluru cafes"
          className="flex flex-wrap items-center gap-2 pt-2 text-xs"
        >
          {areaSeoPath && (
            <Link
              to={areaSeoPath}
              className="px-3.5 py-2 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] font-semibold text-[#1c1613]"
            >
              More Cafes in {location.area}
            </Link>
          )}
          <Link
            to="/cafes-in-bengaluru"
            className="px-3.5 py-2 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] font-semibold text-[#1c1613]"
          >
            Cafes in Bengaluru
          </Link>
          <Link
            to="/study-friendly-cafes-in-bengaluru"
            className="px-3.5 py-2 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] font-semibold text-[#1c1613]"
          >
            Study Cafes in Bengaluru
          </Link>
          <Link
            to="/cafes-with-wifi-in-bengaluru"
            className="px-3.5 py-2 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] font-semibold text-[#1c1613]"
          >
            Wi-Fi Cafes in Bengaluru
          </Link>
        </nav>
      </article>
    );
  }

  if (authLoading) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-24 text-center space-y-4">
        <Loader2 className="w-8 h-8 animate-spin text-[#b45309] mx-auto" aria-hidden="true" />
        <h1 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
          Checking your CafeDesk session...
        </h1>
      </div>
    );
  }

  if (!isGoogleRoute && serverLoading && !location) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-24 text-center space-y-4">
        <Loader2 className="w-8 h-8 animate-spin text-[#b45309] mx-auto" aria-hidden="true" />
        <h1 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
          Loading cafe workspace guide...
        </h1>
      </div>
    );
  }

  if (!location && isGoogleRoute && loadingGooglePlace) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-24 text-center space-y-4">
        <Loader2 className="w-8 h-8 animate-spin text-[#b45309] mx-auto" aria-hidden="true" />
        <h1 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
          Loading live Bengaluru cafe details...
        </h1>
        <p className="text-sm text-[#5c4e45]">
          Fetching real photographs, address, opening hours, and directions from Google Maps.
        </p>
      </div>
    );
  }

  if (!location) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-20 text-center space-y-4">
        <div className="bg-white rounded-2xl border border-[#e6ddd0] p-8 space-y-4">
          <h1 className="font-serif-display text-3xl font-bold text-[#1c1613]">Cafe not found</h1>
          <p className="text-sm text-[#5c4e45]">
            This cafe listing may have been moved or unpublished.
          </p>
          <Link
            to="/discover"
            className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Explore all Bengaluru cafes</span>
          </Link>
        </div>
      </div>
    );
  }

  const openStatus = getCafeOpenStatus(location.timings);
  const approvedPhotos = location.photos_approved ? location.photos : [];
  const safePhotoIdx =
    approvedPhotos.length > 0 ? Math.min(activePhotoIdx, approvedPhotos.length - 1) : 0;
  const distText = formatDistanceKm(location.distanceKm);
  const noiseSummary = getNoiseSummary(location.noise_level);
  const structuredMenuItems = location.menu_items ?? [];
  const hasAnyFoodPrices = Boolean(
    location.coffee_price ||
      location.tea_price ||
      location.snacks_price ||
      location.meals_price ||
      location.popular_items.length > 0 ||
      structuredMenuItems.length > 0 ||
      location.menu_services.length > 0
  );
  const liveOpeningHours =
    location.opening_hours_list && location.opening_hours_list.length > 0
      ? location.opening_hours_list
      : 'openingHours' in location && Array.isArray(location.openingHours)
      ? location.openingHours
      : [];

  const directionsUrl = buildGoogleMapsDirectionsUrl(location);
  const viewOnMapsUrl = buildGoogleMapsViewUrl(location);
  const sourceMeta = getCafeSourceMeta(location);
  const isQuickScanSpot =
    Boolean(location.category) &&
    /tea|chai|snack|bakery|juice|ice cream|dessert|burger|sandwich|eatery|fast food/i.test(
      location.category || ''
    ) &&
    !location.laptop_friendly &&
    location.suitable_for_working !== 'yes';

  const defaultUnlocked: Record<AccessSectionKey, boolean> = {
    wifi_details: isSubscribed,
    power_sockets: isSubscribed,
    workspace_details: isSubscribed,
    food_menu: true,
    menu_pricing: isSubscribed,
    amenities: isSubscribed,
    subscriber_benefits: isSubscribed,
    booking: isSubscribed,
  };
  const accessInfo = location.access;
  const unlocked = accessInfo?.unlockedSections ?? defaultUnlocked;
  const lockReason =
    accessInfo?.lockReason && accessInfo.lockReason !== 'none'
      ? accessInfo.lockReason
      : !authenticated
      ? 'guest'
      : isSuspended
      ? 'suspended'
      : isExpired
      ? 'expired'
      : 'no_subscription';
  const allowedPlanIds = accessInfo?.allowedPlanIds ?? [];
  const renewPlanId =
    (subscription?.expired_from_plan &&
    plans.some((p) => p.id === subscription.expired_from_plan && p.active)
      ? subscription.expired_from_plan
      : plans.find((p) => p.id !== 'free' && p.active && p.is_recommended)?.id ||
        plans.find((p) => p.id !== 'free' && p.active)?.id) || 'plus';

  const collectionsAllowed = hasPermission('collections');
  const compareAllowed = hasPermission('compare');

  const cafeSnapshot = locationToLibrarySnapshot(location);
  const saved = isCafeSaved(cafeSnapshot.key);
  const favourited = isCafeFavourite(cafeSnapshot.key);
  const inCompare = compareList.some((c) => c.id === location.id);
  const outdoorFriendly = isOutdoorFriendly(location);
  const workspaceTypes = getWorkspaceTypesForCafe(location);
  const startingPrice = unlocked.menu_pricing ? getStartingPriceLabel(location) : 'Subscribers Only';

  const handleSaveToggle = async (favouriteMode: boolean) => {
    await toggleSaveCafe(cafeSnapshot, favouriteMode);
  };

  const handleFollowToggle = async () => {
    if (!location) return;
    if (!authenticated) {
      navigate(`/login?next=${encodeURIComponent(routeLocation.pathname)}`);
      return;
    }
    setFollowBusy(true);
    try {
      const targetKey = location.slug || lookupKey;
      const res = await fetch(
        resolveApiUrl(`/api/cafes/${encodeURIComponent(targetKey)}/follow`),
        {
          method: isFollowingCafe ? 'DELETE' : 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...(await getUserAuthHeaders()) },
          body: isFollowingCafe ? undefined : JSON.stringify({ cafeName: location.name }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { following?: boolean };
        setIsFollowingCafe(Boolean(data.following));
      }
    } finally {
      setFollowBusy(false);
    }
  };

  const handleShareCafe = async () => {
    const shareUrl = window.location.href;
    const shareTitle = `${location.name} (${location.area}, ${location.city}) | ${settings.brand_name}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: shareTitle, url: shareUrl });
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2500);
    } catch {
      try {
        await navigator.clipboard.writeText(shareUrl);
        setCopiedShare(true);
        window.setTimeout(() => setCopiedShare(false), 2500);
      } catch {
        // ignore clipboard denial
      }
    }
  };

  const handleCopyAddress = async () => {
    const textToCopy = `${location.name}, ${location.address || `${location.area}, ${location.city}`}`;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedAddress(true);
      window.setTimeout(() => setCopiedAddress(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setCorrectionBusy(true);
    setCorrectionError('');
    setCorrectionSuccess('');
    try {
      const res = await fetch(resolveApiUrl('/api/corrections'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(await getUserAuthHeaders()) },
        body: JSON.stringify({
          cafe_id: isGoogleRoute ? null : location.id,
          place_id: location.place_id || (isGoogleRoute ? googlePlaceId : ''),
          cafe_name: location.name,
          issue_type: correctionIssueType,
          proposed_value: correctionProposedValue.trim(),
          notes: correctionNotes.trim(),
          reporter_name: correctionName.trim(),
          reporter_email: correctionEmail.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setCorrectionError(data.error || 'Could not submit correction.');
        return;
      }
      setCorrectionSuccess('Thank you! Your correction was submitted for admin review.');
      setCorrectionProposedValue('');
      setCorrectionNotes('');
    } catch {
      setCorrectionError('Network error submitting correction. Please try again.');
    } finally {
      setCorrectionBusy(false);
    }
  };

  const handleCopyWifiPassword = async () => {
    if (!location.wifi_password) return;
    try {
      await navigator.clipboard.writeText(location.wifi_password);
      setCopiedWifiPass(true);
      window.setTimeout(() => setCopiedWifiPass(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const similarCafes = useMemo(() => {
    if (!location) return [];
    const currentModes = new Set(location.best_for.map((m) => m.toLowerCase()));
    return locations
      .filter((c) => c.id !== location.id && c.slug !== location.slug)
      .map((c) => getEffectiveLocation(c))
      .sort((a, b) => {
        const aArea = a.area.toLowerCase() === location.area.toLowerCase() ? 3 : 0;
        const bArea = b.area.toLowerCase() === location.area.toLowerCase() ? 3 : 0;
        const aMode = a.best_for.some((m) => currentModes.has(m.toLowerCase())) ? 1 : 0;
        const bMode = b.best_for.some((m) => currentModes.has(m.toLowerCase())) ? 1 : 0;
        const scoreDiff = bArea + bMode - (aArea + aMode);
        if (scoreDiff !== 0) return scoreDiff;
        return (b.rating ?? 0) - (a.rating ?? 0);
      })
      .slice(0, 4);
  }, [locations, location, getEffectiveLocation]);

  const handleGalleryTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleGalleryTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || approvedPhotos.length <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const dx = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(dx) < 40) return;
    if (dx < 0) {
      setActivePhotoIdx((safePhotoIdx + 1) % approvedPhotos.length);
    } else {
      setActivePhotoIdx((safePhotoIdx - 1 + approvedPhotos.length) % approvedPhotos.length);
    }
  };

  const waUrl = buildWhatsAppUrl(
    `Hi ${settings.brand_name}! Sharing feedback or asking a question about ${location.name} (${location.area}, ${location.city}).`,
    settings.whatsapp_number
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 sm:pt-10 pb-28 md:pb-14 space-y-8 sm:space-y-10">
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center justify-between gap-2">
        <ol className="flex flex-wrap items-center gap-1.5 text-xs sm:text-sm text-[#5c4e45]">
          <li>
            <Link to="/" className="hover:text-[#1c1613] hover:underline">
              Home
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li>
            <Link to="/discover" className="hover:text-[#1c1613] hover:underline">
              Discover
            </Link>
          </li>
          {areaSeoPath && (
            <>
              <li aria-hidden="true">/</li>
              <li>
                <Link to={areaSeoPath} className="hover:text-[#1c1613] hover:underline">
                  {location.area}
                </Link>
              </li>
            </>
          )}
          <li aria-hidden="true">/</li>
          <li className="font-semibold text-[#1c1613] truncate max-w-[220px] sm:max-w-none" aria-current="page">
            {location.name}
          </li>
        </ol>

        <Link
          to="/discover"
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1 rounded-full bg-white border border-[#e6ddd0] text-xs font-medium text-[#5c4e45] hover:text-[#1c1613] hover:border-[#b45309] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to explorer</span>
        </Link>
      </nav>

      {/* Expired or Suspended Subscription Alert Banner */}
      {isExpired && (
        <div className="rounded-2xl border border-[#fecaca] bg-[#fef2f2] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#991b1b] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[#991b1b]">Your subscription has expired</p>
              <p className="text-xs text-[#5c4e45]">
                {expiredPlanName ? `Your ${expiredPlanName} plan has ended. ` : ''}
                Renew your subscription to restore access to Wi-Fi speeds &amp; passwords, socket
                locations, food menus, prices, and booking.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openCheckout(renewPlanId)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-xs font-semibold shrink-0 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Renew Subscription</span>
          </button>
        </div>
      )}

      {isSuspended && (
        <div className="rounded-2xl border border-[#fde68a] bg-[#fffbeb] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#b45309] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[#92400e]">Subscription suspended</p>
              <p className="text-xs text-[#5c4e45]">
                Your subscription access is currently suspended. Protected cafe details are locked.
              </p>
            </div>
          </div>
          <Link
            to="/contact"
            className="inline-flex items-center justify-center min-h-[42px] px-4 py-2 rounded-xl bg-[#1c1613] text-white text-xs font-semibold shrink-0"
          >
            Contact Support
          </Link>
        </div>
      )}

      {/* Branch Header */}
      <header className="grid grid-cols-1 lg:grid-cols-12 gap-7 sm:gap-8 items-start">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className="px-2.5 py-1 rounded-full bg-[#fef3c7] text-[#92400e]">
              {location.city} · {location.area}
            </span>
            {distText && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#ecfdf5] text-[#1b4d3e] font-mono-data">
                <Navigation className="w-3 h-3" aria-hidden="true" />
                {distText}
              </span>
            )}
            <span
              className={`px-2.5 py-1 rounded-full ${
                openStatus === 'open'
                  ? 'bg-[#ecfdf5] text-[#1b4d3e]'
                  : openStatus === 'closed'
                  ? 'bg-[#fef2f2] text-[#991b1b]'
                  : 'bg-[#f3ede3] text-[#5c4e45]'
              }`}
            >
              {openStatus === 'open'
                ? 'Open now'
                : openStatus === 'closed'
                ? 'Closed now'
                : 'Check hours'}
            </span>
            <span className={`px-2.5 py-1 rounded-full ${sourceMeta.badgeClass}`}>
              {sourceMeta.label}
            </span>
            {location.category && (
              <span className="px-2.5 py-1 rounded-full bg-white border border-[#e6ddd0] text-[#1c1613]">
                {location.category}
              </span>
            )}
            {location.featured && (
              <span className="px-2.5 py-1 rounded-full bg-[#1c1613] text-[#f59e0b]">Featured</span>
            )}
          </div>

          <h1 className="font-serif-display text-3xl sm:text-5xl font-bold text-[#1c1613] leading-[1.1] tracking-tight">
            {location.name}
          </h1>

          {/* Rating & Address */}
          <div className="flex flex-wrap items-center gap-2.5 text-sm text-[#5c4e45]">
            {location.rating !== null ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-white border border-[#e6ddd0] font-semibold text-[#1c1613]">
                <Star className="w-4 h-4 text-[#d97706] fill-[#d97706]" aria-hidden="true" />
                <span className="font-mono-data">{location.rating.toFixed(1)}</span>
                {location.rating_count !== null && (
                  <span className="text-[#5c4e45] font-normal text-xs">
                    ({location.rating_count})
                  </span>
                )}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs">
                <Star className="w-4 h-4 text-[#d97706]" aria-hidden="true" />
                Not rated yet
              </span>
            )}
            <span aria-hidden="true">·</span>
            <span>{location.address}</span>
          </div>

          {sourceMeta.type === 'google_places' && (
            <div className="p-3 rounded-xl bg-[#eff6ff] border border-[#bfdbfe] text-xs text-[#1e3a8a]">
              <strong>Google Places Discovery:</strong> Live business info is fetched from Google Maps. Work specs (Wi-Fi speed, power outlets, noise level) are marked <strong>Not verified</strong> until field-reviewed.
            </div>
          )}

          {isQuickScanSpot && (
            <div className="p-3 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] text-xs text-[#5c4e45]">
              <strong>Quick Local Spot:</strong> Focused on beverages, snacks, or local food. Work desk specifications may not apply.
            </div>
          )}

          <p className="text-base sm:text-lg text-[#5c4e45] leading-relaxed">
            {location.description || location.verdict || location.claims[0]}
          </p>

          {/* Direct Discovery & Cafe Platform Links */}
          <div className="flex flex-wrap gap-2.5 pt-1">
            {directionsUrl ? (
              <a
                href={directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  trackAnalyticsEvent('directions_click', {
                    cafe_name: location.name,
                    area: location.area,
                  })
                }
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold transition-colors"
              >
                <MapPin className="w-4 h-4" aria-hidden="true" />
                <span>Get Directions</span>
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </a>
            ) : (
              <span
                aria-disabled="true"
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#e6ddd0] text-[#5c4e45] text-sm font-semibold cursor-not-allowed"
              >
                <MapPin className="w-4 h-4" aria-hidden="true" />
                <span>Location Unavailable</span>
              </span>
            )}

            {viewOnMapsUrl && (
              <a
                href={viewOnMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-sm font-semibold transition-colors"
              >
                <Navigation className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                <span>View on Google Maps</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => void handleCopyAddress()}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-sm font-semibold transition-colors"
            >
              {copiedAddress ? (
                <Check className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
              ) : (
                <Copy className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
              )}
              <span>{copiedAddress ? 'Address Copied' : 'Copy Address'}</span>
            </button>

            {unlocked.amenities && safeExternalHttpUrl(location.website_url) && (
              <a
                href={safeExternalHttpUrl(location.website_url)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1c1613] hover:bg-[#312722] text-white text-sm font-semibold transition-colors"
              >
                <Globe className="w-4 h-4" aria-hidden="true" />
                <span>Visit Website</span>
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </a>
            )}

            {unlocked.food_menu && safeExternalHttpUrl(location.menu_url) && (
              <a
                href={safeExternalHttpUrl(location.menu_url)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-sm font-semibold transition-colors"
              >
                <Utensils className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                <span>View Menu</span>
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </a>
            )}

            {unlocked.amenities && safeExternalHttpUrl(location.instagram_url) && (
              <a
                href={safeExternalHttpUrl(location.instagram_url)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-sm font-semibold transition-colors"
              >
                <Instagram className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                <span>Instagram</span>
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </a>
            )}

            {unlocked.amenities && location.phone && (
              <a
                href={`tel:${location.phone.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#ecfdf5] border border-[#a7f3d0] text-[#1b4d3e] text-sm font-semibold"
              >
                <Phone className="w-4 h-4" aria-hidden="true" />
                <span>Call Cafe</span>
              </a>
            )}
          </div>

          {/* Save / Favourite / Collection / Compare / Share Strip */}
          <div className="flex flex-wrap items-center gap-2 pt-1 relative">
            <button
              type="button"
              onClick={() => void handleSaveToggle(false)}
              className={`inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                saved
                  ? 'bg-[#fef3c7] border-[#f59e0b]/50 text-[#92400e]'
                  : 'bg-white border-[#e6ddd0] text-[#1c1613] hover:border-[#b45309]'
              }`}
            >
              <Bookmark className={`w-4 h-4 ${saved ? 'fill-[#92400e]' : ''}`} aria-hidden="true" />
              <span>{saved ? 'Saved to Library' : 'Save Cafe'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSaveToggle(true)}
              className={`inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                favourited
                  ? 'bg-[#fef2f2] border-[#fecaca] text-[#b91c1c]'
                  : 'bg-white border-[#e6ddd0] text-[#1c1613] hover:border-[#b45309]'
              }`}
            >
              <Heart
                className={`w-4 h-4 ${favourited ? 'fill-[#b91c1c] text-[#b91c1c]' : ''}`}
                aria-hidden="true"
              />
              <span>{favourited ? 'Favourited' : 'Favourite'}</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  if (!collectionsAllowed) {
                    openUpgradeModal({
                      featureName: 'Personal Cafe Collections',
                      requiredPlan: 'plus',
                      description: isExpired
                        ? 'Your subscription has expired. Renew your plan to organize cafes into custom collections.'
                        : 'Organize Bengaluru cafes into custom lists like "Indiranagar Deep Work" or "Budget Study Spots".',
                    });
                    return;
                  }
                  setCollectionMenuOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-xs font-semibold transition-colors"
              >
                {!collectionsAllowed ? (
                  <Lock className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                ) : (
                  <FolderPlus className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                )}
                <span>Add to Collection</span>
              </button>

              {collectionsAllowed && collectionMenuOpen && (
                <div className="absolute left-0 mt-2 w-64 rounded-2xl bg-white border border-[#e6ddd0] shadow-xl p-2 z-30 space-y-1">
                  {collections.length === 0 ? (
                    <div className="p-2.5 text-xs text-[#5c4e45] space-y-2">
                      <p>You haven&apos;t created a cafe collection yet.</p>
                      <Link
                        to="/account"
                        className="inline-block font-semibold text-[#b45309] hover:underline"
                      >
                        Create one in My Account &rarr;
                      </Link>
                    </div>
                  ) : (
                    collections.map((col) => (
                      <button
                        key={col.id}
                        type="button"
                        onClick={async () => {
                          await addCafeToCollection(col.id, cafeSnapshot);
                          setCollectionMenuOpen(false);
                          setCollectionAddedNotice(`Added to "${col.name}"`);
                        }}
                        className="w-full min-h-[40px] text-left px-3 py-2 rounded-xl hover:bg-[#faf7f2] text-xs font-semibold text-[#1c1613] flex items-center justify-between"
                      >
                        <span className="truncate">{col.name}</span>
                        <span className="text-[11px] text-[#5c4e45] font-mono-data">
                          {col.items.length}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => toggleCompareCafe(location)}
              className={`inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                inCompare
                  ? 'bg-[#1b4d3e] border-[#1b4d3e] text-white'
                  : 'bg-white border-[#e6ddd0] text-[#1c1613] hover:border-[#b45309]'
              }`}
            >
              {!compareAllowed ? (
                <Lock className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
              ) : (
                <GitCompareArrows className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{inCompare ? 'Added to Compare' : 'Compare Cafe'}</span>
            </button>

            <button
              type="button"
              disabled={followBusy}
              onClick={() => void handleFollowToggle()}
              className={`inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                isFollowingCafe
                  ? 'bg-[#ecfdf5] border-[#a7f3d0] text-[#1b4d3e]'
                  : 'bg-white border-[#e6ddd0] text-[#1c1613] hover:border-[#b45309]'
              }`}
            >
              <Bell className={`w-4 h-4 ${isFollowingCafe ? 'text-[#1b4d3e]' : 'text-[#b45309]'}`} aria-hidden="true" />
              <span>{followBusy ? 'Updating...' : isFollowingCafe ? 'Following Cafe' : 'Follow Cafe'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleShareCafe()}
              className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-xs font-semibold transition-colors"
            >
              <Share2 className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
              <span>{copiedShare ? 'Link copied!' : 'Share'}</span>
            </button>

            {collectionAddedNotice && (
              <span className="text-xs font-semibold text-[#1b4d3e]">
                {collectionAddedNotice}
              </span>
            )}
          </div>
        </div>

        {/* Real Cafe Photo Gallery */}
        <div className="lg:col-span-5">
          {approvedPhotos.length > 0 ? (
            <div className="space-y-3">
              <div
                className="relative group rounded-2xl overflow-hidden border border-[#e6ddd0] bg-[#f3ede3] touch-pan-y shadow-xs"
                onTouchStart={handleGalleryTouchStart}
                onTouchEnd={handleGalleryTouchEnd}
              >
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  className="block w-full text-left cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b45309]"
                  aria-label={`Open full-size photo gallery for ${location.name}`}
                >
                  <ResilientPhoto
                    key={approvedPhotos[safePhotoIdx]}
                    src={approvedPhotos[safePhotoIdx]}
                    alt={`${location.name} (${location.area}) photograph ${safePhotoIdx + 1} of ${approvedPhotos.length}`}
                    className="w-full aspect-[4/3] group-hover:scale-105 transition-transform duration-500"
                    priority
                  />
                </button>

                {approvedPhotos.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActivePhotoIdx(
                          (safePhotoIdx - 1 + approvedPhotos.length) % approvedPhotos.length
                        );
                      }}
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 text-[#1c1613] border border-[#e6ddd0] shadow-sm hover:bg-white flex items-center justify-center transition-colors"
                      aria-label="Previous cafe photo"
                    >
                      <ChevronLeft className="w-5 h-5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActivePhotoIdx((safePhotoIdx + 1) % approvedPhotos.length);
                      }}
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 text-[#1c1613] border border-[#e6ddd0] shadow-sm hover:bg-white flex items-center justify-center transition-colors"
                      aria-label="Next cafe photo"
                    >
                      <ChevronRight className="w-5 h-5" aria-hidden="true" />
                    </button>
                  </>
                )}

                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#1c1613]/80 text-white text-xs font-mono-data font-medium">
                    <Images className="w-3.5 h-3.5 text-[#f59e0b]" aria-hidden="true" />
                    <span>
                      {safePhotoIdx + 1} / {approvedPhotos.length}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    className="pointer-events-auto inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg bg-white/95 hover:bg-white text-[#1c1613] border border-[#e6ddd0] shadow-xs text-xs font-semibold transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Expand</span>
                  </button>
                </div>
              </div>

              {approvedPhotos.length > 1 && (
                <div
                  className="grid grid-cols-5 gap-2"
                  role="tablist"
                  aria-label={`${location.name} photo thumbnails`}
                >
                  {approvedPhotos.map((photoUrl, idx) => {
                    const isActive = idx === safePhotoIdx;
                    return (
                      <button
                        key={photoUrl}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-label={`View ${location.name} photo ${idx + 1}`}
                        onClick={() => setActivePhotoIdx(idx)}
                        className={`relative aspect-[4/3] rounded-xl overflow-hidden border transition-all focus:outline-none ${
                          isActive
                            ? 'border-[#b45309] ring-2 ring-[#b45309] opacity-100'
                            : 'border-[#e6ddd0] opacity-75 hover:opacity-100'
                        }`}
                      >
                        <ResilientPhoto
                          src={photoUrl}
                          alt={`${location.name} gallery thumbnail ${idx + 1}`}
                          className="w-full h-full"
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="aspect-[4/3] rounded-2xl border border-[#e6ddd0] bg-white p-7 flex flex-col justify-between text-[#1c1613]">
              <div className="flex items-center justify-between text-xs text-[#5c4e45]">
                <span className="font-mono-data uppercase font-medium">
                  {location.city} · {location.area}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#fef3c7] text-[#92400e] font-semibold">
                  Verified Data
                </span>
              </div>
              <div className="space-y-2">
                <p className="font-serif-display text-2xl font-bold">{location.name}</p>
                <p className="text-sm text-[#5c4e45] leading-relaxed">
                  Real cafe photographs are sourced only from official cafe websites, official
                  Instagram pages, or verified field visits.
                </p>
              </div>
              <p className="text-xs text-[#5c4e45] font-mono-data">{location.timings}</p>
            </div>
          )}
        </div>
      </header>

      {/* Two Independent Quality Scores (Work-Ready Score & Information Confidence Score) */}
      {isFeatureEnabled('quality_scores') && workReadyScore && confidenceScore && (
        <section aria-labelledby="quality-scores-heading" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#b45309]">
                Independent Cafe Quality Evaluation
              </p>
              <h2
                id="quality-scores-heading"
                className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]"
              >
                Work-Ready &amp; Information Confidence Scores
              </h2>
              <p className="text-xs text-[#5c4e45] mt-0.5">
                Kept strictly separate from customer star ratings (
                {location.rating !== null ? `${location.rating.toFixed(1)}/5` : 'Not rated yet'}).
                Missing fields are never fabricated.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowScoreBreakdown((v) => !v)}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-xs font-semibold text-[#1c1613] transition-colors"
            >
              <span>{showScoreBreakdown ? 'Hide Score Breakdown' : 'Inspect Score Breakdown'}</span>
              <ChevronDown
                className={`w-4 h-4 transition-transform ${showScoreBreakdown ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* A. Work-Ready Score Card */}
            <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 sm:p-6 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#1b4d3e]">
                    A · Work-Ready Score
                  </p>
                  <p className="text-base font-bold text-[#1c1613]">{workReadyScore.label}</p>
                </div>
                <div className="text-right shrink-0">
                  {workReadyScore.score !== null ? (
                    <p className="font-mono-data tabular-nums text-2xl sm:text-3xl font-bold text-[#1b4d3e]">
                      {workReadyScore.score}
                      <span className="text-xs font-medium text-[#5c4e45]">/100</span>
                    </p>
                  ) : (
                    <p className="text-xs font-semibold text-[#5c4e45]">Not verified yet</p>
                  )}
                </div>
              </div>
              <p className="text-xs text-[#5c4e45] leading-relaxed">
                Evaluates Wi-Fi, charging points, desk seating, acoustics, session affordability,
                and study/work fit ({workReadyScore.verifiedFactorCount} verified signals recorded).
              </p>
              {showScoreBreakdown && (
                <ul className="pt-3 border-t border-[#e6ddd0] space-y-2 text-xs">
                  {workReadyScore.breakdown.map((factor) => {
                    const maskedDetail =
                      factor.key === 'affordability' && !unlocked.menu_pricing
                        ? 'Unlock menu & budget pricing (from ₹79/mo) to inspect cost score detail'
                        : factor.detail;
                    return (
                      <li key={factor.key} className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <span className="font-semibold text-[#1c1613]">{factor.label}:</span>{' '}
                          <span className="text-[#5c4e45]">{maskedDetail}</span>
                        </div>
                        <span className="font-mono-data tabular-nums font-semibold text-[#1c1613] shrink-0">
                          {factor.key === 'affordability' && !unlocked.menu_pricing
                            ? 'Locked'
                            : `${factor.points}/${factor.maxPoints}`}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* B. Information Confidence Score Card */}
            <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 sm:p-6 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#b45309]">
                    B · Information Confidence Score
                  </p>
                  <p className="text-base font-bold text-[#1c1613]">
                    {confidenceScore.tier} Verification Confidence
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono-data tabular-nums text-2xl sm:text-3xl font-bold text-[#b45309]">
                    {confidenceScore.score}
                    <span className="text-xs font-medium text-[#5c4e45]">/100</span>
                  </p>
                </div>
              </div>
              <div className="text-xs text-[#5c4e45] space-y-1">
                <p>
                  Provenance:{' '}
                  <span className="font-semibold text-[#1c1613]">
                    {confidenceScore.provenanceTags.map((t) => t.label).join(' · ')}
                  </span>
                </p>
                <p>
                  Last verified:{' '}
                  <span className="font-semibold text-[#1c1613]">
                    {confidenceScore.lastVerifiedLabel}
                  </span>
                </p>
              </div>
              {showScoreBreakdown && (
                <ul className="pt-3 border-t border-[#e6ddd0] space-y-2 text-xs">
                  {confidenceScore.breakdown.map((factor) => (
                    <li key={factor.key} className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-semibold text-[#1c1613]">{factor.label}:</span>{' '}
                        <span className="text-[#5c4e45]">{factor.detail}</span>
                      </div>
                      <span className="font-mono-data tabular-nums font-semibold text-[#1c1613] shrink-0">
                        {factor.points}/{factor.maxPoints}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Workspace, Study & Budget Specs */}
      <section aria-labelledby="specs-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="specs-heading" className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]">
            Workspace, Wi-Fi &amp; Budget Details
          </h2>
          {plans.length > 0 && (
            <Link
              to="/pricing"
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-full bg-white border border-[#e6ddd0] text-xs font-semibold text-[#1c1613] hover:border-[#b45309] transition-colors"
            >
              <Award className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
              <span>View Membership Plans</span>
            </Link>
          )}
        </div>

        {!unlocked.wifi_details &&
        !unlocked.power_sockets &&
        !unlocked.workspace_details &&
        !unlocked.menu_pricing ? (
          <PremiumLockCard
            title="Wi-Fi, Power Sockets & Workspace Specs"
            description="Verified Wi-Fi speeds, Wi-Fi passwords, charging socket availability, acoustic noise ratings, seating capacity, and average budget are reserved for active subscribers."
            previewHints={[
              'Wi-Fi speed & credentials',
              'Power socket availability & locations',
              'Acoustic noise & desk suitability',
              'Average spend per person',
            ]}
            lockReason={lockReason}
            allowedPlanIds={allowedPlanIds}
          />
        ) : (
          <>
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {unlocked.wifi_details ? (
                <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 space-y-2">
                  <dt className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#5c4e45]">
                    <Wifi className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                    <span>Wi-Fi Speed</span>
                  </dt>
                  <dd className="text-xs font-semibold text-[#1b4d3e]">
                    {location.wifi_available === 'yes'
                      ? 'Wi-Fi Available'
                      : location.wifi_available === 'no'
                      ? 'No Wi-Fi'
                      : 'Availability not verified'}
                  </dd>
                  <p className="font-mono-data text-lg sm:text-xl font-bold text-[#1c1613]">
                    {location.wifi_mbps !== null ? `${location.wifi_mbps} Mbps` : 'Speed not verified'}
                  </p>
                  {location.wifi_password && (
                    <div className="pt-2 mt-1 border-t border-[#e6ddd0] flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#5c4e45]">
                        Pass:{' '}
                        <code className="font-mono-data font-bold text-[#1c1613]">
                          {location.wifi_password}
                        </code>
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyWifiPassword()}
                        className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-0.5 rounded-lg bg-[#faf7f2] border border-[#e6ddd0] text-[11px] font-semibold text-[#1c1613] hover:border-[#b45309]"
                      >
                        {copiedWifiPass ? (
                          <Check className="w-3 h-3 text-[#1b4d3e]" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>{copiedWifiPass ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <PremiumLockCard
                  compact
                  title="Wi-Fi Details & Password"
                  lockReason={lockReason}
                  allowedPlanIds={allowedPlanIds}
                />
              )}

              {unlocked.power_sockets ? (
                <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 space-y-1.5">
                  <dt className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#5c4e45]">
                    <Plug className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                    <span>Charging Sockets</span>
                  </dt>
                  <dd className="font-mono-data text-lg sm:text-xl font-bold text-[#1c1613] pt-1">
                    {location.sockets_count !== null
                      ? `${location.sockets_count} available`
                      : location.charging_sockets === 'yes' || location.sockets_claimed
                      ? 'Sockets available'
                      : location.charging_sockets === 'no'
                      ? 'Not available'
                      : 'Not verified'}
                  </dd>
                </div>
              ) : (
                <PremiumLockCard
                  compact
                  title="Power Socket Info"
                  lockReason={lockReason}
                  allowedPlanIds={allowedPlanIds}
                />
              )}

              {unlocked.workspace_details ? (
                <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 space-y-1.5">
                  <dt className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#5c4e45]">
                    <Volume2 className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                    <span>Noise Level</span>
                  </dt>
                  <dd className="text-base font-semibold pt-1 text-[#1c1613]">
                    {location.noise_level !== null
                      ? `${noiseSummary} · ${NOISE_LABELS[location.noise_level]}`
                      : 'Not measured yet'}
                  </dd>
                </div>
              ) : (
                <PremiumLockCard
                  compact
                  title="Workspace Acoustics"
                  lockReason={lockReason}
                  allowedPlanIds={allowedPlanIds}
                />
              )}

              {unlocked.menu_pricing ? (
                <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 space-y-1.5">
                  <dt className="text-xs font-semibold uppercase tracking-wider text-[#5c4e45]">
                    Price Range &amp; Budget
                  </dt>
                  <dd className="font-mono-data text-lg sm:text-xl font-bold text-[#1c1613] pt-1">
                    {location.price_range ||
                      (location.avg_cost_per_person !== null
                        ? `₹${location.avg_cost_per_person} avg`
                        : startingPrice)}
                  </dd>
                  {location.price_range && location.avg_cost_per_person !== null && (
                    <p className="text-xs text-[#5c4e45] font-mono-data">
                      {startingPrice} · ~₹{location.avg_cost_per_person} per person
                    </p>
                  )}
                </div>
              ) : (
                <PremiumLockCard
                  compact
                  title="Budget & Menu Pricing"
                  lockReason={lockReason}
                  allowedPlanIds={allowedPlanIds}
                />
              )}
            </dl>

            {/* Study & Work Readiness Row */}
            {unlocked.workspace_details ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div className="bg-white rounded-2xl border border-[#e6ddd0] p-4 space-y-1">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-[#5c4e45]">
                      <Briefcase className="w-3.5 h-3.5 text-[#1b4d3e]" aria-hidden="true" />
                      <span>Working</span>
                    </p>
                    <p className="text-sm font-semibold text-[#1c1613]">
                      {formatAmenityLabel(
                        location.suitable_for_working,
                        'Suitable for remote work',
                        'Better for casual visits'
                      )}
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl border border-[#e6ddd0] p-4 space-y-1">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-[#5c4e45]">
                      <BookOpen className="w-3.5 h-3.5 text-[#1b4d3e]" aria-hidden="true" />
                      <span>Studying</span>
                    </p>
                    <p className="text-sm font-semibold text-[#1c1613]">
                      {formatAmenityLabel(
                        location.suitable_for_studying,
                        'Good for focused study',
                        'Not ideal for study'
                      )}
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl border border-[#e6ddd0] p-4 space-y-1">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-[#5c4e45]">
                      <Armchair className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                      <span>Seating</span>
                    </p>
                    <p className="text-sm font-semibold text-[#1c1613]">
                      {location.seating_info
                        ? location.seating_info
                        : formatAmenityLabel(
                            location.comfortable_seating,
                            'Comfortable seating',
                            'Compact seating'
                          )}
                    </p>
                    {location.ambience && (
                      <p className="text-[11px] text-[#5c4e45]">{location.ambience}</p>
                    )}
                  </div>

                  <div className="bg-white rounded-2xl border border-[#e6ddd0] p-4 space-y-1">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-[#5c4e45]">
                      <Laptop className="w-3.5 h-3.5 text-[#1b4d3e]" aria-hidden="true" />
                      <span>Laptops</span>
                    </p>
                    <p className="text-sm font-semibold text-[#1c1613]">
                      {location.laptop_friendly ? 'Laptop-friendly' : 'Not verified / Short visits'}
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl border border-[#e6ddd0] p-4 space-y-1">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-[#5c4e45]">
                      <Sun className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                      <span>Outdoor Seating</span>
                    </p>
                    <p className="text-sm font-semibold text-[#1c1613]">
                      {outdoorFriendly
                        ? 'Outdoor / garden seating available'
                        : 'Outdoor seating not verified'}
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl border border-[#e6ddd0] p-4 space-y-1">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-[#5c4e45]">
                      <Clock className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                      <span>Hours &amp; Stay</span>
                    </p>
                    <p className="text-xs font-semibold text-[#1c1613] leading-snug">
                      {location.timings}
                    </p>
                    <p className="text-[11px] text-[#5c4e45]">
                      {location.min_spend ? `Min spend ${location.min_spend}` : 'No min spend noted'} ·{' '}
                      {location.time_limit || 'No time limit reported'}
                    </p>
                  </div>
                </div>

                {/* Workspace Options & Seat Availability */}
                <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#1b4d3e]">
                      Workspace Options &amp; Seat Availability
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {workspaceTypes.map((wt) => (
                        <span
                          key={wt}
                          className="px-3 py-1 rounded-full bg-[#faf7f2] border border-[#e6ddd0] text-xs font-medium text-[#1c1613]"
                        >
                          {wt}
                        </span>
                      ))}
                      {location.seating_info && (
                        <span className="px-3 py-1 rounded-full bg-[#ecfdf5] text-[#1b4d3e] text-xs font-semibold">
                          {location.seating_info}
                        </span>
                      )}
                    </div>
                  </div>

                  {settings.bookings_enabled && unlocked.booking && (
                    <button
                      type="button"
                      onClick={() => {
                        setBookingOpen(true);
                        document
                          .getElementById('reserve-workspace-card')
                          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      }}
                      className="shrink-0 inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-xs font-semibold transition-colors"
                    >
                      <CalendarCheck className="w-4 h-4" aria-hidden="true" />
                      <span>Check Available Seats &amp; Book</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <PremiumLockCard
                title="Cafe Workspace Seating & Hours Policy"
                description="Detailed seating capacity, minimum spend policies, time limits, and study/work ratings are unlocked with an active subscription."
                lockReason={lockReason}
                allowedPlanIds={allowedPlanIds}
              />
            )}
          </>
        )}

        {/* Live Google Weekly Opening Hours */}
        {liveOpeningHours.length > 0 && (
          <div className="bg-white rounded-2xl border border-[#e6ddd0] p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#5c4e45] mb-2">
              Weekly Opening Hours (Google Maps)
            </p>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-1 text-xs text-[#1c1613]">
              {liveOpeningHours.map((line) => (
                <li key={line} className="font-medium">
                  {line}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Main Column + Location Map Pin & Platform Links Aside */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-6 sm:space-y-8">
          {/* Food & Beverage Menu & Prices */}
          <section className="bg-white rounded-2xl border border-[#e6ddd0] p-5 sm:p-8 space-y-5">
            <button
              type="button"
              onClick={() => toggleSection('menu')}
              aria-expanded={openSections.menu}
              className="md:hidden w-full min-h-[44px] flex items-center justify-between gap-2 text-left"
            >
              <span className="inline-flex items-center gap-2 font-serif-display text-xl font-bold text-[#1c1613]">
                <Coffee className="w-5 h-5 text-[#b45309] shrink-0" aria-hidden="true" />
                <span>Food &amp; Beverage Menu</span>
              </span>
              <ChevronDown
                className={`w-5 h-5 text-[#5c4e45] shrink-0 transition-transform ${
                  openSections.menu ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            <div className="hidden md:flex items-center justify-between gap-2">
              <h2 className="font-serif-display text-2xl font-bold text-[#1c1613]">
                Food &amp; Beverage Menu &amp; Prices
              </h2>
              <Coffee className="w-5 h-5 text-[#b45309]" aria-hidden="true" />
            </div>

            <div className={`${openSections.menu ? 'block' : 'hidden'} md:block space-y-5`}>
              {!unlocked.food_menu ? (
                <PremiumLockCard
                  title="Full Food & Beverage Menu & Prices"
                  description="Sign in with an active subscription to browse full coffee, tea, snacks, and meal menus with verified INR pricing."
                  previewHints={[
                    'Coffee, tea & snacks price bands',
                    'Full itemised menu & dietary tags',
                    'Popular items & combo specials',
                  ]}
                  lockReason={lockReason}
                  allowedPlanIds={allowedPlanIds}
                />
              ) : hasAnyFoodPrices ? (
                <>
                  {!unlocked.menu_pricing && (
                    <PremiumLockCard
                      compact
                      title="Unlock Item Prices (From ₹79/mo)"
                      description="Popular items and food & beverage offerings are visible on your Free Explorer account. Subscribe to Cafe Desk Plus (starting at ₹79/month) to see verified prices for specific items."
                      lockReason={lockReason}
                      allowedPlanIds={allowedPlanIds}
                    />
                  )}

                  {unlocked.menu_pricing &&
                    (location.coffee_price ||
                      location.tea_price ||
                      location.snacks_price ||
                      location.meals_price) && (
                      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {location.coffee_price && (
                          <div className="p-3.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0]">
                            <dt className="text-xs font-medium text-[#5c4e45]">Coffee</dt>
                            <dd className="font-mono-data text-sm font-bold text-[#1c1613] mt-0.5">
                              {location.coffee_price}
                            </dd>
                          </div>
                        )}
                        {location.tea_price && (
                          <div className="p-3.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0]">
                            <dt className="text-xs font-medium text-[#5c4e45]">Tea</dt>
                            <dd className="font-mono-data text-sm font-bold text-[#1c1613] mt-0.5">
                              {location.tea_price}
                            </dd>
                          </div>
                        )}
                        {location.snacks_price && (
                          <div className="p-3.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0]">
                            <dt className="text-xs font-medium text-[#5c4e45]">Snacks</dt>
                            <dd className="font-mono-data text-sm font-bold text-[#1c1613] mt-0.5">
                              {location.snacks_price}
                            </dd>
                          </div>
                        )}
                        {location.meals_price && (
                          <div className="p-3.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0]">
                            <dt className="text-xs font-medium text-[#5c4e45]">Meals</dt>
                            <dd className="font-mono-data text-sm font-bold text-[#1c1613] mt-0.5">
                              {location.meals_price}
                            </dd>
                          </div>
                        )}
                      </dl>
                    )}

                  {isFeatureEnabled('menu_intelligence') && menuIntelligence && menuIntelligence.buckets.length > 0 && (
                    <div className="rounded-xl bg-[#faf7f2] border border-[#e6ddd0] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wider text-[#b45309]">
                            Menu Intelligence &amp; Category Comparison
                          </p>
                          <p className="text-xs text-[#5c4e45]">
                            Source: <strong className="text-[#1c1613]">{menuIntelligence.sourceLabel}</strong> · Updated{' '}
                            <strong className="text-[#1c1613]">{menuIntelligence.updatedLabel}</strong>
                          </p>
                        </div>
                        <div className="text-[11px] font-mono-data text-[#5c4e45]">
                          {menuIntelligence.totalItems} items · {menuIntelligence.confirmedPricedCount} confirmed · {menuIntelligence.missingPriceCount} unpriced
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveMenuBucket('All')}
                          className={`min-h-[32px] px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                            activeMenuBucket === 'All'
                              ? 'bg-[#1c1613] text-white border-[#1c1613]'
                              : 'bg-white text-[#5c4e45] border-[#e6ddd0] hover:border-[#b45309]'
                          }`}
                        >
                          All Categories
                        </button>
                        {menuIntelligence.buckets.map((b) => (
                          <button
                            key={b.bucket}
                            type="button"
                            onClick={() => setActiveMenuBucket(b.bucket)}
                            className={`min-h-[32px] px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                              activeMenuBucket === b.bucket
                                ? 'bg-[#1c1613] text-white border-[#1c1613]'
                                : 'bg-white text-[#5c4e45] border-[#e6ddd0] hover:border-[#b45309]'
                            }`}
                          >
                            {b.bucket} ({b.entries.length})
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {menuIntelligence.buckets
                          .filter((b) => activeMenuBucket === 'All' || b.bucket === activeMenuBucket)
                          .map((b) => (
                            <div
                              key={`intel-${b.bucket}`}
                              className="p-3 rounded-xl bg-white border border-[#e6ddd0] flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#1c1613]">{b.bucket}</p>
                                <p className="text-[11px] text-[#5c4e45] truncate">
                                  {b.confirmedCount > 0
                                    ? `${b.confirmedCount} confirmed item price${b.confirmedCount === 1 ? '' : 's'}`
                                    : b.estimateCount > 0
                                    ? 'Category estimate range'
                                    : 'Listed items · pricing unverified'}
                                </p>
                              </div>
                              <div className="text-right shrink-0 font-mono-data">
                                {!unlocked.menu_pricing ? (
                                  <button
                                    type="button"
                                    onClick={() => openCheckout(renewPlanId)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#fef3c7] border border-[#f59e0b]/40 text-[11px] font-semibold text-[#92400e]"
                                  >
                                    <Lock className="w-3 h-3" aria-hidden="true" />
                                    <span>₹79+ Plan</span>
                                  </button>
                                ) : b.confirmedLowestInr !== null ? (
                                  <div>
                                    <p className="text-xs font-bold text-[#1b4d3e]">
                                      From ₹{b.confirmedLowestInr}
                                    </p>
                                    <p className="text-[10px] text-[#5c4e45]">
                                      {b.confirmedAvgInr !== null ? `Avg ₹${b.confirmedAvgInr}` : 'Confirmed'}
                                    </p>
                                  </div>
                                ) : b.bandText ? (
                                  <div>
                                    <p className="text-xs font-bold text-[#b45309]">{b.bandText}</p>
                                    <p className="text-[10px] text-[#5c4e45]">Estimate band</p>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-[#5c4e45]">Price N/A</span>
                                )}
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  {location.popular_items.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#5c4e45]">
                        Popular Items
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {location.popular_items.map((item, idx) => {
                          const displayItem = unlocked.menu_pricing
                            ? item
                            : stripInlineRupeePrice(item);
                          if (!displayItem) return null;
                          return (
                            <span
                              key={`${displayItem}-${idx}`}
                              className="px-3 py-1 rounded-full bg-[#faf7f2] border border-[#e6ddd0] text-xs font-medium text-[#1c1613]"
                            >
                              {displayItem}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {structuredMenuItems.length > 0 ? (
                    <div className="divide-y divide-[#e6ddd0] pt-2 border-t border-[#e6ddd0]">
                      {structuredMenuItems.map((item) => (
                        <div
                          key={item.id}
                          className={`py-3.5 flex items-start justify-between gap-4 ${
                            item.available ? '' : 'opacity-60'
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            {item.photo_url && (
                              <img
                                src={item.photo_url}
                                alt={`${item.name} at ${location.name}, ${location.area}`}
                                width={56}
                                height={56}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-14 h-14 rounded-xl object-cover border border-[#e6ddd0] shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                                <span className="uppercase tracking-wider text-[#b45309]">
                                  {item.category}
                                </span>
                                {item.dietary !== 'na' && (
                                  <span
                                    className={
                                      item.dietary === 'non_veg'
                                        ? 'text-[#b91c1c]'
                                        : 'text-[#1b4d3e]'
                                    }
                                  >
                                    · {item.dietary === 'non_veg' ? 'Non-Veg' : item.dietary === 'vegan' ? 'Vegan' : 'Veg'}
                                  </span>
                                )}
                                {item.is_bestseller && (
                                  <span className="text-[#b45309]">· Bestseller</span>
                                )}
                                {item.is_featured && (
                                  <span className="text-[#1d4ed8]">· Featured</span>
                                )}
                                {!item.available && (
                                  <span className="text-[#b91c1c]">· Currently unavailable</span>
                                )}
                              </div>
                              <p className="text-base font-semibold text-[#1c1613]">
                                {unlocked.menu_pricing ? item.name : stripInlineRupeePrice(item.name)}
                              </p>
                              {item.description && (
                                <p className="text-sm text-[#5c4e45] mt-0.5">{item.description}</p>
                              )}
                            </div>
                          </div>
                          <div className="font-mono-data text-sm font-bold text-[#1c1613] shrink-0 text-right">
                            {!unlocked.menu_pricing ? (
                              <button
                                type="button"
                                onClick={() => openCheckout(renewPlanId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#fef3c7] border border-[#f59e0b]/40 text-xs font-semibold text-[#92400e] hover:bg-[#fde68a] transition-colors"
                              >
                                <Lock className="w-3 h-3" aria-hidden="true" />
                                <span>₹79+ Plan</span>
                              </button>
                            ) : item.price_inr <= 0 ? (
                              <span className="text-xs font-normal text-[#5c4e45]">
                                Price not available
                              </span>
                            ) : item.discount_price_inr !== null &&
                              item.discount_price_inr !== undefined &&
                              item.discount_price_inr < item.price_inr ? (
                              <>
                                <span className="text-[#1b4d3e]">₹{item.discount_price_inr}</span>
                                <del className="text-[#5c4e45] font-normal ml-1.5 text-xs">
                                  ₹{item.price_inr}
                                </del>
                              </>
                            ) : (
                              <span>₹{item.price_inr}</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    location.menu_services.length > 0 && (
                      <div className="divide-y divide-[#e6ddd0] pt-2 border-t border-[#e6ddd0]">
                        {location.menu_services.map((item, idx) => (
                          <div
                            key={`${item.name}-${idx}`}
                            className="py-3 flex items-start justify-between gap-4"
                          >
                            <div>
                              <p className="text-xs font-semibold uppercase tracking-wider text-[#b45309]">
                                {item.category}
                              </p>
                              <p className="text-base font-semibold text-[#1c1613]">
                                {unlocked.menu_pricing ? item.name : stripInlineRupeePrice(item.name)}
                              </p>
                              {item.description && (
                                <p className="text-sm text-[#5c4e45] mt-0.5">{item.description}</p>
                              )}
                            </div>
                            {unlocked.menu_pricing && item.price ? (
                              <span className="font-mono-data text-sm font-bold text-[#1c1613] shrink-0">
                                {item.price}
                              </span>
                            ) : unlocked.menu_pricing ? (
                              <span className="text-xs text-[#5c4e45] shrink-0">
                                Price not available
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openCheckout(renewPlanId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#fef3c7] border border-[#f59e0b]/40 text-xs font-semibold text-[#92400e] hover:bg-[#fde68a] transition-colors shrink-0"
                              >
                                <Lock className="w-3 h-3" aria-hidden="true" />
                                <span>₹79+ Plan</span>
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )
                  )}
                </>
              ) : (
                <p className="text-sm text-[#5c4e45]">
                  Detailed beverage and food prices have not been verified yet for this cafe.
                </p>
              )}
            </div>
          </section>

          {/* Facilities & Best For */}
          {!unlocked.amenities ? (
            <PremiumLockCard
              title="Amenities, Atmosphere & Facilities"
              description="Full facility checklists, acoustic notes, and official platform links are reserved for active subscribers."
              previewHints={['Full facilities & power backup info', 'Work & study suitability tags']}
              lockReason={lockReason}
              allowedPlanIds={allowedPlanIds}
            />
          ) : (
            <div className="bg-white rounded-2xl border border-[#e6ddd0] p-5 sm:p-8 space-y-5">
              <button
                type="button"
                onClick={() => toggleSection('amenities')}
                aria-expanded={openSections.amenities}
                className="md:hidden w-full min-h-[44px] flex items-center justify-between gap-2 text-left"
              >
                <span className="font-serif-display text-xl font-bold text-[#1c1613]">
                  Amenities &amp; Atmosphere
                </span>
                <ChevronDown
                  className={`w-5 h-5 text-[#5c4e45] shrink-0 transition-transform ${
                    openSections.amenities ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              <div className={`${openSections.amenities ? 'block' : 'hidden'} md:block space-y-5`}>
                {location.facilities.length > 0 && (
                  <div>
                    <h2 className="hidden md:block font-serif-display text-xl font-bold text-[#1c1613] mb-3">
                      Amenities &amp; Atmosphere
                    </h2>
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm text-[#1c1613]">
                      {location.facilities.map((fac) => (
                        <li key={fac} className="flex items-center gap-2 font-medium">
                          <CheckCircle2
                            className="w-4 h-4 text-[#1b4d3e] shrink-0"
                            aria-hidden="true"
                          />
                          <span>{fac}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="pt-4 border-t border-[#e6ddd0]">
                  <h2 className="font-serif-display text-xl font-bold text-[#1c1613] mb-2">
                    Best For
                  </h2>
                  <p className="text-sm text-[#5c4e45]">{location.best_for.join(' · ')}</p>
                </div>

                {location.avoid_if && (
                  <div className="pt-4 border-t border-[#e6ddd0] flex items-start gap-2.5 text-sm">
                    <AlertTriangle
                      className="w-4 h-4 text-[#b45309] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p className="text-[#5c4e45]">
                      <strong className="text-[#1c1613]">Good to know:</strong> {location.avoid_if}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Cafe Visit Companion: Personal Checklist & Post-Visit Feedback */}
          {isFeatureEnabled('visit_companion') && (
            <section
              aria-labelledby="visit-companion-heading"
              className="bg-white rounded-2xl border border-[#e6ddd0] p-5 sm:p-8 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#1b4d3e]">
                    <ClipboardList className="w-4 h-4" aria-hidden="true" />
                    <span>Cafe Visit Companion</span>
                  </div>
                  <h2
                    id="visit-companion-heading"
                    className="font-serif-display text-xl font-bold text-[#1c1613]"
                  >
                    Personal Visit Checklist for {location.name}
                  </h2>
                </div>
                <span className="font-mono-data text-xs font-semibold text-[#5c4e45]">
                  {[visitChecklist.hours, visitChecklist.budget, visitChecklist.workspace, visitChecklist.route].filter(Boolean).length}/4 ready
                  {checklistSynced ? ' · Synced' : ''}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                {[
                  { key: 'hours' as const, label: 'Checked opening hours & best visit window' },
                  { key: 'budget' as const, label: 'Reviewed beverage & food budget fit' },
                  { key: 'workspace' as const, label: 'Confirmed seating, Wi-Fi & noise suitability' },
                  { key: 'route' as const, label: 'Saved route, distance & parking notes' },
                ].map((item) => {
                  const checked = visitChecklist[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() =>
                        updateVisitChecklist((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                      }
                      className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-colors ${
                        checked
                          ? 'bg-[#ecfdf5] border-[#a7f3d0] text-[#1b4d3e] font-semibold'
                          : 'bg-[#faf7f2] border-[#e6ddd0] text-[#1c1613] hover:border-[#b45309]'
                      }`}
                    >
                      {checked ? (
                        <CheckSquare className="w-4 h-4 shrink-0 text-[#1b4d3e]" aria-hidden="true" />
                      ) : (
                        <Square className="w-4 h-4 shrink-0 text-[#8c7a6b]" aria-hidden="true" />
                      )}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                <input
                  type="text"
                  value={visitChecklist.note}
                  onChange={(e) =>
                    updateVisitChecklist((prev) => ({ ...prev, note: e.target.value }))
                  }
                  placeholder="Optional personal visit note (e.g. sit by window sockets)..."
                  aria-label="Personal visit note"
                  className="flex-1 h-11 px-3.5 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs text-[#1c1613]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setOpenSections((prev) => ({ ...prev, reviews: true }));
                    document
                      .getElementById('reviews-community-section')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#1c1613] hover:bg-[#b45309] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
                >
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Post-Visit Review &amp; Check</span>
                </button>
              </div>
            </section>
          )}

          {/* Reviews, Ratings & Community Verdict */}
          <section
            id="reviews-community-section"
            className="bg-white rounded-2xl border border-[#e6ddd0] p-5 sm:p-8 space-y-5"
          >
            <button
              type="button"
              onClick={() => toggleSection('reviews')}
              aria-expanded={openSections.reviews}
              className="md:hidden w-full min-h-[44px] flex items-center justify-between gap-2 text-left"
            >
              <span className="inline-flex items-center gap-2 font-serif-display text-xl font-bold text-[#1c1613]">
                <Star className="w-5 h-5 text-[#d97706] fill-[#d97706] shrink-0" aria-hidden="true" />
                <span>Reviews &amp; Community Updates</span>
              </span>
              <ChevronDown
                className={`w-5 h-5 text-[#5c4e45] shrink-0 transition-transform ${
                  openSections.reviews ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            <div className="hidden md:flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Star className="w-5 h-5 text-[#d97706] fill-[#d97706]" aria-hidden="true" />
                <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
                  Reviews &amp; Community Verdict
                </h2>
              </div>
              <div className="flex items-center gap-3">
                {location.rating !== null ? (
                  <span className="font-mono-data text-sm font-semibold text-[#1c1613]">
                    {location.rating.toFixed(1)} / 5
                    {location.rating_count !== null ? ` (${location.rating_count} reviews)` : ''}
                  </span>
                ) : (
                  <span className="text-xs font-medium text-[#5c4e45]">Community verified guide</span>
                )}
                {(isFeatureEnabled('community_photos') || isFeatureEnabled('community_reviews')) && (
                  <button
                    type="button"
                    onClick={() => {
                      setContribError('');
                      setContribSuccess('');
                      setContribModalOpen(true);
                    }}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#faf7f2] border border-[#d6cbba] hover:border-[#b45309] text-xs font-semibold text-[#1c1613] inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                    <span>Add Photo / Price / Facility Check</span>
                  </button>
                )}
              </div>
            </div>

            <div className={`${openSections.reviews ? 'block' : 'hidden'} md:block space-y-5`}>
              {(isFeatureEnabled('community_photos') || isFeatureEnabled('community_reviews')) && (
                <div className="md:hidden">
                  <button
                    type="button"
                    onClick={() => {
                      setContribError('');
                      setContribSuccess('');
                      setContribModalOpen(true);
                    }}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#faf7f2] border border-[#d6cbba] hover:border-[#b45309] text-xs font-semibold text-[#1c1613] inline-flex items-center justify-center gap-1.5"
                  >
                    <Camera className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                    <span>Add Photo / Menu Price / Facility Check</span>
                  </button>
                </div>
              )}

              {location.verdict && (
                <p className="text-sm text-[#1c1613] leading-relaxed bg-[#faf7f2] p-4 rounded-xl border border-[#e6ddd0]">
                  {location.verdict}
                </p>
              )}

              {location.claims.length > 0 && (
                <ul className="space-y-2 text-sm text-[#5c4e45]">
                  {location.claims.map((claim, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="text-[#b45309] font-bold" aria-hidden="true">
                        ·
                      </span>
                      <span>{claim}</span>
                    </li>
                  ))}
                </ul>
              )}

              {location.source_name && (
                <div className="pt-3 border-t border-[#e6ddd0] text-xs text-[#5c4e45]">
                  Source:{' '}
                  {safeExternalHttpUrl(location.source_url) ? (
                    <a
                      href={safeExternalHttpUrl(location.source_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#1c1613] hover:text-[#b45309] underline underline-offset-4"
                    >
                      <span>{location.source_name}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <strong className="text-[#1c1613]">{location.source_name}</strong>
                  )}
                </div>
              )}

              {/* Community Facility Verification Strip + Member Reviews */}
              {isFeatureEnabled('community_reviews') && (
                <div className="pt-5 border-t border-[#e6ddd0] space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#1b4d3e]">
                        Verified Community Reviews &amp; Field Checks
                      </p>
                      <p className="text-xs text-[#5c4e45]">
                        Moderated visitor feedback · Earn +15 contributor points per verified review
                      </p>
                    </div>
                    {communityFeed && communityFeed.summary.count > 0 && (
                      <div className="text-xs font-mono-data tabular-nums text-[#1c1613]">
                        {communityFeed.summary.count} CafeDesk{' '}
                        {communityFeed.summary.count === 1 ? 'review' : 'reviews'} ·{' '}
                        {communityFeed.summary.avgRating}/5 avg
                        {communityFeed.summary.wifiYes > 0
                          ? ` · ${communityFeed.summary.wifiYes} Wi-Fi confirmed`
                          : ''}
                      </div>
                    )}
                  </div>

                  {/* Caller's pending moderation reviews */}
                  {communityFeed && communityFeed.myPendingReviews.length > 0 && (
                    <div className="space-y-2">
                      {communityFeed.myPendingReviews.map((rev) => (
                        <div
                          key={rev.id}
                          className="rounded-xl bg-[#fffbeb] border border-[#fde68a] p-3.5 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#92400e]">
                              Your review ({rev.rating}/5) ·{' '}
                              {rev.moderation_status === 'rejected'
                                ? 'Needs edit'
                                : 'Pending moderation'}
                            </span>
                            <span className="font-mono-data text-[#92400e]">
                              {new Date(rev.created_at).toLocaleDateString('en-IN')}
                            </span>
                          </div>
                          <p className="text-[#5c4e45]">{rev.review_text}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Approved Reviews */}
                  {communityFeed && communityFeed.reviews.length > 0 ? (
                    <div className="space-y-3">
                      {communityFeed.reviews.map((rev) => (
                        <article
                          key={rev.id}
                          className="rounded-xl bg-[#faf7f2] border border-[#e6ddd0] p-4 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-[#1c1613]">
                                {rev.author_name}
                              </span>
                              <span className="font-mono-data font-bold text-[#b45309]">
                                {rev.rating}.0 ★
                              </span>
                              <span className="text-[#5c4e45] capitalize">
                                · {rev.visit_purpose.replace('_', ' & ')}
                              </span>
                            </div>
                            <span className="font-mono-data text-[#5c4e45]">
                              {new Date(rev.created_at).toLocaleDateString('en-IN')}
                            </span>
                          </div>
                          <p className="text-sm text-[#1c1613] leading-relaxed">
                            {rev.review_text}
                          </p>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#5c4e45]">
                            <div className="flex flex-wrap items-center gap-2 font-mono-data">
                              {rev.wifi_confirmed !== 'unknown' && (
                                <span className="text-[#1b4d3e] font-semibold">
                                  Wi-Fi: {rev.wifi_confirmed === 'yes' ? 'Confirmed' : 'No Wi-Fi'}
                                </span>
                              )}
                              {rev.sockets_confirmed !== 'unknown' && (
                                <span className="text-[#1b4d3e] font-semibold">
                                  · Plugs: {rev.sockets_confirmed === 'yes' ? 'Yes' : 'Limited'}
                                </span>
                              )}
                              {rev.noise_observed !== null && (
                                <span>· Noise: {rev.noise_observed}/5</span>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={helpfulBusyId === rev.id}
                              onClick={async () => {
                                setHelpfulBusyId(rev.id);
                                try {
                                  const res = await fetch(
                                    resolveApiUrl(`/api/reviews/${rev.id}/helpful`),
                                    {
                                      method: 'POST',
                                      credentials: 'include',
                                      headers: await getUserAuthHeaders(),
                                    }
                                  );
                                  if (res.ok) {
                                    await refreshCommunityFeed();
                                  }
                                } finally {
                                  setHelpfulBusyId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-white border border-[#e6ddd0] hover:border-[#b45309] text-xs font-semibold text-[#1c1613]"
                            >
                              <ThumbsUp className="w-3 h-3 text-[#b45309]" aria-hidden="true" />
                              <span>Helpful ({rev.helpful_count})</span>
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#5c4e45]">
                      No community reviews published yet for {location.name}. Be the first visitor to share verified notes!
                    </p>
                  )}

                  {/* Submit a Review Form */}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setReviewBusy(true);
                      setReviewError('');
                      setReviewSuccess('');
                      try {
                        const res = await fetch(
                          resolveApiUrl(
                            `/api/cafes/${encodeURIComponent(lookupKey)}/reviews`
                          ),
                          {
                            method: 'POST',
                            credentials: 'include',
                            headers: {
                              'Content-Type': 'application/json',
                              ...(await getUserAuthHeaders()),
                            },
                            body: JSON.stringify({
                              cafeName: location.name,
                              rating: reviewRating,
                              visitPurpose: reviewPurpose,
                              wifiConfirmed: reviewWifi,
                              socketsConfirmed: reviewSockets,
                              noiseObserved: reviewNoise ? Number(reviewNoise) : null,
                              reviewText,
                            }),
                          }
                        );
                        const data = (await res.json().catch(() => ({}))) as {
                          error?: string;
                          message?: string;
                        };
                        if (!res.ok) {
                          setReviewError(data.error || 'Could not submit review.');
                          return;
                        }
                        setReviewSuccess(
                          data.message ||
                            'Review queued for moderation (+15 contributor points).'
                        );
                        setReviewText('');
                        await refreshCommunityFeed();
                      } catch {
                        setReviewError('Network error submitting your review.');
                      } finally {
                        setReviewBusy(false);
                      }
                    }}
                    className="rounded-xl border border-[#e6ddd0] bg-[#faf7f2] p-4 sm:p-5 space-y-3 text-xs"
                  >
                    <p className="text-sm font-semibold text-[#1c1613]">
                      Share Your Visit Review
                    </p>
                    {reviewError && (
                      <p role="alert" className="p-2.5 rounded-lg bg-[#fef2f2] border border-[#fecaca] text-[#991b1b] font-medium">
                        {reviewError}
                      </p>
                    )}
                    {reviewSuccess && (
                      <p className="p-2.5 rounded-lg bg-[#ecfdf5] border border-[#a7f3d0] text-[#1b4d3e] font-medium">
                        {reviewSuccess}
                      </p>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <div>
                        <label htmlFor="rev-rating" className="block font-semibold text-[#5c4e45] mb-1">
                          Rating
                        </label>
                        <select
                          id="rev-rating"
                          value={reviewRating}
                          onChange={(e) => setReviewRating(Number(e.target.value))}
                          className="w-full h-10 px-2.5 rounded-lg bg-white border border-[#d6cbba] text-xs text-[#1c1613]"
                        >
                          <option value={5}>5 ★ · Excellent</option>
                          <option value={4}>4 ★ · Very Good</option>
                          <option value={3}>3 ★ · Decent</option>
                          <option value={2}>2 ★ · Fair</option>
                          <option value={1}>1 ★ · Poor</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="rev-purpose" className="block font-semibold text-[#5c4e45] mb-1">
                          Visit Purpose
                        </label>
                        <select
                          id="rev-purpose"
                          value={reviewPurpose}
                          onChange={(e) => setReviewPurpose(e.target.value)}
                          className="w-full h-10 px-2.5 rounded-lg bg-white border border-[#d6cbba] text-xs text-[#1c1613]"
                        >
                          <option value="coffee_food">Coffee / Tea &amp; Food</option>
                          <option value="work">Remote Work</option>
                          <option value="study">Quiet Study</option>
                          <option value="family">Family Outing</option>
                          <option value="meetup">Group Meetup</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="rev-wifi" className="block font-semibold text-[#5c4e45] mb-1">
                          Wi-Fi Observed
                        </label>
                        <select
                          id="rev-wifi"
                          value={reviewWifi}
                          onChange={(e) => setReviewWifi(e.target.value as AmenityState)}
                          className="w-full h-10 px-2.5 rounded-lg bg-white border border-[#d6cbba] text-xs text-[#1c1613]"
                        >
                          <option value="unknown">Didn&apos;t check</option>
                          <option value="yes">Confirmed working</option>
                          <option value="no">No Wi-Fi</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="rev-sockets" className="block font-semibold text-[#5c4e45] mb-1">
                          Power Plugs
                        </label>
                        <select
                          id="rev-sockets"
                          value={reviewSockets}
                          onChange={(e) => setReviewSockets(e.target.value as AmenityState)}
                          className="w-full h-10 px-2.5 rounded-lg bg-white border border-[#d6cbba] text-xs text-[#1c1613]"
                        >
                          <option value="unknown">Didn&apos;t check</option>
                          <option value="yes">Sockets available</option>
                          <option value="no">Few / None</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="rev-noise" className="block font-semibold text-[#5c4e45] mb-1">
                        Noise Environment (Optional)
                      </label>
                      <select
                        id="rev-noise"
                        value={reviewNoise}
                        onChange={(e) => setReviewNoise(e.target.value)}
                        className="w-full sm:w-64 h-10 px-2.5 rounded-lg bg-white border border-[#d6cbba] text-xs text-[#1c1613]"
                      >
                        <option value="">Not rated</option>
                        <option value="1">1 · Silent / Library quiet</option>
                        <option value="2">2 · Quiet conversation</option>
                        <option value="3">3 · Balanced cafe buzz</option>
                        <option value="4">4 · Lively music / group chatter</option>
                        <option value="5">5 · Very loud</option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="rev-text" className="block font-semibold text-[#5c4e45] mb-1">
                        Honest Experience (min 15 chars) *
                      </label>
                      <textarea
                        id="rev-text"
                        required
                        minLength={15}
                        maxLength={1200}
                        rows={3}
                        value={reviewText}
                        onChange={(e) => setReviewText(e.target.value)}
                        placeholder="How was the coffee, seating comfort, Wi-Fi reliability, or value for money?"
                        className="w-full p-3 rounded-lg bg-white border border-[#d6cbba] text-xs text-[#1c1613]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-[#5c4e45]">
                        Genuine visits only · Duplicate &amp; spam checks active
                      </span>
                      <button
                        type="submit"
                        disabled={reviewBusy}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-[#b45309] hover:bg-[#92400e] disabled:opacity-60 text-white text-xs font-semibold transition-colors"
                      >
                        {reviewBusy ? 'Submitting...' : 'Submit Verified Review (+15 pts)'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Community Approved Photos & Contributions */}
              {communityFeed &&
                (communityFeed.contributions.length > 0 ||
                  communityFeed.myPendingContributions.length > 0) && (
                  <div className="pt-5 border-t border-[#e6ddd0] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#b45309]">
                        Community Photos &amp; Verified Updates
                      </p>
                      <button
                        type="button"
                        onClick={() => setContribModalOpen(true)}
                        className="text-xs font-semibold text-[#b45309] hover:underline"
                      >
                        + Contribute Update
                      </button>
                    </div>

                    {communityFeed.myPendingContributions.length > 0 && (
                      <div className="space-y-1.5">
                        {communityFeed.myPendingContributions.map((c) => (
                          <div
                            key={c.id}
                            className="p-2.5 rounded-lg bg-[#fffbeb] border border-[#fde68a] text-xs text-[#92400e]"
                          >
                            Your {c.contribution_type.replace('_', ' ')} submission is{' '}
                            {c.moderation_status === 'rejected'
                              ? 'declined'
                              : 'pending admin approval'}
                            .
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {communityFeed.contributions.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-xl border border-[#e6ddd0] bg-[#faf7f2] p-3 text-xs space-y-1.5"
                        >
                          {c.contribution_type === 'photo' && c.photo_url && (
                            <img
                              src={c.photo_url}
                              alt={String(c.payload.caption || `${location.name} cafe in ${location.area}, Bengaluru`)}
                              width={600}
                              height={360}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-36 object-cover rounded-lg mb-1.5"
                            />
                          )}
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#1c1613] capitalize">
                              {c.contribution_type.replace('_', ' ')}
                            </span>
                            <span className="text-[11px] text-[#5c4e45]">
                              by {c.contributor_name}
                            </span>
                          </div>
                          {c.contribution_type === 'menu_price' && (
                            <p className="text-[#1c1613]">
                              {String(c.payload.itemName || 'Menu item')} (
                              {String(c.payload.category || 'Item')}):{' '}
                              {c.payload.priceMasked ? (
                                <button
                                  type="button"
                                  onClick={() => openCheckout(renewPlanId)}
                                  className="font-semibold text-[#b45309] underline"
                                >
                                  Unlock ₹79+ Plan
                                </button>
                              ) : (
                                <strong className="font-mono-data">
                                  ₹{Number(c.payload.priceInr || 0)}
                                </strong>
                              )}
                            </p>
                          )}
                          {c.contribution_type === 'facility_update' && (
                            <p className="text-[#1c1613]">
                              <span className="font-mono-data">{String(c.payload.field || '')}</span>{' '}
                              &rarr; <strong>{String(c.payload.proposedValue || '')}</strong>
                            </p>
                          )}
                          {c.contribution_type === 'photo' && Boolean(c.payload.caption) && (
                            <p className="text-[#5c4e45]">{String(c.payload.caption)}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>
          </section>

          {/* Cafe Desk Membership & Subscription Plans */}
          {plans.length > 0 && (
            <section className="bg-white rounded-2xl border border-[#e6ddd0] p-5 sm:p-8 space-y-4">
              <button
                type="button"
                onClick={() => toggleSection('plans')}
                aria-expanded={openSections.plans}
                className="md:hidden w-full min-h-[44px] flex items-center justify-between gap-2 text-left"
              >
                <span className="inline-flex items-center gap-2 font-serif-display text-xl font-bold text-[#1c1613]">
                  <Award className="w-5 h-5 text-[#b45309] shrink-0" aria-hidden="true" />
                  <span>Membership Plans</span>
                </span>
                <ChevronDown
                  className={`w-5 h-5 text-[#5c4e45] shrink-0 transition-transform ${
                    openSections.plans ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              <div className="hidden md:flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#b45309]">
                    <Award className="w-4 h-4" aria-hidden="true" />
                    <span>Membership &amp; Subscription Plans</span>
                  </div>
                  <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
                    Unlock extra workspace perks &amp; cafe offers
                  </h2>
                </div>
                <Link
                  to="/pricing"
                  className="text-xs font-semibold text-[#b45309] hover:underline underline-offset-4"
                >
                  Compare all plans &rarr;
                </Link>
              </div>

              <div className={`${openSections.plans ? 'grid' : 'hidden'} md:grid grid-cols-1 sm:grid-cols-3 gap-3`}>
                {plans.slice(0, 3).map((plan) => {
                  const isCurrent = isSubscribed && tier === plan.id;
                  const isExpiredPlan = isExpired && subscription?.expired_from_plan === plan.id;
                  return (
                    <div
                      key={plan.id}
                      className={`p-4 rounded-xl border flex flex-col justify-between space-y-3 ${
                        isCurrent
                          ? 'bg-[#ecfdf5] border-[#a7f3d0]'
                          : 'bg-[#faf7f2] border-[#e6ddd0]'
                      }`}
                    >
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-[#1c1613]">{plan.name}</p>
                        <p className="font-mono-data text-lg font-bold text-[#b45309]">
                          {plan.price_inr === 0 ? 'Free' : `₹${plan.price_inr}`}
                          <span className="text-[11px] font-medium text-[#5c4e45]">
                            {plan.price_inr > 0
                              ? plan.interval_days >= 360
                                ? '/yr'
                                : '/mo'
                              : ''}
                          </span>
                        </p>
                        <p className="text-[11px] text-[#5c4e45] line-clamp-2">{plan.tagline}</p>
                      </div>
                      {isCurrent ? (
                        <span className="text-[11px] font-semibold text-[#1b4d3e]">
                          Current Plan
                        </span>
                      ) : plan.price_inr > 0 ? (
                        <button
                          type="button"
                          onClick={() => openCheckout(plan.id)}
                          className="w-full min-h-[40px] py-2 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-xs font-semibold transition-colors"
                        >
                          {isExpiredPlan ? 'Renew Plan' : 'Select Plan'}
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-[#5c4e45]">
                          {isSubscribed ? 'Included' : 'Current Tier'}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Subscriber Benefits, Student Perks & Offers */}
          {!unlocked.subscriber_benefits ? (
            <PremiumLockCard
              title="Subscriber Benefits, Perks & Offers"
              description="Unlock member-only workspace perks, partner discounts, student deals, and cafe offers with an active Cafe Desk subscription."
              previewHints={['Member-only partner offers', 'Student & creator discounts']}
              lockReason={lockReason}
              allowedPlanIds={allowedPlanIds}
            />
          ) : (
            ((location.subscriber_benefits && location.subscriber_benefits.length > 0) ||
              location.student_discount ||
              location.offers.length > 0) && (
              <div className="p-6 rounded-2xl bg-[#ecfdf5] border border-[#a7f3d0] space-y-3">
                <div className="flex items-center gap-2 text-[#1b4d3e] font-semibold text-sm">
                  <GraduationCap className="w-4 h-4" aria-hidden="true" />
                  <span>Subscriber Benefits, Student Perks &amp; Offers</span>
                </div>
                {location.subscriber_benefits && location.subscriber_benefits.length > 0 && (
                  <ul className="space-y-1.5 pt-1 text-sm text-[#1c1613]">
                    {location.subscriber_benefits.map((perk, idx) => (
                      <li key={idx} className="flex items-center gap-2 font-medium">
                        <Sparkles className="w-3.5 h-3.5 text-[#b45309] shrink-0" aria-hidden="true" />
                        <span>{perk}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {location.student_discount && (
                  <p className="text-sm text-[#1c1613] font-medium">{location.student_discount}</p>
                )}
                {location.offers.length > 0 && (
                  <ul className="space-y-1.5 pt-1 text-sm text-[#5c4e45]">
                    {location.offers.map((offer, i) => (
                      <li key={i} className="flex items-center gap-2">
                        <Tag className="w-3.5 h-3.5 text-[#b45309] shrink-0" aria-hidden="true" />
                        <span>{offer}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          )}

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => setCorrectionOpen(true)}
              className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded-xl bg-white border border-[#e6ddd0] hover:border-[#b45309] text-xs font-semibold text-[#1c1613] transition-colors"
            >
              <Flag className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
              <span>Suggest Correction / Report Wrong Info</span>
            </button>
          </div>
        </div>

        {/* Right Aside: Location Map Pin & Direct Platform Connections */}
        <aside className="lg:col-span-5 space-y-6 lg:sticky lg:top-20">
          {/* Interactive Map Pin Card */}
          <div className="bg-white rounded-2xl border border-[#e6ddd0] overflow-hidden">
            <div className="p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
                  Location &amp; Distance
                </h2>
                {distText ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ecfdf5] text-[#1b4d3e] font-mono-data text-xs font-semibold">
                    <Navigation className="w-3 h-3" aria-hidden="true" />
                    {distText}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => requestUserLocation()}
                    className="inline-flex items-center gap-1 min-h-[34px] text-xs font-semibold text-[#b45309] hover:underline"
                  >
                    <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Check distance</span>
                  </button>
                )}
              </div>
              <p className="text-xs text-[#5c4e45] leading-relaxed">{location.address}</p>
            </div>

            <InteractiveCafeMap
              curatedLocations={[location]}
              userLocation={userLocation}
              focusCenter={
                location.lat !== null && location.lng !== null
                  ? { lat: location.lat, lng: location.lng }
                  : null
              }
              onRequestNearMe={() => requestUserLocation()}
              heightClassName="h-[260px]"
            />
          </div>

          {/* Connect With Cafe Official Channels */}
          <div className="bg-white rounded-2xl border border-[#e6ddd0] p-6 space-y-4">
            <div className="space-y-1">
              <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
                Connect With {location.name}
              </h2>
              <p className="text-xs text-[#5c4e45]">
                Open official cafe platforms directly for menus, photos, or directions.
              </p>
            </div>

            <div className="space-y-2.5">
              {directionsUrl ? (
                <a
                  href={directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackAnalyticsEvent('directions_click', {
                      cafe_name: location.name,
                      area: location.area,
                    })
                  }
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold inline-flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <MapPin className="w-4 h-4" aria-hidden="true" />
                    Get Directions
                  </span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </a>
              ) : (
                <span
                  aria-disabled="true"
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#e6ddd0] text-[#5c4e45] text-sm font-semibold inline-flex items-center justify-between cursor-not-allowed"
                >
                  <span className="inline-flex items-center gap-2">
                    <MapPin className="w-4 h-4" aria-hidden="true" />
                    Location Unavailable
                  </span>
                </span>
              )}

              {viewOnMapsUrl && (
                <a
                  href={viewOnMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-sm font-semibold inline-flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Navigation className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                    View on Google Maps
                  </span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </a>
              )}

              {unlocked.amenities && safeExternalHttpUrl(location.website_url) && (
                <a
                  href={safeExternalHttpUrl(location.website_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-sm font-semibold inline-flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Globe className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                    Visit Official Website
                  </span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </a>
              )}

              {unlocked.food_menu && safeExternalHttpUrl(location.menu_url) && (
                <a
                  href={safeExternalHttpUrl(location.menu_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-sm font-semibold inline-flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Utensils className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                    View Menu
                  </span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </a>
              )}

              {unlocked.amenities && safeExternalHttpUrl(location.instagram_url) && (
                <a
                  href={safeExternalHttpUrl(location.instagram_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] hover:border-[#b45309] text-[#1c1613] text-sm font-semibold inline-flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Instagram className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                    Instagram Profile
                  </span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </a>
              )}

              {unlocked.amenities && location.phone && (
                <a
                  href={`tel:${location.phone.replace(/\s+/g, '')}`}
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] hover:border-[#1b4d3e] text-[#1c1613] text-sm font-semibold inline-flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Phone className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                    Call {location.phone}
                  </span>
                </a>
              )}

              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] hover:border-[#1b4d3e] text-[#1c1613] text-sm font-semibold inline-flex items-center justify-between transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <MessageCircle className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
                  Suggest correction on WhatsApp
                </span>
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </a>
            </div>

            {unlocked.amenities &&
              (!location.website_url || !location.menu_url || !location.instagram_url) && (
                <p className="pt-2 border-t border-[#e6ddd0] text-xs text-[#5c4e45]">
                  Missing an official link?{' '}
                  <Link
                    to={`/submit?cafe=${encodeURIComponent(location.name)}`}
                    className="font-semibold text-[#b45309] hover:underline"
                  >
                    Suggest an update &rarr;
                  </Link>
                </p>
              )}
          </div>

          {/* Workspace Reservation Card */}
          {settings.bookings_enabled && (
            <div
              id="reserve-workspace-card"
              className="bg-white rounded-2xl border border-[#e6ddd0] p-6 space-y-4"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#1b4d3e]">
                  <CalendarCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Workspace Reservation</span>
                </div>
                <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
                  Reserve a Workspace / Seat
                </h2>
                <p className="text-xs text-[#5c4e45]">
                  {settings.booking_policy_note ||
                    'Book a laptop desk, quiet study seat, or meeting table with instant reference confirmation.'}
                </p>
              </div>

              {!unlocked.booking ? (
                <PremiumLockCard
                  compact
                  title="Booking Available for Subscribers"
                  description="Activate an active subscription to reserve laptop desks, quiet study seats, or meeting booths."
                  lockReason={lockReason}
                  allowedPlanIds={allowedPlanIds}
                />
              ) : bookingSuccessRef ? (
                <div className="p-4 rounded-xl bg-[#ecfdf5] border border-[#a7f3d0] space-y-2 text-xs text-[#1c1613]">
                  <p className="font-semibold flex items-center gap-1.5 text-[#1b4d3e]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Booking Request Received!</span>
                  </p>
                  <p>
                    Reference:{' '}
                    <span className="font-mono-data font-bold">{bookingSuccessRef}</span> for{' '}
                    {location.name} on {bookDate} ({bookSlot}).
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setBookingSuccessRef('');
                      setBookingOpen(true);
                    }}
                    className="font-semibold text-[#1b4d3e] underline underline-offset-2"
                  >
                    Make another reservation
                  </button>
                </div>
              ) : !bookingOpen ? (
                <button
                  type="button"
                  onClick={() => setBookingOpen(true)}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#1c1613] hover:bg-[#b45309] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <CalendarCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Book a Desk or Seat</span>
                </button>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBookingBusy(true);
                    setBookingError('');
                    try {
                      const res = await fetch('/api/bookings', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', ...getUserSessionHeaders() },
                        credentials: 'include',
                        body: JSON.stringify({
                          cafe_id: location.id,
                          cafe_name: location.name,
                          customer_name: bookName,
                          customer_email: bookEmail,
                          customer_phone: bookPhone,
                          workspace_type: bookWorkspace,
                          booking_date: bookDate,
                          time_slot: bookSlot,
                          guests_count: bookGuests,
                          notes: bookNotes,
                        }),
                      });
                      const data = (await res.json().catch(() => ({}))) as {
                        ok?: boolean;
                        booking?: { booking_ref?: string };
                        error?: string;
                        code?: string;
                      };
                      if (!res.ok) {
                        setBookingError(data.error || 'Could not submit reservation.');
                        if (
                          res.status === 403 &&
                          (data.code === 'SUBSCRIPTION_REQUIRED' ||
                            data.code === 'SUBSCRIPTION_EXPIRED')
                        ) {
                          openCheckout(renewPlanId);
                        }
                        return;
                      }
                      setBookingSuccessRef(data.booking?.booking_ref || 'CONFIRMED');
                      setBookingOpen(false);
                      setBookNotes('');
                    } catch {
                      setBookingError('Network error submitting reservation.');
                    } finally {
                      setBookingBusy(false);
                    }
                  }}
                  className="space-y-3 text-xs pt-3 border-t border-[#e6ddd0]"
                >
                  {bookingError && (
                    <div className="p-2.5 rounded-xl bg-[#fef2f2] border border-[#fecaca] text-[#991b1b] font-medium">
                      {bookingError}
                    </div>
                  )}

                  <div>
                    <label className="block font-medium text-[#5c4e45] mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={bookName}
                      onChange={(e) => setBookName(e.target.value)}
                      placeholder="Your name"
                      className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs text-[#1c1613]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-medium text-[#5c4e45] mb-1">Email *</label>
                      <input
                        type="email"
                        required={!bookPhone.trim()}
                        value={bookEmail}
                        onChange={(e) => setBookEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs text-[#1c1613]"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-[#5c4e45] mb-1">Phone</label>
                      <input
                        type="tel"
                        value={bookPhone}
                        onChange={(e) => setBookPhone(e.target.value)}
                        placeholder="+91 98..."
                        className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs text-[#1c1613]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-medium text-[#5c4e45] mb-1">Date *</label>
                      <input
                        type="date"
                        required
                        min={new Date().toISOString().slice(0, 10)}
                        value={bookDate}
                        onChange={(e) => setBookDate(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs font-mono-data text-[#1c1613]"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-[#5c4e45] mb-1">Time Slot *</label>
                      <select
                        value={bookSlot}
                        onChange={(e) => setBookSlot(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs text-[#1c1613]"
                      >
                        <option value="09:00 AM - 12:00 PM">09:00 AM - 12:00 PM</option>
                        <option value="12:00 PM - 03:00 PM">12:00 PM - 03:00 PM</option>
                        <option value="03:00 PM - 06:00 PM">03:00 PM - 06:00 PM</option>
                        <option value="06:00 PM - 09:00 PM">06:00 PM - 09:00 PM</option>
                        <option value="Full Day (09:00 AM - 07:00 PM)">Full Day (9 AM - 7 PM)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-medium text-[#5c4e45] mb-1">Workspace</label>
                      <select
                        value={bookWorkspace}
                        onChange={(e) => setBookWorkspace(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs text-[#1c1613]"
                      >
                        <option value="Laptop Desk">Laptop Desk</option>
                        <option value="Quiet Study Zone">Quiet Study Zone</option>
                        <option value="Meeting Booth">Meeting Booth</option>
                        <option value="Casual & Budget Seating">Casual &amp; Budget Seating</option>
                        <option value="Window Bar Counter">Window Bar Counter</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-[#5c4e45] mb-1">
                        Seats (Max {settings.booking_max_guests || 8})
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={settings.booking_max_guests || 8}
                        value={bookGuests}
                        onChange={(e) => setBookGuests(Number(e.target.value))}
                        className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs font-mono-data text-[#1c1613]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-[#5c4e45] mb-1">
                      Preferences / Socket Note
                    </label>
                    <input
                      type="text"
                      value={bookNotes}
                      onChange={(e) => setBookNotes(e.target.value)}
                      placeholder="Near power socket, quiet corner..."
                      className="w-full h-11 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-xs text-[#1c1613]"
                    />
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setBookingOpen(false)}
                      className="min-h-[42px] px-4 rounded-xl border border-[#e6ddd0] bg-[#faf7f2] text-[#1c1613] font-semibold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={bookingBusy}
                      className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white font-semibold transition-colors"
                    >
                      {bookingBusy ? 'Submitting...' : 'Confirm Reservation'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Similar Bengaluru Cafes Strip */}
      {similarCafes.length > 0 && (
        <section
          aria-labelledby="similar-cafes-heading"
          className="pt-6 border-t border-[#e6ddd0] space-y-4"
        >
          <div className="flex items-end justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#b45309]">
                Keep Exploring
              </p>
              <h2
                id="similar-cafes-heading"
                className="font-serif-display text-2xl sm:text-3xl font-bold text-[#1c1613]"
              >
                Similar Workspaces Nearby
              </h2>
            </div>
            <Link
              to="/discover"
              className="text-xs font-semibold text-[#b45309] hover:underline whitespace-nowrap shrink-0"
            >
              Browse All &rarr;
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {similarCafes.map((cafe) => (
              <div key={cafe.id} className="flex flex-col">
                <LocationCard location={cafe} />
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[#e6ddd0] flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <span className="font-semibold text-[#5c4e45]">Explore more Bengaluru guides:</span>
            {areaSeoPath && (
              <Link
                to={areaSeoPath}
                className="font-medium text-[#b45309] hover:underline"
              >
                More cafes in {location.area}
              </Link>
            )}
            <Link
              to="/affordable-cafes-in-bengaluru"
              className="font-medium text-[#1c1613] hover:text-[#b45309] hover:underline"
            >
              Affordable Cafes in Bengaluru
            </Link>
            <Link
              to={
                /tea|chai/i.test(location.category || '')
                  ? '/tea-shops-in-bengaluru'
                  : /bakery|snack/i.test(location.category || '')
                  ? '/bakeries-in-bengaluru'
                  : '/coffee-shops-in-bengaluru'
              }
              className="font-medium text-[#1c1613] hover:text-[#b45309] hover:underline"
            >
              {/tea|chai/i.test(location.category || '')
                ? 'Tea Shops in Bengaluru'
                : /bakery|snack/i.test(location.category || '')
                ? 'Bakeries in Bengaluru'
                : 'Coffee Shops in Bengaluru'}
            </Link>
            <Link
              to="/laptop-friendly-cafes-in-bengaluru"
              className="font-medium text-[#1c1613] hover:text-[#b45309] hover:underline"
            >
              Laptop-Friendly Cafes
            </Link>
            <Link
              to="/guides"
              className="font-medium text-[#1c1613] hover:text-[#b45309] hover:underline"
            >
              Editorial Guides
            </Link>
          </div>
        </section>
      )}

      {/* Sticky Mobile Bottom Action Bar */}
      <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#e6ddd0] px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] flex items-center gap-2 shadow-[0_-4px_16px_rgba(28,22,19,0.08)]">
        {directionsUrl ? (
          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-3 rounded-xl border border-[#e6ddd0] bg-[#faf7f2] text-[#1c1613] text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            <MapPin className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
            <span>Directions</span>
          </a>
        ) : (
          <span className="min-h-[44px] px-3 rounded-xl border border-[#e6ddd0] bg-[#f3ede3] text-[#5c4e45] text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0">
            <MapPin className="w-4 h-4" aria-hidden="true" />
            <span>No Map</span>
          </span>
        )}

        <button
          type="button"
          onClick={() => void handleSaveToggle(false)}
          aria-label={saved ? 'Remove saved cafe' : 'Save cafe'}
          className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
            saved
              ? 'bg-[#fef3c7] border-[#f59e0b]/50 text-[#92400e]'
              : 'bg-[#faf7f2] border-[#e6ddd0] text-[#1c1613]'
          }`}
        >
          <Bookmark className={`w-4 h-4 ${saved ? 'fill-[#92400e]' : ''}`} aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => void handleShareCafe()}
          aria-label="Share cafe"
          className="w-11 h-11 rounded-xl border border-[#e6ddd0] bg-[#faf7f2] text-[#1c1613] flex items-center justify-center shrink-0"
        >
          {copiedShare ? (
            <Check className="w-4 h-4 text-[#1b4d3e]" aria-hidden="true" />
          ) : (
            <Share2 className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
          )}
        </button>

        {settings.bookings_enabled && unlocked.booking ? (
          <button
            type="button"
            onClick={() => {
              setBookingOpen(true);
              document
                .getElementById('reserve-workspace-card')
                ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#b45309] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <CalendarCheck className="w-4 h-4" aria-hidden="true" />
            <span>Book Desk</span>
          </button>
        ) : !unlocked.wifi_details || !unlocked.menu_pricing ? (
          <button
            type="button"
            onClick={() =>
              openUpgradeModal({
                featureName: 'Item Prices & Full Cafe Specs',
                requiredPlan: 'plus',
                description:
                  'Unlock verified menu item prices, Wi-Fi speeds, power outlet counts, and workspace details starting at ₹79/month.',
              })
            }
            className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#b45309] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Unlock Prices · ₹79</span>
          </button>
        ) : unlocked.amenities && safeExternalHttpUrl(location.website_url) ? (
          <a
            href={safeExternalHttpUrl(location.website_url)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#1c1613] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Globe className="w-4 h-4" aria-hidden="true" />
            <span>Visit Website</span>
          </a>
        ) : (
          <Link
            to="/pricing"
            className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#1c1613] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Award className="w-4 h-4 text-[#f59e0b]" aria-hidden="true" />
            <span>View Plans</span>
          </Link>
        )}
      </div>

      {/* Full-Screen Photo Lightbox Modal */}
      {lightboxOpen && approvedPhotos.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${location.name} photo gallery`}
          className="fixed inset-0 z-50 bg-[#1c1613]/92 backdrop-blur-sm flex flex-col justify-between p-4 sm:p-6 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="flex items-center justify-between gap-4 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="font-serif-display text-lg font-bold truncate">{location.name}</p>
              <p className="text-xs text-white/75">
                {location.area}, {location.city} · Photo {safePhotoIdx + 1} of{' '}
                {approvedPhotos.length}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              className="w-11 h-11 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors shrink-0"
              aria-label="Close photo gallery"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          <div
            className="relative flex-1 flex items-center justify-center my-4 min-h-0 touch-pan-y"
            onClick={(e) => e.stopPropagation()}
            onTouchStart={handleGalleryTouchStart}
            onTouchEnd={handleGalleryTouchEnd}
          >
            {approvedPhotos.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setActivePhotoIdx(
                    (safePhotoIdx - 1 + approvedPhotos.length) % approvedPhotos.length
                  )
                }
                className="absolute left-2 sm:left-4 z-10 w-11 h-11 rounded-xl bg-black/55 hover:bg-black/80 text-white flex items-center justify-center transition-colors"
                aria-label="Previous photo"
              >
                <ChevronLeft className="w-6 h-6" aria-hidden="true" />
              </button>
            )}

            <img
              src={approvedPhotos[safePhotoIdx]}
              alt={`${location.name} cafe in ${location.area}, Bengaluru – photo ${safePhotoIdx + 1}`}
              width={1200}
              height={800}
              decoding="async"
              referrerPolicy="no-referrer"
              className="max-h-[72vh] max-w-full w-auto object-contain rounded-xl shadow-2xl select-none"
            />

            {approvedPhotos.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setActivePhotoIdx((safePhotoIdx + 1) % approvedPhotos.length)
                }
                className="absolute right-2 sm:right-4 z-10 w-11 h-11 rounded-xl bg-black/55 hover:bg-black/80 text-white flex items-center justify-center transition-colors"
                aria-label="Next photo"
              >
                <ChevronRight className="w-6 h-6" aria-hidden="true" />
              </button>
            )}
          </div>

          {approvedPhotos.length > 1 && (
            <div
              className="flex items-center justify-center gap-2 overflow-x-auto py-1 no-scrollbar"
              onClick={(e) => e.stopPropagation()}
            >
              {approvedPhotos.map((photoUrl, idx) => (
                <button
                  key={photoUrl}
                  type="button"
                  onClick={() => setActivePhotoIdx(idx)}
                  aria-label={`Select photo ${idx + 1}`}
                  className={`w-16 h-12 rounded-md overflow-hidden border shrink-0 transition-all ${
                    idx === safePhotoIdx
                      ? 'ring-2 ring-[#f59e0b] border-[#f59e0b] opacity-100'
                      : 'border-white/25 opacity-60 hover:opacity-100'
                  }`}
                >
                  <img
                    src={photoUrl}
                    alt={`${location.name}, ${location.area} photo thumbnail ${idx + 1}`}
                    width={64}
                    height={48}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Suggest Correction Modal */}
      {correctionOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Suggest correction for ${location.name}`}
          className="fixed inset-0 z-50 bg-[#1c1613]/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCorrectionOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-[#e6ddd0] p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-6 space-y-4 shadow-2xl animate-sheet-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#e6ddd0] pb-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#b45309]">
                  Community Moderation
                </p>
                <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
                  Report Wrong Info · {location.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCorrectionOpen(false)}
                aria-label="Close correction form"
                className="w-10 h-10 rounded-xl border border-[#e6ddd0] bg-[#faf7f2] text-[#1c1613] flex items-center justify-center"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {correctionSuccess ? (
              <div className="p-4 rounded-xl bg-[#ecfdf5] border border-[#a7f3d0] text-sm text-[#1b4d3e] space-y-2">
                <p className="font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>{correctionSuccess}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setCorrectionOpen(false)}
                  className="text-xs font-semibold underline"
                >
                  Close window
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmitCorrection} className="space-y-3 text-xs">
                {correctionError && (
                  <p role="alert" className="p-2.5 rounded-xl bg-[#fef2f2] border border-[#fecaca] text-[#991b1b] font-medium">
                    {correctionError}
                  </p>
                )}
                <div>
                  <label htmlFor="corr-type" className="block font-semibold text-[#5c4e45] mb-1">
                    What needs updating?
                  </label>
                  <select
                    id="corr-type"
                    value={correctionIssueType}
                    onChange={(e) => setCorrectionIssueType(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-sm text-[#1c1613]"
                  >
                    {CORRECTION_ISSUE_TYPES.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="corr-val" className="block font-semibold text-[#5c4e45] mb-1">
                    Updated Details / Corrected Value *
                  </label>
                  <input
                    id="corr-val"
                    type="text"
                    required
                    value={correctionProposedValue}
                    onChange={(e) => setCorrectionProposedValue(e.target.value)}
                    placeholder="e.g. Correct address, new hours 8 AM – 10 PM, phone..."
                    className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-sm text-[#1c1613]"
                  />
                </div>

                <div>
                  <label htmlFor="corr-notes" className="block font-semibold text-[#5c4e45] mb-1">
                    Extra Notes (Optional)
                  </label>
                  <textarea
                    id="corr-notes"
                    rows={2}
                    value={correctionNotes}
                    onChange={(e) => setCorrectionNotes(e.target.value)}
                    placeholder="Any context that helps our team verify..."
                    className="w-full p-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-sm text-[#1c1613]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="corr-name" className="block font-semibold text-[#5c4e45] mb-1">
                      Your Name (Optional)
                    </label>
                    <input
                      id="corr-name"
                      type="text"
                      value={correctionName}
                      onChange={(e) => setCorrectionName(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                    />
                  </div>
                  <div>
                    <label htmlFor="corr-email" className="block font-semibold text-[#5c4e45] mb-1">
                      Email (Optional)
                    </label>
                    <input
                      id="corr-email"
                      type="email"
                      value={correctionEmail}
                      onChange={(e) => setCorrectionEmail(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-2">
                  <Link
                    to={`/submit?cafe=${encodeURIComponent(location.name)}`}
                    className="text-xs font-semibold text-[#b45309] hover:underline"
                  >
                    Suggest a new cafe instead &rarr;
                  </Link>
                  <button
                    type="submit"
                    disabled={correctionBusy}
                    className="min-h-[44px] px-5 py-2 rounded-xl bg-[#b45309] hover:bg-[#92400e] disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    {correctionBusy ? 'Submitting...' : 'Submit Correction'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Community Photo / Menu Price / Facility Contribution Modal */}
      {contribModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Contribute verified info for ${location.name}`}
          className="fixed inset-0 z-50 bg-[#1c1613]/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setContribModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-[#e6ddd0] p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-6 space-y-4 shadow-2xl animate-sheet-up max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#e6ddd0] pb-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#1b4d3e]">
                  Community Contributions · +5 pts now, +20 pts approved
                </p>
                <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
                  Contribute to {location.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setContribModalOpen(false)}
                aria-label="Close contribution modal"
                className="w-10 h-10 rounded-xl border border-[#e6ddd0] bg-[#faf7f2] text-[#1c1613] flex items-center justify-center"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              {[
                { id: 'photo' as const, label: 'Cafe Photo', show: isFeatureEnabled('community_photos') },
                { id: 'menu_price' as const, label: 'Menu Price', show: true },
                { id: 'facility_update' as const, label: 'Facility Check', show: true },
              ]
                .filter((t) => t.show)
                .map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setContribTab(tab.id);
                      setContribError('');
                      setContribSuccess('');
                    }}
                    className={`min-h-[40px] px-2.5 py-2 rounded-xl font-semibold border transition-colors ${
                      contribTab === tab.id
                        ? 'bg-[#1c1613] border-[#1c1613] text-white'
                        : 'bg-[#faf7f2] border-[#e6ddd0] text-[#1c1613] hover:border-[#b45309]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
            </div>

            {contribError && (
              <p role="alert" className="p-2.5 rounded-xl bg-[#fef2f2] border border-[#fecaca] text-[#991b1b] text-xs font-medium">
                {contribError}
              </p>
            )}
            {contribSuccess && (
              <div className="p-3.5 rounded-xl bg-[#ecfdf5] border border-[#a7f3d0] text-[#1b4d3e] text-xs space-y-2">
                <p className="font-semibold">{contribSuccess}</p>
                <button
                  type="button"
                  onClick={() => setContribModalOpen(false)}
                  className="font-semibold underline"
                >
                  Close
                </button>
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setContribBusy(true);
                setContribError('');
                setContribSuccess('');
                try {
                  const bodyPayload =
                    contribTab === 'photo'
                      ? {
                          contributionType: 'photo',
                          cafeName: location.name,
                          photoDataUrl: contribPhotoDataUrl,
                          caption: contribPhotoCaption,
                          category: contribPhotoCategory,
                        }
                      : contribTab === 'menu_price'
                      ? {
                          contributionType: 'menu_price',
                          cafeName: location.name,
                          itemName: contribMenuItem,
                          category: contribMenuCategory,
                          priceInr: Number(contribMenuPrice),
                          sourceNote: contribMenuSource,
                        }
                      : {
                          contributionType: 'facility_update',
                          cafeName: location.name,
                          field: contribFacField,
                          proposedValue: contribFacValue,
                          note: contribFacNote,
                        };

                  const res = await fetch(
                    resolveApiUrl(`/api/cafes/${encodeURIComponent(lookupKey)}/contributions`),
                    {
                      method: 'POST',
                      credentials: 'include',
                      headers: {
                        'Content-Type': 'application/json',
                        ...(await getUserAuthHeaders()),
                      },
                      body: JSON.stringify(bodyPayload),
                    }
                  );
                  const data = (await res.json().catch(() => ({}))) as {
                    error?: string;
                    message?: string;
                  };
                  if (!res.ok) {
                    setContribError(data.error || 'Could not submit contribution.');
                    return;
                  }
                  setContribSuccess(
                    data.message || 'Submitted for moderation (+5 points added).'
                  );
                  setContribPhotoDataUrl('');
                  setContribPhotoCaption('');
                  setContribMenuItem('');
                  setContribMenuPrice('');
                  setContribFacValue('');
                  setContribFacNote('');
                  await refreshCommunityFeed();
                } catch {
                  setContribError('Network error submitting update.');
                } finally {
                  setContribBusy(false);
                }
              }}
              className="space-y-3 text-xs"
            >
              {contribTab === 'photo' && (
                <>
                  <div>
                    <label className="block font-semibold text-[#5c4e45] mb-1">
                      Select Real Cafe Photo (PNG / JPEG / WebP, max 4 MB) *
                    </label>
                    <label className="min-h-[44px] px-4 py-2.5 rounded-xl border border-dashed border-[#b45309] bg-[#faf7f2] hover:bg-[#fef3c7]/50 text-[#1c1613] font-semibold flex items-center justify-center gap-2 cursor-pointer">
                      <Upload className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                      <span>
                        {contribPhotoDataUrl ? 'Change Selected Photo' : 'Choose Image File'}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = () => {
                            const img = new Image();
                            img.onload = () => {
                              const maxDim = 1400;
                              const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                              const canvas = document.createElement('canvas');
                              canvas.width = Math.max(1, Math.round(img.width * scale));
                              canvas.height = Math.max(1, Math.round(img.height * scale));
                              const ctx = canvas.getContext('2d');
                              if (ctx) {
                                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                                setContribPhotoDataUrl(canvas.toDataURL('image/jpeg', 0.84));
                              }
                            };
                            img.src = String(reader.result || '');
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                    </label>
                    {contribPhotoDataUrl && (
                      <img
                        src={contribPhotoDataUrl}
                        alt="Selected cafe upload preview"
                        width={400}
                        height={160}
                        decoding="async"
                        className="mt-2 w-full h-40 object-cover rounded-xl border border-[#e6ddd0]"
                      />
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="contrib-photo-cat" className="block font-semibold text-[#5c4e45] mb-1">
                        Area Shown
                      </label>
                      <select
                        id="contrib-photo-cat"
                        value={contribPhotoCategory}
                        onChange={(e) => setContribPhotoCategory(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                      >
                        <option value="interior">Interior &amp; Seating</option>
                        <option value="exterior">Exterior / Entrance</option>
                        <option value="menu">Menu Board</option>
                        <option value="seating">Work Desks &amp; Sockets</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="contrib-photo-cap" className="block font-semibold text-[#5c4e45] mb-1">
                        Short Caption (Optional)
                      </label>
                      <input
                        id="contrib-photo-cap"
                        type="text"
                        maxLength={140}
                        value={contribPhotoCaption}
                        onChange={(e) => setContribPhotoCaption(e.target.value)}
                        placeholder="e.g. Window bar seating with plugs"
                        className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                      />
                    </div>
                  </div>
                </>
              )}

              {contribTab === 'menu_price' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="contrib-menu-item" className="block font-semibold text-[#5c4e45] mb-1">
                        Item Name *
                      </label>
                      <input
                        id="contrib-menu-item"
                        type="text"
                        required
                        maxLength={80}
                        value={contribMenuItem}
                        onChange={(e) => setContribMenuItem(e.target.value)}
                        placeholder="e.g. Filter Coffee / Masala Chai"
                        className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                      />
                    </div>
                    <div>
                      <label htmlFor="contrib-menu-cat" className="block font-semibold text-[#5c4e45] mb-1">
                        Category
                      </label>
                      <select
                        id="contrib-menu-cat"
                        value={contribMenuCategory}
                        onChange={(e) => setContribMenuCategory(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                      >
                        <option value="Tea">Tea &amp; Chai</option>
                        <option value="Coffee">Coffee</option>
                        <option value="Breakfast">Breakfast</option>
                        <option value="Snacks">Snacks</option>
                        <option value="Desserts">Desserts</option>
                        <option value="Meals">Meals</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="contrib-menu-price" className="block font-semibold text-[#5c4e45] mb-1">
                        Price Paid (INR ₹) *
                      </label>
                      <input
                        id="contrib-menu-price"
                        type="number"
                        required
                        min={5}
                        max={15000}
                        value={contribMenuPrice}
                        onChange={(e) => setContribMenuPrice(e.target.value)}
                        placeholder="e.g. 120"
                        className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] font-mono-data text-xs text-[#1c1613]"
                      />
                    </div>
                    <div>
                      <label htmlFor="contrib-menu-src" className="block font-semibold text-[#5c4e45] mb-1">
                        Source (Bill / Menu Board)
                      </label>
                      <input
                        id="contrib-menu-src"
                        type="text"
                        maxLength={120}
                        value={contribMenuSource}
                        onChange={(e) => setContribMenuSource(e.target.value)}
                        placeholder="e.g. Menu board photo, Nov 2026"
                        className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                      />
                    </div>
                  </div>
                </>
              )}

              {contribTab === 'facility_update' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="contrib-fac-field" className="block font-semibold text-[#5c4e45] mb-1">
                        Facility Detail *
                      </label>
                      <select
                        id="contrib-fac-field"
                        value={contribFacField}
                        onChange={(e) => setContribFacField(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                      >
                        <option value="wifi_mbps">Measured Wi-Fi Speed (Mbps)</option>
                        <option value="wifi_available">Wi-Fi Available (yes / no)</option>
                        <option value="charging_sockets">Power Sockets Available (yes / no)</option>
                        <option value="sockets_count">Number of Charging Points</option>
                        <option value="noise_level">Noise Level (1 quiet – 5 loud)</option>
                        <option value="family_friendly">Family-Friendly (yes / no)</option>
                        <option value="timings">Updated Opening Hours</option>
                        <option value="seating_info">Seating Setup Details</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="contrib-fac-val" className="block font-semibold text-[#5c4e45] mb-1">
                        Verified Observation *
                      </label>
                      <input
                        id="contrib-fac-val"
                        type="text"
                        required
                        maxLength={140}
                        value={contribFacValue}
                        onChange={(e) => setContribFacValue(e.target.value)}
                        placeholder="e.g. 65 Mbps, or yes"
                        className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="contrib-fac-note" className="block font-semibold text-[#5c4e45] mb-1">
                      Verification Context (Optional)
                    </label>
                    <input
                      id="contrib-fac-note"
                      type="text"
                      maxLength={220}
                      value={contribFacNote}
                      onChange={(e) => setContribFacNote(e.target.value)}
                      placeholder="e.g. Tested on ground floor corner desk"
                      className="w-full h-11 px-3 rounded-xl border border-[#d6cbba] bg-[#faf7f2] text-xs text-[#1c1613]"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={contribBusy || (contribTab === 'photo' && !contribPhotoDataUrl)}
                className="w-full min-h-[44px] py-2.5 rounded-xl bg-[#b45309] hover:bg-[#92400e] disabled:opacity-60 text-white text-xs font-semibold transition-colors"
              >
                {contribBusy ? 'Submitting...' : 'Submit for CafeDesk Moderation (+5 pts)'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
