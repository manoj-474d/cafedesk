import { LOCAL_GUIDES, resolveGuideBySlug } from '../src/config/guides.ts';
import { BENGALURU_REGIONS } from '../src/config/localities.ts';
import {
  filterCafesForSeoPage,
  getAreaSeoRoute,
  INTENT_COMBO_DEFS,
  LOCAL_SEO_PAGES,
  matchesIntentKey,
  parseDynamicSeoPath,
  resolveSeoPageWithAlias,
  type SeoLandingPageDef,
} from '../src/config/seoPages.ts';
import type {
  BengaluruRegionName,
  DiscoveryPlaceRefRecord,
  LocalityRecord,
  LocationItem,
  ResolvedDynamicSeoPagePayload,
  SeoAuditIssue,
  SeoAuditReport,
  SeoFaqItem,
  SeoPageOverrideRecord,
  SiteSettings,
} from '../src/types/cms.ts';
import { computeDistanceKm, deduplicateCafeItems } from '../src/utils/cafeHelpers.ts';
import {
  buildArticleSchema,
  buildBreadcrumbSchema,
  buildCafeSchema,
  buildCollectionPageSchema,
  buildFaqSchema,
  buildImageObjectSchema,
  buildItemListSchema,
  buildOrganizationSchema,
  buildWebPageSchema,
  buildWebSiteSchema,
  OFFICIAL_BRAND_IMAGE_ALT,
  OFFICIAL_BRAND_IMAGE_PATH,
  toAbsoluteSeoUrl,
} from '../src/utils/seoSchemas.ts';
import { sanitizeCafeForAccess, type ViewerAccessContext } from './accessControl.ts';
import { DEFAULT_FREE_PERMISSIONS,
  getDb,
  getLocalityByIdOrSlugFromDb,
  getSeoOverrideByPathFromDb,
  getSiteSettingsFromDb,
  listLocalitiesFromDb,
  listLocationsFromDb,
  listSeoKeywordsFromDb,
  listSeoOverridesFromDb,
  normalizeSeoPath,
} from './db.ts';
import {
  buildPlaceRefLocationItem,
  listDiscoveredPlaceRefsHydrated,
} from './localityDiscoveryEngine.ts';

function getTodayIsoIst(): string {
  const istMs = Date.now() + 330 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

export function escapeHtmlAttr(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeHtmlText(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const STRICT_PUBLIC_GUEST_VIEWER: ViewerAccessContext = {
  viewerState: 'guest',
  hasActiveSubscription: false,
  planId: 'free',
  planName: 'Free Explorer',
  subscription: null,
  permissions: { ...DEFAULT_FREE_PERMISSIONS },
};

function stripInlineRupeeFromText(text: string): string {
  return String(text || '')
    .replace(/\s*\([^)]*(?:₹|Rs\.?)[^)]*\)/gi, '')
    .replace(/\s*(?:from|under|at|approx\.?)?\s*₹\s*\d+(?:\s*[–-]\s*₹?\s*\d+)?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function sortMergedPlaces(items: LocationItem[]): LocationItem[] {
  return [...items].sort((a, b) => {
    const curatedA = a.isLiveGooglePlace ? 0 : 1;
    const curatedB = b.isLiveGooglePlace ? 0 : 1;
    if (curatedB !== curatedA) return curatedB - curatedA;
    const costA = a.avg_cost_per_person ?? Number.MAX_SAFE_INTEGER;
    const costB = b.avg_cost_per_person ?? Number.MAX_SAFE_INTEGER;
    if (costA !== costB) return costA - costB;
    if ((b.rating ?? 0) !== (a.rating ?? 0)) return (b.rating ?? 0) - (a.rating ?? 0);
    return a.name.localeCompare(b.name);
  });
}

function matchPlacesForLocality(
  locality: LocalityRecord,
  curatedLocations: LocationItem[],
  hydratedRefs: DiscoveryPlaceRefRecord[],
  viewer: ViewerAccessContext,
  settings: SiteSettings
): {
  places: LocationItem[];
  curatedCount: number;
  discoveredCount: number;
} {
  const terms = [locality.name, ...locality.alt_spellings, ...locality.local_names]
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3);

  const curatedMatched = curatedLocations
    .filter((c) => {
      if (!c.published) return false;
      const hay = `${c.area} ${c.address}`.toLowerCase();
      if (terms.some((t) => hay.includes(t))) return true;
      if (c.lat !== null && c.lng !== null) {
        return (
          computeDistanceKm(locality.lat, locality.lng, c.lat, c.lng) <=
          Math.max(2.5, locality.radius_meters / 1000)
        );
      }
      return false;
    })
    .map((c) => sanitizeCafeForAccess(c, viewer, settings));

  const discoveryItems: LocationItem[] = [];
  for (const ref of hydratedRefs) {
    if (ref.duplicate_review_status === 'merged') continue;
    const matchesLocality =
      ref.primary_locality_id === locality.id ||
      ref.secondary_locality_ids.includes(locality.id);
    if (!matchesLocality) continue;
    const built = buildPlaceRefLocationItem(ref, locality.name);
    if (built) {
      discoveryItems.push(sanitizeCafeForAccess(built, viewer, settings));
    }
  }

  const merged = sortMergedPlaces(deduplicateCafeItems(curatedMatched, discoveryItems));
  return {
    places: merged,
    curatedCount: curatedMatched.length,
    discoveredCount: discoveryItems.length,
  };
}

function buildCategoryBreakdown(places: LocationItem[]): Array<{ category: string; count: number }> {
  const counts = new Map<string, number>();
  for (const p of places) {
    const label = (p.category || 'Cafe').trim() || 'Cafe';
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
}

function findLocalityForStaticSeoPage(
  page: SeoLandingPageDef,
  localities: LocalityRecord[]
): LocalityRecord | null {
  if (page.group !== 'locality') return null;
  const slugCandidate = page.slug.replace(/^cafes-in-/, '').toLowerCase();
  const bySlug = localities.find((l) => l.slug.toLowerCase() === slugCandidate);
  if (bySlug) return bySlug;
  if (page.liveSearchArea) {
    const areaLower = page.liveSearchArea.toLowerCase();
    return (
      localities.find(
        (l) =>
          l.name.toLowerCase() === areaLower ||
          l.alt_spellings.some((a) => a.toLowerCase() === areaLower)
      ) || null
    );
  }
  return null;
}

function buildNearbyLocalitiesList(
  locality: LocalityRecord,
  allLocalities: LocalityRecord[],
  curatedLocations: LocationItem[],
  hydratedRefs: DiscoveryPlaceRefRecord[],
  viewer: ViewerAccessContext,
  settings: SiteSettings
) {
  const candidates = allLocalities
    .filter((l) => l.active && l.admin_approved && l.id !== locality.id)
    .map((l) => ({
      loc: l,
      sameRegion: l.region === locality.region ? 0 : 1,
      distKm: computeDistanceKm(locality.lat, locality.lng, l.lat, l.lng),
    }))
    .sort((a, b) => {
      if (a.sameRegion !== b.sameRegion) return a.sameRegion - b.sameRegion;
      return a.distKm - b.distKm;
    })
    .slice(0, 8);

  return candidates.map(({ loc }) => {
    const matched = matchPlacesForLocality(loc, curatedLocations, hydratedRefs, viewer, settings);
    return {
      name: loc.name,
      slug: loc.slug,
      region: loc.region as BengaluruRegionName,
      path: `/cafes-in-${loc.slug}`,
      placeCount: matched.places.length,
    };
  });
}

function applySeoOverride(
  payload: ResolvedDynamicSeoPagePayload,
  override: SeoPageOverrideRecord | null,
  settings: SiteSettings
): ResolvedDynamicSeoPagePayload {
  const updated = { ...payload };
  if (override) {
    if (override.seo_title) updated.title = override.seo_title;
    if (override.meta_description) updated.metaDescription = override.meta_description;
    if (override.canonical_url) updated.canonicalPath = override.canonical_url;
    if (override.h1_override) updated.h1 = override.h1_override;
    if (override.intro_copy) updated.intro = override.intro_copy;
    if (override.faqs && override.faqs.length > 0) updated.faqs = override.faqs;
    if (!override.published) {
      updated.isIndexable = false;
      updated.robotsDirective = 'noindex,nofollow';
    } else if (override.robots_directive === 'noindex,nofollow') {
      updated.isIndexable = false;
      updated.robotsDirective = 'noindex,nofollow';
    } else if (override.robots_directive === 'noindex,follow') {
      updated.isIndexable = false;
      updated.robotsDirective = 'noindex,follow';
    }
  }
  if (!settings.seo_allow_indexing) {
    updated.isIndexable = false;
    updated.robotsDirective = 'noindex,nofollow';
  }
  return updated;
}

export function resolveDynamicSeoPagePayload(
  rawPathname: string,
  viewer: ViewerAccessContext = STRICT_PUBLIC_GUEST_VIEWER,
  settingsInput?: SiteSettings
): ResolvedDynamicSeoPagePayload | null {
  const settings = settingsInput || getSiteSettingsFromDb();
  const cleanPath = normalizeSeoPath(rawPathname);
  const curatedAll = listLocationsFromDb(false);
  const activeLocalities = listLocalitiesFromDb({ activeOnly: true, approvedOnly: true });
  const hydratedRefs = listDiscoveredPlaceRefsHydrated({ limit: 3000 }).filter(
    (r) => r.duplicate_review_status !== 'merged'
  );
  const override = getSeoOverrideByPathFromDb(cleanPath);

  // 1. Static / canonical SEO page or Bangalore synonym alias in LOCAL_SEO_PAGES
  const staticEntry = resolveSeoPageWithAlias(cleanPath);
  const staticDef = staticEntry?.def;
  if (staticEntry && staticDef) {
    const matchedLocality = findLocalityForStaticSeoPage(staticDef, activeLocalities);
    let places: LocationItem[] = filterCafesForSeoPage(curatedAll, staticDef).map((c) =>
      sanitizeCafeForAccess(c, viewer, settings)
    );
    let curatedCount = places.length;
    let discoveredCount = 0;

    if (matchedLocality) {
      const mergedLoc = matchPlacesForLocality(
        matchedLocality,
        curatedAll,
        hydratedRefs,
        viewer,
        settings
      );
      if (staticDef.maxAvgCost || staticDef.categoryFilter) {
        const filteredMerged = filterCafesForSeoPage(mergedLoc.places, {
          ...staticDef,
          areaKeywords: undefined,
        });
        places = filteredMerged;
        curatedCount = filteredMerged.filter((p) => !p.isLiveGooglePlace).length;
        discoveredCount = filteredMerged.filter((p) => Boolean(p.isLiveGooglePlace)).length;
      } else {
        places = mergedLoc.places;
        curatedCount = mergedLoc.curatedCount;
        discoveredCount = mergedLoc.discoveredCount;
      }
    } else if (staticDef.group === 'category' || staticDef.group === 'budget') {
      // Also blend hydrated discovered places across Bengaluru when citywide category/budget filter matches
      const discoveredAll: LocationItem[] = [];
      const locNameMap = new Map(activeLocalities.map((l) => [l.id, l.name]));
      for (const ref of hydratedRefs) {
        const locName =
          (ref.primary_locality_id ? locNameMap.get(ref.primary_locality_id) : undefined) ||
          'Bengaluru';
        const item = buildPlaceRefLocationItem(ref, locName);
        if (item) discoveredAll.push(sanitizeCafeForAccess(item, viewer, settings));
      }
      const matchedDiscovered = filterCafesForSeoPage(discoveredAll, staticDef);
      if (matchedDiscovered.length > 0) {
        places = sortMergedPlaces(deduplicateCafeItems(places, matchedDiscovered));
        discoveredCount = Math.max(0, places.length - curatedCount);
      }
    }

    const nearbyLocalities = matchedLocality
      ? buildNearbyLocalitiesList(
          matchedLocality,
          activeLocalities,
          curatedAll,
          hydratedRefs,
          viewer,
          settings
        )
      : [];

    const relatedLinks: Array<{ label: string; path: string }> = staticDef.relatedSlugs
      .map((s) => LOCAL_SEO_PAGES.find((p) => p.slug === s))
      .filter((p): p is SeoLandingPageDef => Boolean(p))
      .map((p) => ({ label: p.kicker || p.h1, path: p.path }));

    if (matchedLocality) {
      for (const intent of INTENT_COMBO_DEFS.slice(0, 5)) {
        const comboMatches = places.filter((p) => matchesIntentKey(p, intent.prefix));
        if (comboMatches.length >= 2) {
          relatedLinks.push({
            label: `${intent.shortLabel} in ${matchedLocality.name}`,
            path: `/${intent.prefix}-in-${matchedLocality.slug}`,
          });
        }
      }
    }

    const isIndexable = places.length > 0;
    const payload: ResolvedDynamicSeoPagePayload = {
      found: true,
      path: cleanPath,
      pageType: staticDef.group === 'locality' ? 'locality' : 'intent',
      slug: staticDef.slug,
      kicker: staticEntry.kicker,
      title: staticEntry.title,
      metaDescription: staticEntry.metaDescription,
      canonicalPath: staticEntry.canonicalPath,
      h1: staticEntry.h1,
      intro: staticDef.intro,
      highlights: staticDef.highlights,
      faqs: staticDef.faqs,
      isIndexable,
      robotsDirective: isIndexable ? 'index,follow' : 'noindex,follow',
      coverageNotice:
        places.length > 0
          ? `Showing ${curatedCount} curated CafeDesk listing${curatedCount === 1 ? '' : 's'} and ${discoveredCount} discovered local spot${discoveredCount === 1 ? '' : 's'}. Amenities not yet field-verified remain clearly marked.`
          : 'No verified places match this filter yet. Live Google Places search can uncover nearby venues on demand.',
      locality: matchedLocality,
      nearbyLocalities,
      places,
      curatedCount,
      discoveredCount,
      categoryCounts: buildCategoryBreakdown(places),
      affordablePlaces: places.filter(
        (p) => p.avg_cost_per_person !== null && p.avg_cost_per_person <= 250
      ),
      relatedLinks,
      liveSearchQuery: staticDef.liveSearchQuery,
      liveSearchArea: staticDef.liveSearchArea,
    };

    return applySeoOverride(payload, override, settings);
  }

  // 2. Dynamic /cafes-in-<localitySlug> or /<intent>-in-<localitySlug>
  const dynamicMatch = parseDynamicSeoPath(cleanPath);
  if (!dynamicMatch) return null;

  const locality = getLocalityByIdOrSlugFromDb(dynamicMatch.localitySlug);
  if (!locality || !locality.active || !locality.admin_approved) {
    return null;
  }

  const localityFeed = matchPlacesForLocality(
    locality,
    curatedAll,
    hydratedRefs,
    viewer,
    settings
  );
  const nearbyLocalities = buildNearbyLocalitiesList(
    locality,
    activeLocalities,
    curatedAll,
    hydratedRefs,
    viewer,
    settings
  );

  if (dynamicMatch.kind === 'locality') {
    const places = localityFeed.places;
    const isIndexable = places.length >= 1;
    const categoryCounts = buildCategoryBreakdown(places);
    const affordablePlaces = places.filter(
      (p) => p.avg_cost_per_person !== null && p.avg_cost_per_person <= 250
    );

    const relatedLinks: Array<{ label: string; path: string }> = [
      { label: 'All Cafes in Bengaluru', path: '/cafes-in-bengaluru' },
      { label: 'Affordable Cafes in Bengaluru', path: '/affordable-cafes-in-bengaluru' },
      { label: 'Laptop-Friendly Cafes in Bengaluru', path: '/laptop-friendly-cafes-in-bengaluru' },
    ];
    for (const intent of INTENT_COMBO_DEFS) {
      const cnt = places.filter((p) => matchesIntentKey(p, intent.prefix)).length;
      if (cnt >= 2) {
        relatedLinks.push({
          label: `${intent.shortLabel} in ${locality.name} (${cnt})`,
          path: `/${intent.prefix}-in-${locality.slug}`,
        });
      }
    }

    const faqs: SeoFaqItem[] = [
      {
        question: `What cafes, coffee shops, and tea spots are listed in ${locality.name}, Bengaluru?`,
        answer:
          places.length > 0
            ? `Cafe Desk lists ${places.length} cafe, coffee, tea, or bakery place${places.length === 1 ? '' : 's'} around ${locality.name} (${locality.region}), combining curated details with verified neighbourhood discovery.`
            : `Cafe Desk tracks ${locality.name} (${locality.region}) and updates local listings as discovery runs and cafe owners submit verified details.`,
      },
      {
        question: `Are Wi-Fi speeds and power socket counts verified for ${locality.name} cafes?`,
        answer:
          'Cafe Desk never invents Wi-Fi availability, speeds, or plug counts. Verified details are clearly marked, while unverified local shops stay labelled honestly until field-checked.',
      },
      {
        question: `Which nearby Bengaluru neighbourhoods are close to ${locality.name}?`,
        answer:
          nearbyLocalities.length > 0
            ? `Nearby localities include ${nearbyLocalities
                .slice(0, 4)
                .map((n) => n.name)
                .join(', ')} in ${locality.region}.`
            : `${locality.name} is mapped under ${locality.region} on Cafe Desk.`,
      },
    ];

    const payload: ResolvedDynamicSeoPagePayload = {
      found: true,
      path: `/cafes-in-${locality.slug}`,
      pageType: 'locality',
      slug: `cafes-in-${locality.slug}`,
      kicker: `${locality.region} · ${locality.name}`,
      title: `Cafes in ${locality.name}, Bengaluru – Coffee, Tea & Bakeries | Cafe Desk`,
      metaDescription: `Discover cafes, coffee shops, masala chai counters, bakeries & local food spots in ${locality.name} (${locality.region}), Bengaluru with honest Wi-Fi and price details.`,
      canonicalPath: `/cafes-in-${locality.slug}`,
      h1: `Best Cafes, Coffee & Tea Shops in ${locality.name}, Bengaluru`,
      intro: `Explore neighbourhood coffee houses, budget chai stops, bakeries, and quiet tables across ${locality.name} in ${locality.region}. Browse curated spots alongside local Google Maps-indexed businesses and nearby ${locality.region} localities.`,
      highlights: [
        `Neighbourhood coverage in ${locality.name}${locality.alt_spellings.length ? ` (also searched as ${locality.alt_spellings.slice(0, 2).join(', ')})` : ''}.`,
        'Combines CafeDesk curated listings with local coffee shops, tea counters, bakeries, and juice bars.',
        'Honest status reporting: Wi-Fi, sockets, and budget estimates are never fabricated.',
      ],
      faqs,
      isIndexable,
      robotsDirective: isIndexable ? 'index,follow' : 'noindex,follow',
      coverageNotice:
        places.length > 0
          ? `Found ${localityFeed.curatedCount} curated cafe${localityFeed.curatedCount === 1 ? '' : 's'} and ${localityFeed.discoveredCount} local Google Places listing${localityFeed.discoveredCount === 1 ? '' : 's'} in ${locality.name}.`
          : `Directory discovery for ${locality.name} is still building. This page stays noindex until verified or discovered places are available — you can run live search below or submit a cafe.`,
      locality,
      nearbyLocalities,
      places,
      curatedCount: localityFeed.curatedCount,
      discoveredCount: localityFeed.discoveredCount,
      categoryCounts,
      affordablePlaces,
      relatedLinks,
      liveSearchQuery: `cafes coffee tea bakery in ${locality.name} Bengaluru`,
      liveSearchArea: locality.name,
    };

    return applySeoOverride(payload, override, settings);
  }

  // kind === 'locality_intent'
  const intent = dynamicMatch.intent;
  const comboPlaces = localityFeed.places.filter((p) => matchesIntentKey(p, intent.prefix));
  const isIndexable = comboPlaces.length >= 2;
  const curatedCount = comboPlaces.filter((p) => !p.isLiveGooglePlace).length;
  const discoveredCount = comboPlaces.filter((p) => Boolean(p.isLiveGooglePlace)).length;

  const faqs: SeoFaqItem[] = [
    {
      question: `How many ${intent.label.toLowerCase()} are currently matched in ${locality.name}?`,
      answer:
        comboPlaces.length > 0
          ? `${comboPlaces.length} verified or discovered place${comboPlaces.length === 1 ? '' : 's'} match ${intent.label.toLowerCase()} around ${locality.name}, Bengaluru.`
          : `We currently have fewer than two verified matches for ${intent.label.toLowerCase()} in ${locality.name}; browse all cafes in ${locality.name} or citywide ${intent.label.toLowerCase()} instead.`,
    },
    {
      question: `Where can I see more ${intent.label.toLowerCase()} across Bengaluru?`,
      answer: `Explore all Bengaluru matches on ${intent.cityCanonicalPath} or view every local cafe in ${locality.name} on /cafes-in-${locality.slug}.`,
    },
  ];

  const payload: ResolvedDynamicSeoPagePayload = {
    found: true,
    path: dynamicMatch.pathname,
    pageType: 'combo',
    slug: dynamicMatch.pathname.slice(1),
    kicker: `${locality.name} · ${intent.label}`,
    title: intent.titleTemplate(locality.name),
    metaDescription: intent.metaTemplate(locality.name),
    canonicalPath: dynamicMatch.pathname,
    h1: intent.h1Template(locality.name),
    intro: intent.introTemplate(locality.name, locality.region),
    highlights: [
      `Focused on ${intent.label.toLowerCase()} around ${locality.name} (${locality.region}).`,
      `Quality gate: combo pages enter search indexing only once 2+ real places match.`,
      `Direct internal links to all ${locality.name} cafes and citywide ${intent.label.toLowerCase()}.`,
    ],
    faqs,
    isIndexable,
    robotsDirective: isIndexable ? 'index,follow' : 'noindex,follow',
    coverageNotice: isIndexable
      ? `Showing ${comboPlaces.length} matching place${comboPlaces.length === 1 ? '' : 's'} in ${locality.name}.`
      : `Only ${comboPlaces.length} matching place${comboPlaces.length === 1 ? '' : 's'} found in ${locality.name} so far. This combination stays noindex,follow until 2+ real matches are verified.`,
    locality,
    nearbyLocalities,
    places: comboPlaces,
    curatedCount,
    discoveredCount,
    categoryCounts: buildCategoryBreakdown(comboPlaces),
    affordablePlaces: comboPlaces.filter(
      (p) => p.avg_cost_per_person !== null && p.avg_cost_per_person <= 250
    ),
    relatedLinks: [
      { label: `All Cafes in ${locality.name}`, path: `/cafes-in-${locality.slug}` },
      { label: `${intent.label} in Bengaluru`, path: intent.cityCanonicalPath },
      { label: 'Discover Bengaluru Cafes', path: '/discover' },
    ],
    liveSearchQuery: `${intent.label} in ${locality.name} Bengaluru`,
    liveSearchArea: locality.name,
  };

  return applySeoOverride(payload, override, settings);
}

export interface ResolvedSeoRouteOutput {
  status: number;
  title: string;
  description: string;
  canonicalUrl: string;
  ogType: 'website' | 'article' | 'place';
  ogImage: string;
  ogImageAlt?: string;
  robots: 'index,follow' | 'noindex,follow' | 'noindex,nofollow';
  googleSiteVerification: string;
  schemas: Array<Record<string, unknown>>;
  ssrBodyHtml: string;
}

function buildSemanticSsrContainer(opts: {
  h1: string;
  kicker?: string;
  intro: string;
  heroImage?: { src: string; alt: string };
  links: Array<{ label: string; href: string }>;
  places?: LocationItem[];
  faqs?: SeoFaqItem[];
}): string {
  const kickerHtml = opts.kicker
    ? `<p style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#92400e;margin:0 0 8px 0;">${escapeHtmlText(opts.kicker)}</p>`
    : '';
  const heroImgHtml = opts.heroImage
    ? `<figure style="margin:16px 0;"><img src="${escapeHtmlAttr(opts.heroImage.src)}" alt="${escapeHtmlAttr(opts.heroImage.alt)}" width="300" height="300" style="border-radius:16px;display:block;max-width:100%;height:auto;" /></figure>`
    : '';
  const linksHtml =
    opts.links.length > 0
      ? `<nav aria-label="Related Bengaluru Cafe Pages" style="display:flex;flex-wrap:wrap;gap:12px;margin:18px 0;">${opts.links
          .slice(0, 16)
          .map(
            (l) =>
              `<a href="${escapeHtmlAttr(l.href)}" style="color:#b45309;text-decoration:underline;font-size:14px;">${escapeHtmlText(l.label)}</a>`
          )
          .join('')}</nav>`
      : '';

  const placesHtml =
    opts.places && opts.places.length > 0
      ? `<section aria-label="Listed Bengaluru Cafes" style="margin-top:24px;"><h2 style="font-size:20px;margin:0 0 12px 0;">Featured Bengaluru Places (${opts.places.length})</h2><ul style="list-style:none;padding:0;margin:0;display:grid;gap:12px;">${opts.places
          .slice(0, 24)
          .map((p) => {
            const href = p.slug && !p.isLiveGooglePlace ? `/cafe/${encodeURIComponent(p.slug)}` : `/discover?q=${encodeURIComponent(p.name)}`;
            const costStr =
              p.avg_cost_per_person !== null ? ` · Avg ₹${p.avg_cost_per_person}` : '';
            const wifiStr =
              p.wifi_available === 'yes' ? ' · Wi-Fi confirmed' : '';
            return `<li style="padding:12px;border:1px solid #e7e5e4;border-radius:8px;background:#fff;"><a href="${escapeHtmlAttr(href)}" style="font-weight:600;color:#1c1613;text-decoration:none;">${escapeHtmlText(p.name)}</a><p style="margin:4px 0 0 0;font-size:14px;color:#57534e;">${escapeHtmlText(p.area || 'Bengaluru')} · ${escapeHtmlText(p.category || 'Cafe')}${escapeHtmlText(costStr)}${escapeHtmlText(wifiStr)}</p></li>`;
          })
          .join('')}</ul></section>`
      : '';

  const faqsHtml =
    opts.faqs && opts.faqs.length > 0
      ? `<section aria-label="Frequently Asked Questions" style="margin-top:24px;"><h2 style="font-size:20px;margin:0 0 12px 0;">Frequently Asked Questions</h2><dl style="margin:0;">${opts.faqs
          .map(
            (f) =>
              `<dt style="font-weight:600;margin-top:12px;">${escapeHtmlText(f.question)}</dt><dd style="margin:4px 0 0 0;color:#57534e;">${escapeHtmlText(f.answer)}</dd>`
          )
          .join('')}</dl></section>`
      : '';

  return `<main data-cafedesk-ssr="true" style="max-width:1120px;margin:0 auto;padding:32px 20px;font-family:system-ui,-apple-system,sans-serif;color:#1c1613;background:#faf7f2;">${kickerHtml}<h1 style="font-size:32px;line-height:1.2;margin:0 0 12px 0;">${escapeHtmlText(opts.h1)}</h1>${heroImgHtml}<p style="font-size:16px;line-height:1.6;color:#44403c;max-width:72ch;">${escapeHtmlText(opts.intro)}</p>${linksHtml}${placesHtml}${faqsHtml}</main>`;
}

export function resolveRouteSeoHeadAndBody(
  pathname: string,
  query: Record<string, unknown>,
  baseUrl: string
): ResolvedSeoRouteOutput {
  const settings = getSiteSettingsFromDb();
  const publishedLocations = listLocationsFromDb(false);
  const cleanPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '') || '/';
  const siteIndexing: 'index,follow' | 'noindex,nofollow' = settings.seo_allow_indexing
    ? 'index,follow'
    : 'noindex,nofollow';
  const googleVerify = String(
    settings.google_site_verification || process.env.GOOGLE_SITE_VERIFICATION || ''
  )
    .trim()
    .slice(0, 120);
  const effectiveOgImagePath =
    !settings.seo_og_image || settings.seo_og_image.includes('hero_cafedesk_interior')
      ? OFFICIAL_BRAND_IMAGE_PATH
      : settings.seo_og_image;
  const defaultOgImage = toAbsoluteSeoUrl(baseUrl, effectiveOgImagePath);

  const publicGuestLocations = publishedLocations.map((loc) =>
    sanitizeCafeForAccess(loc, STRICT_PUBLIC_GUEST_VIEWER, settings)
  );

  // Admin / Auth / Account non-indexable portals
  if (
    cleanPath === '/login' ||
    cleanPath === '/signup' ||
    cleanPath === '/forgot-password' ||
    cleanPath === '/account' ||
    cleanPath === '/partner-portal' ||
    cleanPath === '/admin' ||
    cleanPath === '/admin/login' ||
    cleanPath === '/admin/dashboard' ||
    cleanPath === '/owner' ||
    cleanPath === '/owner/login' ||
    cleanPath === '/owner/dashboard'
  ) {
    const isAdminPortal =
      cleanPath.startsWith('/admin') || cleanPath === '/owner' || cleanPath.startsWith('/owner/');
    const isPartnerPortal = cleanPath === '/partner-portal';
    const portalTitle = isAdminPortal
      ? 'Owner Panel'
      : isPartnerPortal
      ? 'Cafe Owner Partner Portal'
      : 'Member Account';
    return {
      status: 200,
      title: `${portalTitle} – ${settings.brand_name}`,
      description: `Manage your ${settings.brand_name} Bengaluru cafe discovery account.`,
      canonicalUrl: `${baseUrl}${cleanPath}`,
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: 'noindex,nofollow',
      googleSiteVerification: googleVerify,
      schemas: [],
      ssrBodyHtml: buildSemanticSsrContainer({
        h1: `${portalTitle} – ${settings.brand_name}`,
        intro: `Sign in to manage your ${settings.brand_name} Bengaluru account.`,
        links: [
          { label: 'CafeDesk Home', href: '/' },
          { label: 'Explore Bengaluru Cafes', href: '/discover' },
        ],
      }),
    };
  }

  // Homepage
  if (cleanPath === '/') {
    const homeTitle =
      settings.seo_home_title ||
      'CafeDesk – Find Affordable & Laptop-Friendly Cafes in Bengaluru';
    const homeDesc =
      settings.seo_home_description ||
      'Discover the best affordable cafes in Bengaluru with CafeDesk. Find cafes with Wi-Fi, charging sockets, laptop-friendly spaces, food, beverages and directions.';
    const popularLocalityLinks = [
      { label: 'Cafes in Bengaluru', href: '/cafes-in-bengaluru' },
      { label: 'Best Cafes in Bangalore', href: '/best-cafes-in-bangalore' },
      { label: 'Affordable Cafes in Bengaluru', href: '/affordable-cafes-in-bengaluru' },
      { label: 'Budget Cafes in Bengaluru', href: '/budget-cafes-in-bengaluru' },
      { label: 'Coffee Shops in Bengaluru', href: '/coffee-shops-in-bengaluru' },
      { label: 'Tea Shops in Bengaluru', href: '/tea-shops-in-bengaluru' },
      { label: 'Bakeries in Bengaluru', href: '/bakeries-in-bengaluru' },
      { label: 'Cafes with Wi-Fi in Bengaluru', href: '/cafes-with-wifi-in-bengaluru' },
      { label: 'Study-Friendly Cafes in Bengaluru', href: '/study-friendly-cafes-in-bengaluru' },
      { label: 'Cafes with Charging Points in Bengaluru', href: '/cafes-with-charging-points-in-bengaluru' },
      { label: 'Laptop-Friendly Cafes in Bengaluru', href: '/laptop-friendly-cafes-in-bengaluru' },
      { label: 'Cafes in Koramangala', href: '/cafes-in-koramangala' },
      { label: 'Cafes in Indiranagar', href: '/cafes-in-indiranagar' },
      { label: 'Cafes in HSR Layout', href: '/cafes-in-hsr-layout' },
      { label: 'Cafes in Jayanagar', href: '/cafes-in-jayanagar' },
      { label: 'Cafes in Whitefield', href: '/cafes-in-whitefield' },
      { label: 'Cafes in Yelahanka', href: '/cafes-in-yelahanka' },
      { label: 'Cafes in Rajajinagar', href: '/cafes-in-rajajinagar' },
      { label: 'Cafes in Electronic City', href: '/cafes-in-electronic-city' },
      { label: 'Cafes in Jalahalli', href: '/cafes-in-jalahalli' },
      { label: 'Cafes in Peenya', href: '/cafes-in-peenya' },
      { label: 'Bengaluru Cafe Guides', href: '/guides' },
    ];
    const homeItemList = buildItemListSchema(
      baseUrl,
      'Featured Bengaluru Cafes',
      homeDesc,
      publicGuestLocations
    );
    const homeH1 =
      !settings.hero_tagline ||
      settings.hero_tagline === 'Find Your Perfect Cafe in Bengaluru.' ||
      settings.hero_tagline === 'Find Your Perfect Workspace.'
        ? 'Best Cafes in Bengaluru — Coffee, Tea & Wi-Fi Spaces.'
        : settings.hero_tagline;
    return {
      status: 200,
      title: homeTitle,
      description: homeDesc,
      canonicalUrl: `${baseUrl}/`,
      ogType: 'website',
      ogImage: defaultOgImage,
      ogImageAlt: OFFICIAL_BRAND_IMAGE_ALT,
      robots: siteIndexing,
      googleSiteVerification: googleVerify,
      schemas: [
        buildOrganizationSchema(baseUrl, settings),
        buildWebSiteSchema(baseUrl, settings.brand_name),
        buildWebPageSchema(baseUrl, {
          path: '/',
          title: homeTitle,
          description: homeDesc,
          imageUrl: defaultOgImage,
          imageAlt: OFFICIAL_BRAND_IMAGE_ALT,
        }),
        buildImageObjectSchema(baseUrl, defaultOgImage, OFFICIAL_BRAND_IMAGE_ALT),
        ...(homeItemList ? [homeItemList] : []),
      ],
      ssrBodyHtml: buildSemanticSsrContainer({
        kicker: 'Bengaluru Cafe Discovery Platform',
        h1: homeH1,
        heroImage: {
          src: OFFICIAL_BRAND_IMAGE_PATH,
          alt: OFFICIAL_BRAND_IMAGE_ALT,
        },
        intro: homeDesc,
        links: popularLocalityLinks,
        places: publicGuestLocations.slice(0, 12),
      }),
    };
  }

  // /discover (or /locations)
  if (cleanPath === '/discover' || cleanPath === '/locations') {
    const hasFilterQuery = [
      'q',
      'area',
      'mode',
      'maxPrice',
      'minWifi',
      'sort',
      'category',
      'nearby',
      'live',
      'view',
    ].some((k) => {
      const v = query[k];
      return v !== undefined && String(v).trim() !== '';
    });

    const robotsDirective: 'index,follow' | 'noindex,follow' | 'noindex,nofollow' =
      !settings.seo_allow_indexing
        ? 'noindex,nofollow'
        : hasFilterQuery
        ? 'noindex,follow'
        : 'index,follow';

    const itemList = buildItemListSchema(
      baseUrl,
      'Bengaluru Cafes & Workspaces',
      settings.seo_locations_description,
      publicGuestLocations
    );
    return {
      status: 200,
      title: settings.seo_locations_title,
      description: settings.seo_locations_description,
      canonicalUrl: `${baseUrl}/discover`,
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: robotsDirective,
      googleSiteVerification: googleVerify,
      schemas: [
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: 'Discover Cafes', path: '/discover' },
        ]),
        ...(itemList ? [itemList] : []),
      ],
      ssrBodyHtml: buildSemanticSsrContainer({
        kicker: 'Bengaluru Cafe Directory',
        h1: 'Explore Cafes, Coffee Shops, Tea Spots & Workspaces in Bengaluru',
        intro: settings.seo_locations_description,
        links: [
          { label: 'Cafes in Bengaluru', href: '/cafes-in-bengaluru' },
          { label: 'Affordable Cafes in Bengaluru', href: '/affordable-cafes-in-bengaluru' },
          { label: 'Coffee Shops in Bengaluru', href: '/coffee-shops-in-bengaluru' },
          { label: 'Tea Shops in Bengaluru', href: '/tea-shops-in-bengaluru' },
          { label: 'Study Cafes in Bengaluru', href: '/study-friendly-cafes-in-bengaluru' },
          { label: 'Cafes with Wi-Fi in Bengaluru', href: '/cafes-with-wifi-in-bengaluru' },
          { label: 'Laptop-Friendly Cafes', href: '/laptop-friendly-cafes-in-bengaluru' },
          { label: 'Cafes in Jalahalli', href: '/cafes-in-jalahalli' },
          { label: 'Cafes in Koramangala', href: '/cafes-in-koramangala' },
          { label: 'Cafes in Indiranagar', href: '/cafes-in-indiranagar' },
        ],
        places: publicGuestLocations.slice(0, 18),
      }),
    };
  }

  // Shared public collections
  if (cleanPath.startsWith('/collections/')) {
    let colSlug = cleanPath.slice('/collections/'.length);
    try {
      colSlug = decodeURIComponent(colSlug);
    } catch {
      // keep raw
    }
    const colRow = colSlug
      ? (getDb()
          .prepare(
            'SELECT name, description, is_public, share_slug FROM user_collections WHERE share_slug = ? AND is_public = 1'
          )
          .get(colSlug) as
          | { name: string; description: string; is_public: number; share_slug: string }
          | undefined)
      : undefined;
    if (!colRow) {
      return {
        status: 404,
        title: `Collection Not Found – ${settings.brand_name}`,
        description: 'This shared Bengaluru cafe collection is unavailable or private.',
        canonicalUrl: `${baseUrl}${cleanPath}`,
        ogType: 'website',
        ogImage: defaultOgImage,
        robots: 'noindex,nofollow',
        googleSiteVerification: googleVerify,
        schemas: [],
        ssrBodyHtml: buildSemanticSsrContainer({
          h1: 'Collection Not Found',
          intro: 'This shared Bengaluru cafe collection is unavailable or private.',
          links: [
            { label: 'Discover Cafes', href: '/discover' },
            { label: 'Home', href: '/' },
          ],
        }),
      };
    }
    return {
      status: 200,
      title: `${colRow.name} – Bengaluru Cafe Collection | ${settings.brand_name}`,
      description:
        colRow.description ||
        `Curated Bengaluru cafe collection (${colRow.name}) shared on ${settings.brand_name}.`,
      canonicalUrl: `${baseUrl}/collections/${encodeURIComponent(colRow.share_slug)}`,
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: siteIndexing,
      googleSiteVerification: googleVerify,
      schemas: [
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: 'Discover Cafes', path: '/discover' },
          { name: colRow.name, path: `/collections/${colRow.share_slug}` },
        ]),
      ],
      ssrBodyHtml: buildSemanticSsrContainer({
        kicker: 'Public Bengaluru Cafe Collection',
        h1: colRow.name,
        intro: colRow.description || `Shared Bengaluru cafe list on ${settings.brand_name}.`,
        links: [
          { label: 'Discover All Bengaluru Cafes', href: '/discover' },
          { label: 'Local Guides', href: '/guides' },
        ],
      }),
    };
  }

  // Static functional routes
  const staticPages: Record<
    string,
    { title: string; desc: string; h1: string; breadcrumb?: string }
  > = {
    '/finder': {
      title: `Interactive Cafe Finder – ${settings.brand_name}`,
      desc: 'Answer a few quick preferences to discover your best-matched Bengaluru cafe for work, study, dates, or affordable coffee.',
      h1: 'Interactive Bengaluru Cafe Finder',
      breadcrumb: 'Cafe Finder',
    },
    '/ask': {
      title: `Ask CafeDesk AI – Smart Bengaluru Cafe Assistant | ${settings.brand_name}`,
      desc: 'Ask conversational questions to find quiet study cafes, affordable coffee under ₹200, Wi-Fi speeds, and charging sockets around Bengaluru.',
      h1: 'Ask CafeDesk Bengaluru Assistant',
      breadcrumb: 'Ask CafeDesk',
    },
    '/community': {
      title: `Study Community – Cafe Tips & Peer Notes | ${settings.brand_name}`,
      desc: 'Share and browse practical study spots, Wi-Fi checks, socket notes, and budget cafe tips from students and remote workers in Bengaluru.',
      h1: 'Bengaluru Study Community',
      breadcrumb: 'Study Community',
    },
    '/pricing': {
      title: `Plans & Pricing – ${settings.brand_name}`,
      desc: 'Explore Bengaluru cafes free forever, or upgrade to Cafe Desk memberships for full menus, budget filters, comparisons, and exclusive perks.',
      h1: 'Cafe Desk Plans & Membership Benefits',
      breadcrumb: 'Pricing',
    },
    '/about': {
      title: settings.seo_about_title,
      desc: settings.seo_about_description,
      h1: `About ${settings.brand_name} Bengaluru`,
      breadcrumb: 'About',
    },
    '/contact': {
      title: settings.seo_contact_title,
      desc: settings.seo_contact_description,
      h1: `Contact ${settings.brand_name}`,
      breadcrumb: 'Contact',
    },
    '/submit': {
      title: `Submit a Cafe or Report an Update – ${settings.brand_name}`,
      desc: 'Suggest a Bengaluru cafe, tea shop, or bakery or report updated Wi-Fi, seating, or price details.',
      h1: 'Submit a Bengaluru Cafe or Update Listing Info',
      breadcrumb: 'Submit a Cafe',
    },
    '/owners': {
      title: `Partner With Us – Cafe Owner Plans | ${settings.brand_name}`,
      desc: 'Claim or list your coffee house, tea bar, or bakery on CafeDesk to reach students, remote workers, and local Bengaluru visitors.',
      h1: 'Cafe Owner Partnerships in Bengaluru',
      breadcrumb: 'For Cafe Owners',
    },
  };

  if (staticPages[cleanPath]) {
    const meta = staticPages[cleanPath];
    return {
      status: 200,
      title: meta.title,
      description: meta.desc,
      canonicalUrl: `${baseUrl}${cleanPath}`,
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: siteIndexing,
      googleSiteVerification: googleVerify,
      schemas: [
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: meta.breadcrumb || meta.h1, path: cleanPath },
        ]),
      ],
      ssrBodyHtml: buildSemanticSsrContainer({
        h1: meta.h1,
        intro: meta.desc,
        links: [
          { label: 'Home', href: '/' },
          { label: 'Explore Cafes', href: '/discover' },
          { label: 'Cafes in Bengaluru', href: '/cafes-in-bengaluru' },
          { label: 'Local Guides', href: '/guides' },
        ],
      }),
    };
  }

  // Guides index
  if (cleanPath === '/guides') {
    return {
      status: 200,
      title: `Bengaluru Cafe, Tea & Workspace Guides | ${settings.brand_name}`,
      description:
        'Original local guides to Bengaluru’s best affordable cafes, study spaces, tea & filter kaapi stops, North Bengaluru coffee spots, and remote work neighbourhoods.',
      canonicalUrl: `${baseUrl}/guides`,
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: siteIndexing,
      googleSiteVerification: googleVerify,
      schemas: [
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: 'Local Guides', path: '/guides' },
        ]),
      ],
      ssrBodyHtml: buildSemanticSsrContainer({
        kicker: 'Bengaluru Editorial Guides',
        h1: 'Bengaluru Cafe, Tea, Study & Neighbourhood Guides',
        intro:
          'Curated guides covering affordable cafes, North Bengaluru coffee houses, budget tea spots, charging sockets, quiet study tables, and neighbourhood discovery.',
        links: LOCAL_GUIDES.map((g) => ({ label: g.title, href: `/guides/${g.slug}` })),
      }),
    };
  }

  // Individual Guide
  if (cleanPath.startsWith('/guides/')) {
    const slug = cleanPath.slice('/guides/'.length);
    const guide = resolveGuideBySlug(slug);
    if (!guide) {
      return {
        status: 404,
        title: `Guide Not Found – ${settings.brand_name}`,
        description: 'The requested Bengaluru cafe guide could not be found.',
        canonicalUrl: `${baseUrl}${cleanPath}`,
        ogType: 'website',
        ogImage: defaultOgImage,
        robots: 'noindex,nofollow',
        googleSiteVerification: googleVerify,
        schemas: [],
        ssrBodyHtml: buildSemanticSsrContainer({
          h1: 'Guide Not Found',
          intro: 'The requested Bengaluru cafe guide could not be found.',
          links: [{ label: 'All Bengaluru Cafe Guides', href: '/guides' }],
        }),
      };
    }
    const faqSchema = buildFaqSchema(guide.faqs);
    const usesLegacyHero = guide.coverImage.includes('hero_cafedesk_interior');
    return {
      status: 200,
      title: guide.seoTitle,
      description: guide.metaDescription,
      canonicalUrl: `${baseUrl}/guides/${encodeURIComponent(guide.slug)}`,
      ogType: 'article',
      ogImage: usesLegacyHero ? defaultOgImage : toAbsoluteSeoUrl(baseUrl, guide.coverImage),
      ogImageAlt: usesLegacyHero ? OFFICIAL_BRAND_IMAGE_ALT : guide.coverAlt,
      robots: siteIndexing,
      googleSiteVerification: googleVerify,
      schemas: [
        buildArticleSchema(baseUrl, guide, settings.brand_name),
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: 'Guides', path: '/guides' },
          { name: guide.title, path: `/guides/${guide.slug}` },
        ]),
        ...(faqSchema ? [faqSchema] : []),
      ],
      ssrBodyHtml: buildSemanticSsrContainer({
        kicker: guide.category,
        h1: guide.title,
        intro: guide.summary,
        links: guide.relatedSeoPaths.map((r) => ({ label: r.label, href: r.path })),
        faqs: guide.faqs,
      }),
    };
  }

  // SEO landing pages (static intent/locality OR dynamic /cafes-in-<loc> OR /<intent>-in-<loc>)
  const resolvedSeoPage = resolveDynamicSeoPagePayload(cleanPath, STRICT_PUBLIC_GUEST_VIEWER, settings);
  if (resolvedSeoPage) {
    const collectionSchema = buildCollectionPageSchema(
      baseUrl,
      resolvedSeoPage.canonicalPath,
      resolvedSeoPage.h1,
      resolvedSeoPage.metaDescription,
      resolvedSeoPage.places
    );
    const faqSchema = buildFaqSchema(resolvedSeoPage.faqs);
    return {
      status: 200,
      title: resolvedSeoPage.title,
      description: resolvedSeoPage.metaDescription,
      canonicalUrl: toAbsoluteSeoUrl(baseUrl, resolvedSeoPage.canonicalPath),
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: resolvedSeoPage.robotsDirective,
      googleSiteVerification: googleVerify,
      schemas: [
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: 'Cafes in Bengaluru', path: '/cafes-in-bengaluru' },
          { name: resolvedSeoPage.kicker, path: resolvedSeoPage.canonicalPath },
        ]),
        collectionSchema,
        ...(faqSchema ? [faqSchema] : []),
      ],
      ssrBodyHtml: buildSemanticSsrContainer({
        kicker: resolvedSeoPage.kicker,
        h1: resolvedSeoPage.h1,
        intro: `${resolvedSeoPage.intro} ${resolvedSeoPage.coverageNotice}`,
        links: [
          ...resolvedSeoPage.relatedLinks.map((r) => ({ label: r.label, href: r.path })),
          ...resolvedSeoPage.nearbyLocalities.map((n) => ({
            label: `Cafes in ${n.name}`,
            href: n.path,
          })),
        ],
        places: resolvedSeoPage.places,
        faqs: resolvedSeoPage.faqs,
      }),
    };
  }

  // Individual Cafe Detail (/cafe/:slug or legacy /locations/:slug)
  // Public curated routes emit unique SEO metadata, CafeOrCoffeeShop JSON-LD, and non-sensitive preview + Mandatory Login gate (zero cloaking).
  const cafeMatch = cleanPath.match(/^\/(?:cafe|locations)\/([^/]+)$/);
  if (cafeMatch) {
    let decodedKey = cafeMatch[1];
    try {
      decodedKey = decodeURIComponent(decodedKey);
    } catch {
      // keep raw
    }
    const isGooglePlace = decodedKey.startsWith('google:');
    const rawCafe = isGooglePlace
      ? undefined
      : publishedLocations.find((l) => l.slug === decodedKey || l.id === decodedKey);

    if (!isGooglePlace && (!rawCafe || rawCafe.merged_into_id)) {
      return {
        status: 404,
        title: `Cafe Not Found – ${settings.brand_name}`,
        description: 'This cafe listing may have been moved or unpublished.',
        canonicalUrl: `${baseUrl}${cleanPath}`,
        ogType: 'website',
        ogImage: defaultOgImage,
        robots: 'noindex,nofollow',
        googleSiteVerification: googleVerify,
        schemas: [],
        ssrBodyHtml: buildSemanticSsrContainer({
          h1: 'Cafe Not Found',
          intro: 'This cafe listing may have moved or been unpublished.',
          links: [
            { label: 'Browse Verified Bengaluru Cafes', href: '/discover' },
            { label: 'Cafes in Koramangala', href: '/cafes-in-koramangala' },
            { label: 'Cafes in Indiranagar', href: '/cafes-in-indiranagar' },
          ],
        }),
      };
    }

    const targetCafePath = `/cafe/${encodeURIComponent(rawCafe?.slug || rawCafe?.id || decodedKey)}`;
    const loginNextPath = `/login?next=${encodeURIComponent(targetCafePath)}`;
    const signupNextPath = `/signup?next=${encodeURIComponent(targetCafePath)}`;

    if (isGooglePlace || !rawCafe) {
      return {
        status: 200,
        title: `Login to Explore More! – ${settings.brand_name}`,
        description:
          'Create your free CafeDesk account to discover cafe details, facilities, prices, menus, and more.',
        canonicalUrl: `${baseUrl}${targetCafePath}`,
        ogType: 'website',
        ogImage: defaultOgImage,
        robots: 'noindex,nofollow',
        googleSiteVerification: googleVerify,
        schemas: [],
        ssrBodyHtml: buildSemanticSsrContainer({
          kicker: 'Member Access Required',
          h1: 'Login to Explore More!',
          intro:
            'Create your free CafeDesk account to discover cafe details, facilities, prices, menus, and more.',
          links: [
            { label: 'Sign In to View Details', href: loginNextPath },
            { label: 'Create Free Account', href: signupNextPath },
            { label: 'Explore Bengaluru Cafes', href: '/discover' },
            { label: 'Cafes in Bengaluru', href: '/cafes-in-bengaluru' },
          ],
        }),
      };
    }

    const publicCafe = sanitizeCafeForAccess(rawCafe, STRICT_PUBLIC_GUEST_VIEWER, settings);
    const cafeOverride = getSeoOverrideByPathFromDb(targetCafePath);
    const publicVerdict = stripInlineRupeeFromText(
      publicCafe.verdict ||
        publicCafe.description ||
        `${publicCafe.name} in ${publicCafe.area}, ${publicCafe.city || 'Bengaluru'}.`
    );
    const facilityHighlights: string[] = [];
    if (publicCafe.wifi_available === 'yes') facilityHighlights.push('Wi-Fi available');
    if (publicCafe.charging_sockets === 'yes') facilityHighlights.push('charging sockets');
    if (publicCafe.laptop_friendly) facilityHighlights.push('laptop-friendly seating');
    if (publicCafe.suitable_for_studying === 'yes') facilityHighlights.push('study-friendly ambience');

    const defaultCafeDesc = [
      publicVerdict,
      facilityHighlights.length > 0 ? `Highlights: ${facilityHighlights.join(', ')}.` : null,
      publicCafe.address ? `Address: ${publicCafe.address}.` : null,
      'Sign in free on CafeDesk for full facilities, menus, pricing, and directions.',
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 300);

    const cafeTitle =
      cafeOverride?.seo_title ||
      `${publicCafe.name} – ${publicCafe.area}, ${publicCafe.city || 'Bengaluru'} | ${settings.brand_name}`;
    const cafeDesc = cafeOverride?.meta_description || defaultCafeDesc;
    const cafeOgImg =
      publicCafe.photos_approved && publicCafe.photos.length > 0
        ? toAbsoluteSeoUrl(baseUrl, publicCafe.photos[0])
        : defaultOgImage;
    const areaSeoPath = getAreaSeoRoute(publicCafe.area);
    const cafeRobots: 'index,follow' | 'noindex,follow' | 'noindex,nofollow' = !settings.seo_allow_indexing
      ? 'noindex,nofollow'
      : cafeOverride && (!cafeOverride.published || cafeOverride.robots_directive === 'noindex,nofollow')
      ? 'noindex,nofollow'
      : cafeOverride?.robots_directive === 'noindex,follow'
      ? 'noindex,follow'
      : 'index,follow';

    const cafeSchema = buildCafeSchema(baseUrl, {
      ...publicCafe,
      verdict: publicVerdict,
      description: stripInlineRupeeFromText(publicCafe.description || ''),
    });
    const breadcrumbSchema = buildBreadcrumbSchema(baseUrl, [
      { name: 'Home', path: '/' },
      { name: 'Discover Cafes', path: '/discover' },
      ...(areaSeoPath ? [{ name: `${publicCafe.area} Cafes`, path: areaSeoPath }] : []),
      { name: publicCafe.name, path: targetCafePath },
    ]);

    const introLines = [
      publicVerdict,
      publicCafe.address ? `Location: ${publicCafe.address}.` : null,
      publicCafe.timings ? `Hours: ${publicCafe.timings}.` : null,
      facilityHighlights.length > 0 ? `Verified features: ${facilityHighlights.join(' · ')}.` : null,
      publicCafe.popular_items.length > 0
        ? `Popular items: ${publicCafe.popular_items.slice(0, 6).join(', ')}.`
        : null,
      'Login to Explore More! Create your free CafeDesk account to discover cafe details, facilities, prices, menus, and more.',
    ]
      .filter(Boolean)
      .join(' ');

    return {
      status: 200,
      title: cafeTitle,
      description: cafeDesc,
      canonicalUrl: `${baseUrl}${targetCafePath}`,
      ogType: 'place',
      ogImage: cafeOgImg,
      robots: cafeRobots,
      googleSiteVerification: googleVerify,
      schemas: [breadcrumbSchema, ...(cafeSchema ? [cafeSchema] : [])],
      ssrBodyHtml: buildSemanticSsrContainer({
        kicker: `${publicCafe.category || 'Cafe'} · ${publicCafe.area}, ${publicCafe.city || 'Bengaluru'}`,
        h1:
          cafeOverride?.h1_override ||
          `${publicCafe.name} — ${publicCafe.area}, ${publicCafe.city || 'Bengaluru'}`,
        intro: cafeOverride?.intro_copy || introLines,
        links: [
          { label: 'Login to Explore More!', href: loginNextPath },
          { label: 'Create Free Account', href: signupNextPath },
          ...(areaSeoPath ? [{ label: `Cafes in ${publicCafe.area}`, href: areaSeoPath }] : []),
          { label: 'Explore Bengaluru Cafes', href: '/discover' },
          { label: 'Best Cafes in Bengaluru', href: '/best-cafes-in-bengaluru' },
        ],
      }),
    };
  }

  return {
    status: 404,
    title: `Page Not Found – ${settings.brand_name}`,
    description: 'The requested page could not be found on Cafe Desk Bengaluru.',
    canonicalUrl: `${baseUrl}${cleanPath}`,
    ogType: 'website',
    ogImage: defaultOgImage,
    robots: 'noindex,nofollow',
    googleSiteVerification: googleVerify,
    schemas: [],
    ssrBodyHtml: buildSemanticSsrContainer({
      h1: 'Page Not Found',
      intro: 'The requested page could not be found on Cafe Desk Bengaluru.',
      links: [
        { label: 'Back to Home', href: '/' },
        { label: 'Explore Bengaluru Cafes', href: '/discover' },
        { label: 'Local Guides', href: '/guides' },
      ],
    }),
  };
}

export function injectSeoHeadAndBodyIntoHtml(
  html: string,
  seo: ResolvedSeoRouteOutput
): string {
  let out = html;

  out = out.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtmlText(seo.title)}</title>`);

  const upsertTag = (pattern: RegExp, replacement: string) => {
    if (pattern.test(out)) {
      out = out.replace(pattern, () => replacement);
    } else {
      out = out.replace('</head>', () => `    ${replacement}\n  </head>`);
    }
  };

  upsertTag(
    /<meta\s+name=["']description["'][^>]*>/i,
    `<meta name="description" content="${escapeHtmlAttr(seo.description)}" />`
  );
  const effectiveRobots =
    seo.robots === 'index,follow' ? 'index, follow, max-image-preview:large' : seo.robots;
  upsertTag(
    /<meta\s+name=["']robots["'][^>]*>/i,
    `<meta name="robots" content="${escapeHtmlAttr(effectiveRobots)}" />`
  );
  upsertTag(
    /<link\s+rel=["']canonical["'][^>]*>/i,
    `<link rel="canonical" href="${escapeHtmlAttr(seo.canonicalUrl)}" />`
  );
  upsertTag(
    /<meta\s+property=["']og:type["'][^>]*>/i,
    `<meta property="og:type" content="${escapeHtmlAttr(seo.ogType)}" />`
  );
  upsertTag(
    /<meta\s+property=["']og:url["'][^>]*>/i,
    `<meta property="og:url" content="${escapeHtmlAttr(seo.canonicalUrl)}" />`
  );
  upsertTag(
    /<meta\s+property=["']og:title["'][^>]*>/i,
    `<meta property="og:title" content="${escapeHtmlAttr(seo.title)}" />`
  );
  upsertTag(
    /<meta\s+property=["']og:description["'][^>]*>/i,
    `<meta property="og:description" content="${escapeHtmlAttr(seo.description)}" />`
  );
  upsertTag(
    /<meta\s+property=["']og:image["'][^>]*>/i,
    `<meta property="og:image" content="${escapeHtmlAttr(seo.ogImage)}" />`
  );
  const resolvedOgAlt = seo.ogImageAlt || OFFICIAL_BRAND_IMAGE_ALT;
  upsertTag(
    /<meta\s+property=["']og:image:alt["'][^>]*>/i,
    `<meta property="og:image:alt" content="${escapeHtmlAttr(resolvedOgAlt)}" />`
  );
  if (seo.ogImage.endsWith(OFFICIAL_BRAND_IMAGE_PATH)) {
    upsertTag(
      /<meta\s+property=["']og:image:type["'][^>]*>/i,
      `<meta property="og:image:type" content="image/webp" />`
    );
    upsertTag(
      /<meta\s+property=["']og:image:width["'][^>]*>/i,
      `<meta property="og:image:width" content="1200" />`
    );
    upsertTag(
      /<meta\s+property=["']og:image:height["'][^>]*>/i,
      `<meta property="og:image:height" content="1200" />`
    );
  } else {
    out = out.replace(/<meta\s+property=["']og:image:(?:type|width|height)["'][^>]*>\s*/gi, '');
  }
  upsertTag(
    /<meta\s+name=["']twitter:title["'][^>]*>/i,
    `<meta name="twitter:title" content="${escapeHtmlAttr(seo.title)}" />`
  );
  upsertTag(
    /<meta\s+name=["']twitter:description["'][^>]*>/i,
    `<meta name="twitter:description" content="${escapeHtmlAttr(seo.description)}" />`
  );
  upsertTag(
    /<meta\s+name=["']twitter:image["'][^>]*>/i,
    `<meta name="twitter:image" content="${escapeHtmlAttr(seo.ogImage)}" />`
  );
  upsertTag(
    /<meta\s+name=["']twitter:image:alt["'][^>]*>/i,
    `<meta name="twitter:image:alt" content="${escapeHtmlAttr(resolvedOgAlt)}" />`
  );

  if (seo.googleSiteVerification) {
    upsertTag(
      /<meta\s+name=["']google-site-verification["'][^>]*>/i,
      `<meta name="google-site-verification" content="${escapeHtmlAttr(seo.googleSiteVerification)}" />`
    );
  }

  out = out.replace(
    /<script\s+type=["']application\/ld\+json["'][^>]*data-cafedesk-seo=["']true["'][^>]*>[\s\S]*?<\/script>\s*/gi,
    ''
  );

  if (seo.schemas.length > 0) {
    const schemaTags = seo.schemas
      .map((schema) => {
        const jsonText = JSON.stringify(schema).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
        return `    <script type="application/ld+json" data-cafedesk-seo="true">${jsonText}</script>`;
      })
      .join('\n');
    out = out.replace('</head>', () => `${schemaTags}\n  </head>`);
  }

  if (seo.ssrBodyHtml) {
    out = out.replace(
      /<div\s+id=["']root["']\s*>\s*<\/div>/i,
      () => `<div id="root">${seo.ssrBodyHtml}</div>`
    );
  }

  return out;
}

export function generateRobotsTxt(baseUrl: string): string {
  const settings = getSiteSettingsFromDb();
  if (!settings.seo_allow_indexing) {
    return `User-agent: *\nDisallow: /\n`;
  }
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /owner',
    'Disallow: /owner/',
    'Disallow: /partner-portal',
    'Disallow: /partner-portal/',
    'Disallow: /account',
    'Disallow: /login',
    'Disallow: /signup',
    'Disallow: /forgot-password',
    'Disallow: /api/',
    'Disallow: /*?q=*',
    'Disallow: /*?area=*',
    'Disallow: /*?mode=*',
    'Disallow: /*?maxPrice=*',
    'Disallow: /*?minWifi=*',
    'Disallow: /*?sort=*',
    'Disallow: /*?category=*',
    'Disallow: /*?nearby=*',
    'Disallow: /*?live=*',
    'Disallow: /*?view=*',
    `Sitemap: ${baseUrl}/sitemap.xml`,
    '',
  ].join('\n');
}

export interface SitemapImageItem {
  loc: string;
  title: string;
  caption?: string;
}

export interface SitemapEntry {
  path: string;
  loc: string;
  lastmod: string;
  changefreq: string;
  priority: string;
  images?: SitemapImageItem[];
}

export function collectSitemapEntries(baseUrl: string): SitemapEntry[] {
  const settings = getSiteSettingsFromDb();
  if (!settings.seo_allow_indexing) return [];

  const todayIso = getTodayIsoIst();
  const overrides = new Map(listSeoOverridesFromDb().map((o) => [o.path, o]));
  const curatedLocations = listLocationsFromDb(false);
  const activeLocalities = listLocalitiesFromDb({ activeOnly: true, approvedOnly: true });
  const hydratedRefs = listDiscoveredPlaceRefsHydrated({ limit: 3000 }).filter(
    (r) => r.duplicate_review_status !== 'merged'
  );

  const entries: SitemapEntry[] = [];
  const seenPaths = new Set<string>();
  const officialBrandImageUrl = toAbsoluteSeoUrl(baseUrl, OFFICIAL_BRAND_IMAGE_PATH);

  const pushEntry = (
    path: string,
    changefreq: string,
    priority: string,
    lastmod = todayIso,
    images?: SitemapImageItem[]
  ) => {
    const clean = normalizeSeoPath(path);
    if (seenPaths.has(clean)) return;
    const ov = overrides.get(clean);
    if (
      ov &&
      (!ov.published ||
        !ov.include_in_sitemap ||
        ov.robots_directive.startsWith('noindex'))
    ) {
      return;
    }
    seenPaths.add(clean);
    entries.push({
      path: clean,
      loc: `${baseUrl}${clean}`,
      lastmod: /^\d{4}-\d{2}-\d{2}$/.test(lastmod) ? lastmod : todayIso,
      changefreq,
      priority,
      ...(images && images.length > 0 ? { images } : {}),
    });
  };

  // Core routes (include official CafeDesk brand WebP image in XML Image Sitemap)
  pushEntry('/', 'daily', '1.0', todayIso, [
    {
      loc: officialBrandImageUrl,
      title: 'CafeDesk – Bengaluru Cafe Discovery Platform',
      caption: OFFICIAL_BRAND_IMAGE_ALT,
    },
  ]);
  pushEntry('/discover', 'daily', '0.9', todayIso, [
    {
      loc: officialBrandImageUrl,
      title: 'Explore Cafes in Bengaluru on CafeDesk',
      caption: OFFICIAL_BRAND_IMAGE_ALT,
    },
  ]);
  pushEntry('/finder', 'weekly', '0.8');
  pushEntry('/guides', 'weekly', '0.8');
  pushEntry('/pricing', 'weekly', '0.7');
  pushEntry('/about', 'monthly', '0.6');
  pushEntry('/contact', 'monthly', '0.5');
  pushEntry('/submit', 'monthly', '0.5');
  pushEntry('/owners', 'monthly', '0.6');

  // Canonical city & static locality pages (must have >= 1 place)
  for (const page of LOCAL_SEO_PAGES) {
    const resolved = resolveDynamicSeoPagePayload(page.path, STRICT_PUBLIC_GUEST_VIEWER, settings);
    if (resolved && resolved.isIndexable) {
      pushEntry(page.path, 'weekly', page.group === 'category' ? '0.85' : '0.8');
    }
  }

  // All 49+ localities + validated combo pages
  for (const locality of activeLocalities) {
    const locPath = `/cafes-in-${locality.slug}`;
    const matched = matchPlacesForLocality(
      locality,
      curatedLocations,
      hydratedRefs,
      STRICT_PUBLIC_GUEST_VIEWER,
      settings
    );
    if (matched.places.length >= 1) {
      pushEntry(locPath, 'weekly', '0.8');
      for (const intent of INTENT_COMBO_DEFS) {
        const comboCount = matched.places.filter((p) => matchesIntentKey(p, intent.prefix)).length;
        if (comboCount >= 2) {
          pushEntry(`/${intent.prefix}-in-${locality.slug}`, 'weekly', '0.7');
        }
      }
    }
  }

  // Editorial guides
  for (const guide of LOCAL_GUIDES) {
    pushEntry(`/guides/${encodeURIComponent(guide.slug)}`, 'monthly', '0.75', guide.updatedDate);
  }

  // Published curated cafe landing pages (/cafe/:slug) synced automatically from SQLite cafe records
  for (const cafe of curatedLocations) {
    if (!cafe.published || cafe.merged_into_id) continue;
    const cafeSlug = cafe.slug || cafe.id;
    if (!cafeSlug) continue;
    const updatedDate =
      cafe.updated_at && Number.isFinite(cafe.updated_at) && cafe.updated_at > 0
        ? new Date(cafe.updated_at).toISOString().slice(0, 10)
        : todayIso;
    const cafeImages: SitemapImageItem[] =
      cafe.photos_approved && cafe.photos.length > 0 && !cafe.photos[0].includes('src/assets')
        ? [
            {
              loc: toAbsoluteSeoUrl(baseUrl, cafe.photos[0]),
              title: `${cafe.name} in ${cafe.area}, Bengaluru`,
              caption: `${cafe.name} – ${cafe.area}, Bengaluru cafe on CafeDesk`,
            },
          ]
        : [];
    pushEntry(`/cafe/${encodeURIComponent(cafeSlug)}`, 'weekly', '0.75', updatedDate, cafeImages);
  }

  // Public shared user collections
  const collectionRows = getDb()
    .prepare(
      "SELECT share_slug, updated_at FROM user_collections WHERE is_public = 1 AND share_slug != '' ORDER BY updated_at DESC LIMIT 200"
    )
    .all() as Array<{ share_slug: string; updated_at: number }>;

  for (const c of collectionRows) {
    const updatedDate =
      c.updated_at && Number.isFinite(c.updated_at)
        ? new Date(c.updated_at).toISOString().slice(0, 10)
        : todayIso;
    pushEntry(`/collections/${encodeURIComponent(c.share_slug)}`, 'weekly', '0.6', updatedDate);
  }

  return entries;
}

export function generateSitemapXml(baseUrl: string): string {
  const entries = collectSitemapEntries(baseUrl);
  if (entries.length === 0) {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"></urlset>`;
  }
  const urlNodes = entries.map((entry) => {
    const imgNodes = (entry.images || [])
      .map(
        (img) =>
          `<image:image><image:loc>${escapeXml(img.loc)}</image:loc><image:title>${escapeXml(
            img.title
          )}</image:title>${
            img.caption ? `<image:caption>${escapeXml(img.caption)}</image:caption>` : ''
          }</image:image>`
      )
      .join('');
    return `  <url><loc>${escapeXml(entry.loc)}</loc><lastmod>${entry.lastmod}</lastmod><changefreq>${entry.changefreq}</changefreq><priority>${entry.priority}</priority>${imgNodes}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urlNodes.join('\n')}\n</urlset>`;
}

export function runTechnicalSeoAudit(baseUrl: string): SeoAuditReport {
  const settings = getSiteSettingsFromDb();
  const curatedLocations = listLocationsFromDb(false);
  const activeLocalities = listLocalitiesFromDb({ activeOnly: true, approvedOnly: true });
  const hydratedRefs = listDiscoveredPlaceRefsHydrated({ limit: 3000 }).filter(
    (r) => r.duplicate_review_status !== 'merged'
  );
  const overrides = listSeoOverridesFromDb();
  const sitemapEntries = collectSitemapEntries(baseUrl);
  const issues: SeoAuditIssue[] = [];

  if (!settings.seo_allow_indexing) {
    issues.push({
      severity: 'critical',
      category: 'Indexing Disabled',
      path: '/',
      message: 'Global seo_allow_indexing is turned off — Googlebot is blocked across the site.',
    });
  }
  if (!settings.google_site_verification && !process.env.GOOGLE_SITE_VERIFICATION) {
    issues.push({
      severity: 'info',
      category: 'Search Console',
      path: '/',
      message: 'Google Search Console verification token is not set yet.',
    });
  }

  const seenTitles = new Map<string, string[]>();
  const seenDescs = new Map<string, string[]>();
  let missingTitles = 0;
  let missingDescriptions = 0;
  let brokenLinks = 0;
  let thinContentPages = 0;
  let excludedNoindex = 0;

  const trackMeta = (path: string, title: string, desc: string) => {
    const cleanT = title.trim();
    const cleanD = desc.trim();
    if (!cleanT || cleanT.length < 15) {
      missingTitles += 1;
      issues.push({
        severity: 'warning',
        category: 'Title Quality',
        path,
        message: 'Title is missing or shorter than 15 characters.',
      });
    } else {
      const arr = seenTitles.get(cleanT.toLowerCase()) || [];
      arr.push(path);
      seenTitles.set(cleanT.toLowerCase(), arr);
    }

    if (!cleanD || cleanD.length < 50) {
      missingDescriptions += 1;
      issues.push({
        severity: 'warning',
        category: 'Meta Description',
        path,
        message: 'Meta description is missing or too short (< 50 chars).',
      });
    } else {
      const arr = seenDescs.get(cleanD.toLowerCase()) || [];
      arr.push(path);
      seenDescs.set(cleanD.toLowerCase(), arr);
    }
  };

  trackMeta('/', settings.seo_home_title, settings.seo_home_description);
  trackMeta('/discover', settings.seo_locations_title, settings.seo_locations_description);
  trackMeta('/about', settings.seo_about_title, settings.seo_about_description);
  trackMeta('/contact', settings.seo_contact_title, settings.seo_contact_description);

  const staticPathSet = new Set(LOCAL_SEO_PAGES.map((p) => p.path));

  // Audit city & static SEO pages + internal relatedSlugs
  for (const p of LOCAL_SEO_PAGES) {
    const resolved = resolveDynamicSeoPagePayload(p.path, STRICT_PUBLIC_GUEST_VIEWER, settings);
    if (resolved) {
      trackMeta(p.path, resolved.title, resolved.metaDescription);
      if (!resolved.isIndexable) {
        thinContentPages += 1;
        excludedNoindex += 1;
      }
    }
    for (const relSlug of p.relatedSlugs) {
      if (!staticPathSet.has(`/${relSlug}`)) {
        brokenLinks += 1;
        issues.push({
          severity: 'critical',
          category: 'Broken Internal Link',
          path: p.path,
          message: `relatedSlugs references missing route /${relSlug}`,
        });
      }
    }
  }

  // Audit Guides internal links & cafe slug references
  const cafeSlugSet = new Set(curatedLocations.map((l) => l.slug));
  for (const guide of LOCAL_GUIDES) {
    trackMeta(`/guides/${guide.slug}`, guide.seoTitle, guide.metaDescription);
    for (const rel of guide.relatedSeoPaths) {
      const target = normalizeSeoPath(rel.path);
      const existsInStatic = staticPathSet.has(target);
      const dynamicMatch = parseDynamicSeoPath(target);
      const existsInLocalities = dynamicMatch
        ? Boolean(getLocalityByIdOrSlugFromDb(dynamicMatch.localitySlug))
        : false;
      if (!existsInStatic && !existsInLocalities) {
        brokenLinks += 1;
        issues.push({
          severity: 'critical',
          category: 'Broken Guide Link',
          path: `/guides/${guide.slug}`,
          message: `relatedSeoPaths points to unresolved target ${target}`,
        });
      }
    }
    for (const cs of guide.featuredCafeSlugs) {
      if (!cafeSlugSet.has(cs)) {
        brokenLinks += 1;
        issues.push({
          severity: 'warning',
          category: 'Missing Cafe Ref',
          path: `/guides/${guide.slug}`,
          message: `Featured cafe slug '${cs}' is not published in database.`,
        });
      }
    }
  }

  // Audit Bengaluru Localities coverage for SEO indexability
  let localitiesIndexable = 0;
  let localitiesNoindexThin = 0;
  for (const loc of activeLocalities) {
    const matched = matchPlacesForLocality(
      loc,
      curatedLocations,
      hydratedRefs,
      STRICT_PUBLIC_GUEST_VIEWER,
      settings
    );
    const locPath = `/cafes-in-${loc.slug}`;
    if (matched.places.length >= 1) {
      localitiesIndexable += 1;
    } else {
      localitiesNoindexThin += 1;
      thinContentPages += 1;
      excludedNoindex += 1;
    }
    const ov = overrides.find((o) => o.path === locPath);
    if (ov && (ov.seo_title || ov.meta_description)) {
      trackMeta(
        locPath,
        ov.seo_title || `Cafes in ${loc.name}, Bengaluru | Cafe Desk`,
        ov.meta_description ||
          `Discover cafes, coffee shops, tea counters, and bakeries in ${loc.name}, Bengaluru.`
      );
    }
  }

  let duplicateTitles = 0;
  for (const [titleKey, paths] of seenTitles.entries()) {
    if (paths.length > 1) {
      duplicateTitles += 1;
      issues.push({
        severity: 'warning',
        category: 'Duplicate Title',
        path: paths[0],
        message: `Title "${titleKey.slice(0, 60)}" shared across ${paths.length} routes (${paths.join(', ')})`,
      });
    }
  }

  let duplicateDescriptions = 0;
  for (const [, paths] of seenDescs.entries()) {
    if (paths.length > 1) {
      duplicateDescriptions += 1;
      issues.push({
        severity: 'warning',
        category: 'Duplicate Description',
        path: paths[0],
        message: `Meta description duplicated across ${paths.length} routes (${paths.join(', ')})`,
      });
    }
  }

  if (localitiesNoindexThin > 0) {
    issues.push({
      severity: 'info',
      category: 'Thin Locality Protection',
      path: '/admin/discovery',
      message: `${localitiesNoindexThin} Bengaluru localities have 0 indexed places yet and are cleanly protected with noindex,follow until discovery populates them.`,
    });
  }

  return {
    checked_at: Date.now(),
    total_crawlable_routes:
      sitemapEntries.length + excludedNoindex,
    total_indexable_pages: sitemapEntries.length,
    sitemap_url_count: sitemapEntries.length,
    missing_titles: missingTitles,
    missing_descriptions: missingDescriptions,
    duplicate_titles: duplicateTitles,
    duplicate_descriptions: duplicateDescriptions,
    broken_internal_links: brokenLinks,
    thin_content_pages: thinContentPages,
    excluded_noindex_pages: excludedNoindex,
    localities_total: activeLocalities.length,
    localities_indexable: localitiesIndexable,
    localities_noindex_thin: localitiesNoindexThin,
    issues: issues.slice(0, 80),
  };
}

export function listSeoOverviewData(baseUrl: string) {
  const audit = runTechnicalSeoAudit(baseUrl);
  const overrides = listSeoOverridesFromDb();
  const keywords = listSeoKeywordsFromDb();
  const activeLocalities = listLocalitiesFromDb({ activeOnly: true, approvedOnly: true });

  const candidateRoutes: Array<{ path: string; label: string; pageType: string }> = [
    { path: '/', label: 'Homepage', pageType: 'static' },
    { path: '/discover', label: 'Discover Directory', pageType: 'static' },
    { path: '/guides', label: 'Local Guides Index', pageType: 'static' },
    ...LOCAL_SEO_PAGES.map((p) => ({
      path: p.path,
      label: p.h1,
      pageType: p.group === 'locality' ? 'locality' : 'intent',
    })),
    ...activeLocalities
      .filter((l) => !LOCAL_SEO_PAGES.some((p) => p.path === `/cafes-in-${l.slug}`))
      .map((l) => ({
        path: `/cafes-in-${l.slug}`,
        label: `Cafes in ${l.name} (${l.region})`,
        pageType: 'locality',
      })),
  ];

  return {
    audit,
    overrides,
    keywords,
    candidateRoutes,
    regions: BENGALURU_REGIONS,
  };
}
