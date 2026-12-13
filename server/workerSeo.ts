import { CAFES } from '../src/data/cafes.ts';
import { BENGALURU_REGIONS, DEFAULT_BENGALURU_LOCALITIES, findStaticLocalityMatch, slugifyLocalityName } from '../src/config/localities.ts';
import { LOCAL_GUIDES } from '../src/config/guides.ts';
import {
  INTENT_COMBO_DEFS,
  LOCAL_SEO_PAGES,
  filterCafesForSeoPage,
  getAreaSeoRoute,
  matchesIntentKey,
  parseDynamicSeoPath,
  resolveSeoPageWithAlias,
} from '../src/config/seoPages.ts';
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
} from '../src/utils/seoSchemas.ts';
import type {
  BengaluruRegionName,
  LocalityRecord,
  LocationItem,
  ResolvedDynamicSeoPagePayload,
  SeoAuditIssue,
  SeoAuditReport,
  SeoKeywordMappingRecord,
  SeoPageOverrideRecord,
  SeoRedirectRecord,
  SiteSettings,
} from '../src/types/cms.ts';

export interface WorkerSeoDataContext {
  settings: SiteSettings;
  locations: LocationItem[];
  localities: LocalityRecord[];
  overrides: SeoPageOverrideRecord[];
  redirects: SeoRedirectRecord[];
  keywords: SeoKeywordMappingRecord[];
  loadedAt: number;
}

export interface WorkerResolvedRouteHtml {
  status: number;
  title: string;
  description: string;
  canonicalUrl: string;
  ogType: 'website' | 'article' | 'place';
  ogImage: string;
  ogImageAlt?: string;
  robots: 'index,follow' | 'noindex,follow' | 'noindex,nofollow';
  googleSiteVerification: string;
  schemas: Record<string, unknown>[];
  ssrBodyHtml: string;
}

export const DEFAULT_WORKER_SEO_REDIRECTS: Array<{
  id: number;
  source_path: string;
  target_path: string;
  status_code: 301 | 302;
}> = [
  { id: 1, source_path: '/locations', target_path: '/discover', status_code: 301 },
  { id: 2, source_path: '/snacks-and-bakeries-in-bengaluru', target_path: '/bakeries-in-bengaluru', status_code: 301 },
  { id: 3, source_path: '/work-friendly-cafes-in-bengaluru', target_path: '/laptop-friendly-cafes-in-bengaluru', status_code: 301 },
  { id: 4, source_path: '/study-cafes-in-bengaluru', target_path: '/study-friendly-cafes-in-bengaluru', status_code: 301 },
  { id: 5, source_path: '/wifi-cafes-in-bengaluru', target_path: '/cafes-with-wifi-in-bengaluru', status_code: 301 },
  { id: 6, source_path: '/cafes-with-charging-sockets-in-bengaluru', target_path: '/cafes-with-charging-points-in-bengaluru', status_code: 301 },
];

export const DEFAULT_WORKER_SEO_KEYWORDS: Omit<SeoKeywordMappingRecord, 'updated_at'>[] = [
  { id: 1, keyword: 'cafes in bengaluru', intent_group: 'Group A · High Intent Bengaluru', target_path: '/cafes-in-bengaluru', notes: 'Citywide Bengaluru cafe hub', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 2, keyword: 'best cafes in bengaluru', intent_group: 'Group A · High Intent Bengaluru', target_path: '/best-cafes-in-bengaluru', notes: 'Best-curated directory page', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 3, keyword: 'best cafes in bangalore', intent_group: 'Group A · High Intent Bengaluru', target_path: '/best-cafes-in-bengaluru', notes: 'Bangalore spelling synonym captured in metadata & H2s', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 4, keyword: 'cafe near me', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/discover', notes: 'Interactive GPS + live locality finder', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 5, keyword: 'cafes in koramangala', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/cafes-in-koramangala', notes: 'South-East Bengaluru primary hub', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 6, keyword: 'cafes in indiranagar', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/cafes-in-indiranagar', notes: 'East Bengaluru primary hub', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 7, keyword: 'cafes in hsr layout', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/cafes-in-hsr-layout', notes: 'South-East startup & student belt', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 8, keyword: 'cafes in jayanagar', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/cafes-in-jayanagar', notes: 'Classic South Bengaluru coffee hub', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 9, keyword: 'cafes in whitefield', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/cafes-in-whitefield', notes: 'East Bengaluru tech corridor', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 10, keyword: 'cafes in yelahanka', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/cafes-in-yelahanka', notes: 'North Bengaluru hub', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 11, keyword: 'cafes in jalahalli', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/cafes-in-jalahalli', notes: 'North Bengaluru local coverage (indexable once populated)', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 12, keyword: 'cafes in hesaraghatta', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/cafes-in-hesaraghatta', notes: 'North outer locality (indexable once populated)', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 13, keyword: 'cafes in peenya', intent_group: 'Group B · Near Me & Neighbourhoods', target_path: '/cafes-in-peenya', notes: 'West/North industrial & metro corridor', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 14, keyword: 'coffee shops in bengaluru', intent_group: 'Group C · Category & Beverage Intent', target_path: '/coffee-shops-in-bengaluru', notes: 'Filter kaapi & espresso bars', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 15, keyword: 'tea shops in bengaluru', intent_group: 'Group C · Category & Beverage Intent', target_path: '/tea-shops-in-bengaluru', notes: 'Chai stalls & evening tea counters', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 16, keyword: 'bakeries in bengaluru', intent_group: 'Group C · Category & Beverage Intent', target_path: '/bakeries-in-bengaluru', notes: 'Bakery snacks, puffs & pastries', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 17, keyword: 'affordable cafes in bengaluru', intent_group: 'Group D · Budget & Price Intent', target_path: '/affordable-cafes-in-bengaluru', notes: 'Budget-first ₹50–₹250 cafes', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 18, keyword: 'budget cafes in bengaluru', intent_group: 'Group D · Budget & Price Intent', target_path: '/budget-cafes-in-bengaluru', notes: 'Student & daily budget discovery', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 19, keyword: 'cafes with wifi in bengaluru', intent_group: 'Group E · Work & Study Intent', target_path: '/cafes-with-wifi-in-bengaluru', notes: 'Confirmed customer Wi-Fi venues', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 20, keyword: 'laptop-friendly cafes in bengaluru', intent_group: 'Group E · Work & Study Intent', target_path: '/laptop-friendly-cafes-in-bengaluru', notes: 'Remote work desks & laptop tables', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 21, keyword: 'cafes with charging points in bengaluru', intent_group: 'Group E · Work & Study Intent', target_path: '/cafes-with-charging-points-in-bengaluru', notes: 'Power outlets & plug-point cafes', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
  { id: 22, keyword: 'study-friendly cafes in bengaluru', intent_group: 'Group E · Work & Study Intent', target_path: '/study-friendly-cafes-in-bengaluru', notes: 'Exam prep & quiet reading spots', gsc_clicks: null, gsc_impressions: null, gsc_position: null },
];

export function normalizeWorkerPath(rawPath: string): string {
  const withoutHash = String(rawPath || '/').split('#')[0] || '/';
  const withoutQuery = withoutHash.split('?')[0] || '/';
  const collapsed = withoutQuery.replace(/\/+/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed || '/';
}

export function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toAbsoluteUrl(baseUrl: string, pathOrUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  if (!pathOrUrl) return `${cleanBase}/`;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${cleanBase}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

export function buildWorkerLocalityRecords(): LocalityRecord[] {
  return DEFAULT_BENGALURU_LOCALITIES.map((seed, idx) => ({
    id: idx + 1,
    slug: seed.slug,
    name: seed.name,
    region: seed.region as BengaluruRegionName,
    city: 'Bengaluru',
    alt_spellings: [...seed.altSpellings],
    local_names: [...seed.localNames],
    keywords: [...seed.keywords],
    lat: seed.lat,
    lng: seed.lng,
    radius_meters: seed.radiusMeters,
    subzones: seed.subzones,
    active: true,
    admin_approved: true,
    discovery_status: 'pending',
    last_discovery_at: null,
    discovery_progress: 0,
    categories_completed: [],
    categories_failed: [],
    discovered_count: 0,
    unique_place_count: 0,
    duplicate_count: 0,
    coverage_notes: '',
    last_error: '',
    retry_count: 0,
    next_retry_at: null,
    created_at: 0,
    updated_at: 0,
  }));
}

export function buildWorkerBaseLocations(): LocationItem[] {
  return CAFES.map((c, idx) => ({
    ...c,
    slug: c.id,
    city: 'Bengaluru',
    address: c.address || `${c.area}, Bengaluru`,
    phone: '',
    website_url: c.website_url || '',
    menu_url: c.menu_url || '',
    instagram_url: c.instagram_url || '',
    place_id: '',
    lat: null,
    lng: null,
    description: c.claims.join(' · '),
    photos_approved: c.photos.length > 0,
    charging_sockets: (c.sockets_count || c.sockets_claimed ? 'yes' : 'unknown') as LocationItem['charging_sockets'],
    comfortable_seating: (c.laptop_friendly ? 'yes' : 'unknown') as LocationItem['comfortable_seating'],
    suitable_for_studying: (c.modes.includes('calm') ? 'yes' : 'unknown') as LocationItem['suitable_for_studying'],
    suitable_for_working: (c.modes.includes('work') || c.laptop_friendly ? 'yes' : 'unknown') as LocationItem['suitable_for_working'],
    price_range: c.avg_cost_per_person ? `₹${c.avg_cost_per_person}` : '',
    coffee_price: c.coffee_price ?? null,
    tea_price: c.tea_price ?? null,
    snacks_price: c.snacks_price ?? null,
    meals_price: c.meals_price ?? null,
    rating: null,
    rating_count: null,
    facilities: [],
    offers: [],
    menu_services: c.menu_services ?? [],
    verdict: c.claims[0] ?? 'Bengaluru cafe listed from official website & public sources.',
    published: true,
    display_order: idx + 1,
    sample: false,
    updated_at: 0,
  }));
}

// Short per-isolate cache so crawler & visitor traffic avoids hitting Supabase on every asset/page request
let isolateSeoCache: WorkerSeoDataContext | null = null;
const SEO_CACHE_TTL_MS = 45 * 1000;

export function invalidateWorkerSeoCache(): void {
  isolateSeoCache = null;
}

export async function fetchSupabaseKvMap(
  supabaseUrl: string,
  authKey: string,
  keys: string[]
): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  if (!supabaseUrl || !authKey || keys.length === 0) return out;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const filter = keys.map((k) => encodeURIComponent(k)).join(',');
    const res = await fetch(`${supabaseUrl}/rest/v1/cms_kv?key=in.(${filter})&select=key,value`, {
      signal: controller.signal,
      headers: {
        apikey: authKey,
        Authorization: `Bearer ${authKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return out;
    const rows = (await res.json().catch(() => [])) as Array<{ key?: string; value?: unknown }>;
    for (const r of rows) {
      if (r && typeof r.key === 'string' && r.value !== undefined && r.value !== null) {
        out.set(r.key, r.value);
      }
    }
  } catch {
    // Graceful fallback to bundled baseline
  } finally {
    clearTimeout(timer);
  }
  return out;
}

export async function loadWorkerSeoDataContext(params: {
  supabaseUrl: string;
  authKey: string;
  fallbackSettings: SiteSettings;
}): Promise<WorkerSeoDataContext> {
  const now = Date.now();
  if (isolateSeoCache && now - isolateSeoCache.loadedAt < SEO_CACHE_TTL_MS) {
    return isolateSeoCache;
  }

  const kv = await fetchSupabaseKvMap(params.supabaseUrl, params.authKey, [
    'site_settings',
    'cafes_catalog',
    'seo_overrides',
    'seo_redirects',
    'seo_keywords',
  ]);

  const rawSettings = kv.get('site_settings') as Partial<SiteSettings> | undefined;
  const settings: SiteSettings = {
    ...params.fallbackSettings,
    ...(rawSettings && typeof rawSettings === 'object' ? rawSettings : {}),
  };

  // Non-destructive upgrade of legacy pre-2.0 home SEO title/image if still stored in KV
  if (!settings.brand_name || settings.brand_name === 'Cafe Desk') {
    settings.brand_name = params.fallbackSettings.brand_name;
  }
  if (!settings.seo_og_image || settings.seo_og_image.includes('hero_cafedesk_interior')) {
    settings.seo_og_image = params.fallbackSettings.seo_og_image;
  }
  if (
    settings.seo_home_title === 'Cafe Desk – Find Your Perfect Cafe in Bengaluru' ||
    settings.seo_home_title === 'CafeDesk – Find your desk, find your cafe in Bengaluru' ||
    settings.seo_home_title === 'CafeDesk – Discover Best Cafes in Bengaluru | Affordable Cafes Near You' ||
    settings.seo_home_title === 'CafeDesk – Best Cafes in Bengaluru | Affordable Cafes Near You' ||
    settings.seo_home_title === 'CafeDesk – Best Cafes, Study Places & Wi-Fi Cafes in Bengaluru'
  ) {
    settings.seo_home_title = params.fallbackSettings.seo_home_title;
  }
  if (
    settings.seo_home_description ===
      'Discover nearby Bengaluru cafes for coffee, tea, studying, casual meetings, and remote working.' ||
    settings.seo_home_description ===
      'Verified work and study-friendly cafes in Bengaluru with real WiFi speeds, plug points, noise levels, and cost details.' ||
    settings.seo_home_description ===
      'Discover cafes in Bengaluru with CafeDesk. Explore affordable cafes, coffee shops, tea spots, menus, laptop-friendly spaces, Wi-Fi facilities and nearby places.' ||
    settings.seo_home_description ===
      'Discover the best cafes in Bengaluru with CafeDesk. Find affordable cafes, coffee shops, budget-friendly places, Wi-Fi cafes, laptop-friendly spaces and great places to hang out near you.' ||
    settings.seo_home_description ===
      'Find affordable cafes, study places, laptop-friendly cafes and Wi-Fi cafes in Bengaluru. Explore cafe facilities, charging sockets, menus and nearby locations with CafeDesk.'
  ) {
    settings.seo_home_description = params.fallbackSettings.seo_home_description;
  }

  const rawCatalog = kv.get('cafes_catalog');
  const locations: LocationItem[] =
    Array.isArray(rawCatalog) && rawCatalog.length > 0
      ? (rawCatalog as LocationItem[])
      : buildWorkerBaseLocations();

  const rawOverrides = kv.get('seo_overrides');
  const overrides: SeoPageOverrideRecord[] = Array.isArray(rawOverrides)
    ? (rawOverrides as SeoPageOverrideRecord[])
    : [];

  const rawRedirects = kv.get('seo_redirects');
  const redirects: SeoRedirectRecord[] = Array.isArray(rawRedirects)
    ? (rawRedirects as SeoRedirectRecord[])
    : DEFAULT_WORKER_SEO_REDIRECTS.map((r) => ({ ...r, active: true, hit_count: 0, created_at: now }));

  const rawKeywords = kv.get('seo_keywords');
  const keywords: SeoKeywordMappingRecord[] = Array.isArray(rawKeywords)
    ? (rawKeywords as SeoKeywordMappingRecord[])
    : DEFAULT_WORKER_SEO_KEYWORDS.map((k) => ({ ...k, updated_at: now }));

  const localities = buildWorkerLocalityRecords();

  const ctx: WorkerSeoDataContext = {
    settings,
    locations: locations.filter((l) => l.published !== false),
    localities,
    overrides,
    redirects,
    keywords,
    loadedAt: now,
  };
  isolateSeoCache = ctx;
  return ctx;
}

export function matchWorkerPlacesForLocality(
  locality: LocalityRecord,
  locations: LocationItem[]
): LocationItem[] {
  const terms = Array.from(
    new Set(
      [locality.name, ...locality.alt_spellings, ...locality.local_names]
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length >= 3)
    )
  );

  return locations.filter((loc) => {
    const areaNorm = slugifyLocalityName(loc.area || '');
    if (areaNorm === locality.slug) return true;
    const hay = `${loc.area} ${loc.address}`.toLowerCase();
    return terms.some((t) => hay.includes(t));
  });
}

function summarizeCategories(places: LocationItem[]): Array<{ category: string; count: number }> {
  const counts = new Map<string, number>();
  for (const p of places) {
    const cat = p.category || (p.tea_price ? 'Tea shop' : p.coffee_price ? 'Coffee shop' : 'Cafe');
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
}

function computeNearbyLocalities(
  target: LocalityRecord,
  allLocalities: LocalityRecord[],
  locations: LocationItem[]
): ResolvedDynamicSeoPagePayload['nearbyLocalities'] {
  return allLocalities
    .filter((l) => l.slug !== target.slug)
    .map((l) => {
      const dLat = l.lat - target.lat;
      const dLng = l.lng - target.lng;
      const distSq = dLat * dLat + dLng * dLng;
      return { loc: l, distSq };
    })
    .sort((a, b) => a.distSq - b.distSq)
    .slice(0, 6)
    .map(({ loc }) => ({
      name: loc.name,
      slug: loc.slug,
      region: loc.region,
      path: `/cafes-in-${loc.slug}`,
      placeCount: matchWorkerPlacesForLocality(loc, locations).length,
    }));
}

export function resolveWorkerDynamicSeoPagePayload(
  rawPath: string,
  ctx: WorkerSeoDataContext
): ResolvedDynamicSeoPagePayload | null {
  const cleanPath = normalizeWorkerPath(rawPath);
  const override = ctx.overrides.find((o) => normalizeWorkerPath(o.path) === cleanPath);
  const staticEntry = resolveSeoPageWithAlias(cleanPath);
  const staticDef = staticEntry?.def;

  if (staticEntry && staticDef) {
    const matched = filterCafesForSeoPage(ctx.locations, staticDef);
    const locObj =
      staticDef.group === 'locality'
        ? ctx.localities.find((l) => `/cafes-in-${l.slug}` === staticDef.path) || null
        : null;

    const minIndexable = staticDef.group === 'locality' ? 1 : 1;
    const isThin = matched.length < minIndexable;
    const robotsDirective: 'index,follow' | 'noindex,follow' | 'noindex,nofollow' =
      override?.robots_directive ||
      (!ctx.settings.seo_allow_indexing
        ? 'noindex,nofollow'
        : isThin
        ? 'noindex,follow'
        : 'index,follow');

    const nearbyLocalities = locObj
      ? computeNearbyLocalities(locObj, ctx.localities, ctx.locations)
      : ctx.localities
          .slice(0, 6)
          .map((l) => ({
            name: l.name,
            slug: l.slug,
            region: l.region,
            path: `/cafes-in-${l.slug}`,
            placeCount: matchWorkerPlacesForLocality(l, ctx.locations).length,
          }));

    return {
      found: true,
      path: cleanPath,
      pageType: staticDef.group === 'locality' ? 'locality' : 'intent',
      slug: staticDef.slug,
      kicker: staticEntry.kicker,
      title: override?.seo_title || staticEntry.title,
      metaDescription: override?.meta_description || staticEntry.metaDescription,
      canonicalPath: staticEntry.canonicalPath,
      h1: override?.h1_override || staticEntry.h1,
      intro: override?.intro_copy || staticDef.intro,
      highlights: staticDef.highlights,
      faqs: override?.faqs && override.faqs.length > 0 ? override.faqs : staticDef.faqs,
      isIndexable: robotsDirective === 'index,follow',
      robotsDirective,
      coverageNotice:
        matched.length === 0
          ? `No verified venues are published under ${staticEntry.h1} yet. Explore neighbouring Bengaluru localities below.`
          : '',
      locality: locObj,
      nearbyLocalities,
      places: matched,
      curatedCount: matched.length,
      discoveredCount: 0,
      categoryCounts: summarizeCategories(matched),
      affordablePlaces: matched
        .filter((p) => p.avg_cost_per_person !== null && p.avg_cost_per_person <= 250)
        .slice(0, 4),
      relatedLinks: staticDef.relatedSlugs
        .map((s) => LOCAL_SEO_PAGES.find((p) => p.slug === s))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .map((p) => ({ label: p.kicker, path: p.path })),
      liveSearchQuery: staticDef.liveSearchQuery,
      liveSearchArea: staticDef.liveSearchArea,
    };
  }

  // Dynamic locality or combo route (/cafes-in-<locality> or /<intent>-in-<locality>)
  const dyn = parseDynamicSeoPath(cleanPath);
  if (!dyn) return null;

  const locality =
    ctx.localities.find((l) => l.slug === dyn.localitySlug) ||
    (() => {
      const m = findStaticLocalityMatch(dyn.localitySlug.replace(/-/g, ' '));
      return m ? ctx.localities.find((l) => l.slug === m.slug) || null : null;
    })();
  if (!locality) return null;

  const localityPlaces = matchWorkerPlacesForLocality(locality, ctx.locations);
  const nearbyLocalities = computeNearbyLocalities(locality, ctx.localities, ctx.locations);

  if (dyn.kind === 'locality') {
    const hasPlaces = localityPlaces.length >= 1;
    const robotsDirective: 'index,follow' | 'noindex,follow' | 'noindex,nofollow' =
      override?.robots_directive ||
      (!ctx.settings.seo_allow_indexing
        ? 'noindex,nofollow'
        : hasPlaces
        ? 'index,follow'
        : 'noindex,follow');

    const title =
      override?.seo_title ||
      `Cafes in ${locality.name}, Bengaluru – Coffee, Tea & Bakeries | ${ctx.settings.brand_name}`;
    const metaDescription =
      override?.meta_description ||
      `Discover cafes, coffee shops, tea counters, and bakeries in ${locality.name} (${locality.region}), Bengaluru with honest pricing, Wi-Fi status, and Google Maps directions.`;

    return {
      found: true,
      path: cleanPath,
      pageType: 'locality',
      slug: `cafes-in-${locality.slug}`,
      kicker: `${locality.region} · Neighbourhood Guide`,
      title,
      metaDescription,
      canonicalPath: `/cafes-in-${locality.slug}`,
      h1: override?.h1_override || `Best Cafes, Coffee & Tea Shops in ${locality.name}, Bengaluru`,
      intro:
        override?.intro_copy ||
        `Explore cafes, filter coffee bars, budget tea stalls, and bakeries around ${locality.name} in ${locality.region}, Bengaluru. Compare seating suitability, verified Wi-Fi status, and real Google Maps directions.`,
      highlights: [
        `Covers ${locality.name} and surrounding ${locality.region} subzones.`,
        'Zero fabricated amenities or ratings — Wi-Fi, plug points, and pricing shown only when confirmed.',
        'Cross-linked to neighbouring Bengaluru localities and citywide budget guides.',
      ],
      faqs:
        override?.faqs && override.faqs.length > 0
          ? override.faqs
          : [
              {
                question: `How can I find cafes near ${locality.name}, Bengaluru?`,
                answer: `Browse verified venues in ${locality.name} on Cafe Desk or use the interactive Cafe Finder and live Bengaluru map to check hours, budget estimates, and directions.`,
              },
              {
                question: `Are affordable tea shops and bakeries included for ${locality.name}?`,
                answer: `Yes. Cafe Desk covers both specialty work cafes and everyday local coffee, masala chai, and bakery stops across ${locality.region}.`,
              },
            ],
      isIndexable: robotsDirective === 'index,follow',
      robotsDirective,
      coverageNotice: hasPlaces
        ? ''
        : `Directory coverage for ${locality.name} is being populated. Explore neighbouring ${locality.region} localities below or suggest a local cafe.`,
      locality,
      nearbyLocalities,
      places: localityPlaces,
      curatedCount: localityPlaces.length,
      discoveredCount: 0,
      categoryCounts: summarizeCategories(localityPlaces),
      affordablePlaces: localityPlaces
        .filter((p) => p.avg_cost_per_person !== null && p.avg_cost_per_person <= 250)
        .slice(0, 4),
      relatedLinks: [
        { label: 'Cafes in Bengaluru', path: '/cafes-in-bengaluru' },
        { label: 'Affordable Cafes', path: '/affordable-cafes-in-bengaluru' },
        { label: 'Laptop-Friendly Cafes', path: '/laptop-friendly-cafes-in-bengaluru' },
        ...nearbyLocalities.slice(0, 3).map((n) => ({ label: `Cafes in ${n.name}`, path: n.path })),
      ],
      liveSearchQuery: `cafes coffee tea bakeries in ${locality.name} bengaluru`,
      liveSearchArea: locality.name,
    };
  }

  // Intent + Locality combo
  const comboMatches = localityPlaces.filter((loc) => matchesIntentKey(loc, dyn.intent.prefix));
  const isIndexableCombo = comboMatches.length >= 2;
  const robotsDirective: 'index,follow' | 'noindex,follow' | 'noindex,nofollow' =
    override?.robots_directive ||
    (!ctx.settings.seo_allow_indexing
      ? 'noindex,nofollow'
      : isIndexableCombo
      ? 'index,follow'
      : 'noindex,follow');

  return {
    found: true,
    path: cleanPath,
    pageType: 'combo',
    slug: `${dyn.intent.prefix}-in-${locality.slug}`,
    kicker: `${locality.region} · ${dyn.intent.label}`,
    title: override?.seo_title || dyn.intent.titleTemplate(locality.name),
    metaDescription: override?.meta_description || dyn.intent.metaTemplate(locality.name),
    canonicalPath: cleanPath,
    h1: override?.h1_override || dyn.intent.h1Template(locality.name),
    intro: override?.intro_copy || dyn.intent.introTemplate(locality.name, locality.region),
    highlights: [
      `Filtered specifically for ${dyn.intent.label.toLowerCase()} in ${locality.name}, Bengaluru.`,
      'Pages with fewer than 2 confirmed matches remain noindex until local coverage expands.',
    ],
    faqs: override?.faqs || [],
    isIndexable: robotsDirective === 'index,follow',
    robotsDirective,
    coverageNotice:
      comboMatches.length < 2
        ? `Showing limited matches for ${dyn.intent.label.toLowerCase()} in ${locality.name}. View all cafes in ${locality.name} or explore the citywide ${dyn.intent.label} guide.`
        : '',
    locality,
    nearbyLocalities,
    places: comboMatches,
    curatedCount: comboMatches.length,
    discoveredCount: 0,
    categoryCounts: summarizeCategories(comboMatches),
    affordablePlaces: comboMatches
      .filter((p) => p.avg_cost_per_person !== null && p.avg_cost_per_person <= 250)
      .slice(0, 4),
    relatedLinks: [
      { label: `All Cafes in ${locality.name}`, path: `/cafes-in-${locality.slug}` },
      { label: `Citywide ${dyn.intent.label}`, path: dyn.intent.cityCanonicalPath },
      { label: 'Explore Map Directory', path: '/discover' },
    ],
    liveSearchQuery: `${dyn.intent.label} in ${locality.name} bengaluru`,
    liveSearchArea: locality.name,
  };
}

export function generateWorkerRobotsTxt(baseUrl: string, allowIndexing: boolean): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  if (!allowIndexing) {
    return ['User-agent: *', 'Disallow: /', '', `Sitemap: ${cleanBase}/sitemap.xml`, ''].join('\n');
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
    '',
    `Sitemap: ${cleanBase}/sitemap.xml`,
    '',
  ].join('\n');
}

function stripWorkerInlineRupeePrice(text: string): string {
  return String(text || '')
    .replace(/\s*\([^)]*(?:₹|Rs\.?)[^)]*\)/gi, '')
    .replace(/\s*(?:from|under|at|approx\.?)?\s*₹\s*\d+(?:\s*[–-]\s*₹?\s*\d+)?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function sanitizeWorkerCafeForGuestPreview(cafe: LocationItem): LocationItem {
  return {
    ...cafe,
    wifi_mbps: null,
    wifi_password: '',
    sockets_count: null,
    seating_info: '',
    ambience: '',
    min_spend: null,
    time_limit: null,
    avoid_if: null,
    claims: [],
    popular_items: (cafe.popular_items || []).map(stripWorkerInlineRupeePrice).filter(Boolean),
    menu_services: [],
    menu_items: [],
    menu_url: '',
    avg_cost_per_person: null,
    price_range: '',
    coffee_price: null,
    tea_price: null,
    snacks_price: null,
    meals_price: null,
    facilities: [],
    website_url: '',
    instagram_url: '',
    other_social_links: '',
    phone: '',
    offers: [],
    student_discount: null,
    subscriber_benefits: [],
  };
}

interface SitemapImageItem {
  loc: string;
  title: string;
  caption?: string;
}

interface SitemapUrlEntry {
  loc: string;
  lastmod: string;
  priority: string;
  changefreq: string;
  images?: SitemapImageItem[];
}

export function buildWorkerSitemapEntries(baseUrl: string, ctx: WorkerSeoDataContext): SitemapUrlEntry[] {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const todayIso = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
  const seen = new Set<string>();
  const entries: SitemapUrlEntry[] = [];
  const officialBrandImageUrl = toAbsoluteUrl(cleanBase, OFFICIAL_BRAND_IMAGE_PATH);

  const pushEntry = (
    path: string,
    priority: string,
    changefreq: string,
    lastmod = todayIso,
    images?: SitemapImageItem[]
  ) => {
    const cleanPath = normalizeWorkerPath(path);
    const ov = ctx.overrides.find((o) => normalizeWorkerPath(o.path) === cleanPath);
    if (ov && (!ov.published || !ov.include_in_sitemap || ov.robots_directive !== 'index,follow')) {
      return;
    }
    const loc = `${cleanBase}${cleanPath === '/' ? '/' : cleanPath}`;
    if (seen.has(loc)) return;
    seen.add(loc);
    entries.push({
      loc,
      lastmod: /^\d{4}-\d{2}-\d{2}$/.test(lastmod) ? lastmod : todayIso,
      priority,
      changefreq,
      ...(images && images.length > 0 ? { images } : {}),
    });
  };

  // Core public pages (include official CafeDesk WebP image in XML Image Sitemap)
  pushEntry('/', '1.0', 'daily', todayIso, [
    {
      loc: officialBrandImageUrl,
      title: 'CafeDesk – Bengaluru Cafe Discovery Platform',
      caption: OFFICIAL_BRAND_IMAGE_ALT,
    },
  ]);
  pushEntry('/discover', '0.95', 'daily', todayIso, [
    {
      loc: officialBrandImageUrl,
      title: 'Explore Cafes in Bengaluru on CafeDesk',
      caption: OFFICIAL_BRAND_IMAGE_ALT,
    },
  ]);
  pushEntry('/finder', '0.85', 'weekly');
  pushEntry('/guides', '0.85', 'weekly');
  pushEntry('/pricing', '0.7', 'monthly');
  pushEntry('/about', '0.6', 'monthly');
  pushEntry('/contact', '0.6', 'monthly');
  pushEntry('/submit', '0.6', 'monthly');
  pushEntry('/owners', '0.6', 'monthly');

  // Static category, budget & populated locality pages
  for (const page of LOCAL_SEO_PAGES) {
    const resolved = resolveWorkerDynamicSeoPagePayload(page.path, ctx);
    if (resolved && resolved.isIndexable) {
      pushEntry(page.path, page.group === 'category' ? '0.9' : '0.8', 'weekly');
    }
  }

  // Dynamic Bengaluru locality pages (ONLY when >=1 verified cafe exists)
  for (const loc of ctx.localities) {
    const path = `/cafes-in-${loc.slug}`;
    if (seen.has(`${cleanBase}${path}`)) continue;
    const matched = matchWorkerPlacesForLocality(loc, ctx.locations);
    if (matched.length >= 1) {
      pushEntry(path, '0.75', 'weekly');
      // High-value intent combo pages only when >= 2 matched venues
      for (const intent of INTENT_COMBO_DEFS) {
        const comboMatches = matched.filter((p) => matchesIntentKey(p, intent.prefix));
        if (comboMatches.length >= 2) {
          pushEntry(`/${intent.prefix}-in-${loc.slug}`, '0.7', 'weekly');
        }
      }
    }
  }

  // Editorial guides
  for (const g of LOCAL_GUIDES) {
    pushEntry(`/guides/${encodeURIComponent(g.slug)}`, '0.8', 'monthly', g.updatedDate);
  }

  // Published curated cafe landing pages (/cafe/:slug) synced dynamically from Supabase/catalog records
  for (const cafe of ctx.locations) {
    if (cafe.published === false || cafe.merged_into_id) continue;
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
              loc: toAbsoluteUrl(cleanBase, cafe.photos[0]),
              title: `${cafe.name} in ${cafe.area}, Bengaluru`,
              caption: `${cafe.name} – ${cafe.area}, Bengaluru cafe on CafeDesk`,
            },
          ]
        : [];
    pushEntry(`/cafe/${encodeURIComponent(cafeSlug)}`, '0.75', 'weekly', updatedDate, cafeImages);
  }

  return entries;
}

export function generateWorkerSitemapXml(baseUrl: string, ctx: WorkerSeoDataContext): string {
  const entries = buildWorkerSitemapEntries(baseUrl, ctx);
  const rows = entries
    .map((e) => {
      const imgRows = (e.images || [])
        .map(
          (img) =>
            `\n    <image:image>\n      <image:loc>${escapeXml(img.loc)}</image:loc>\n      <image:title>${escapeXml(
              img.title
            )}</image:title>${
              img.caption ? `\n      <image:caption>${escapeXml(img.caption)}</image:caption>` : ''
            }\n    </image:image>`
        )
        .join('');
      return `  <url>\n    <loc>${escapeXml(e.loc)}</loc>\n    <lastmod>${e.lastmod}</lastmod>\n    <changefreq>${e.changefreq}</changefreq>\n    <priority>${e.priority}</priority>${imgRows}\n  </url>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${rows}\n</urlset>\n`;
}

function buildSemanticSsrBody(opts: {
  kicker?: string;
  h1: string;
  intro: string;
  heroImage?: { src: string; alt: string };
  links?: Array<{ label: string; href: string }>;
  places?: LocationItem[];
  faqs?: Array<{ question: string; answer: string }>;
  extraParagraphs?: string[];
}): string {
  const heroImgHtml = opts.heroImage
    ? `<figure style="margin:12px 0;"><img src="${escapeHtml(opts.heroImage.src)}" alt="${escapeHtml(opts.heroImage.alt)}" width="300" height="300" style="border-radius:16px;display:block;max-width:100%;height:auto;" /></figure>`
    : '';
  const linksHtml =
    opts.links && opts.links.length > 0
      ? `<nav aria-label="Related Bengaluru cafes and guides"><ul>${opts.links
          .map((l) => `<li><a href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a></li>`)
          .join('')}</ul></nav>`
      : '';

  const placesHtml =
    opts.places && opts.places.length > 0
      ? `<section aria-label="Bengaluru Cafe Listings"><ul>${opts.places
          .slice(0, 24)
          .map((p) => {
            const href = `/cafe/${encodeURIComponent(p.slug || p.id)}`;
            const wifiStr = p.wifi_available === 'yes' ? ' · Wi-Fi Available' : '';
            const socketStr = p.charging_sockets === 'yes' ? ' · Charging Sockets' : '';
            return `<li><article><h2><a href="${escapeHtml(href)}">${escapeHtml(p.name)} — ${escapeHtml(p.area)}, Bengaluru</a></h2><p>${escapeHtml(p.address)}${escapeHtml(wifiStr)}${escapeHtml(socketStr)}</p><p>${escapeHtml(stripWorkerInlineRupeePrice(p.verdict || p.description || ''))}</p></article></li>`;
          })
          .join('')}</ul></section>`
      : '';

  const faqsHtml =
    opts.faqs && opts.faqs.length > 0
      ? `<section aria-label="Frequently Asked Questions"><h2>Frequently Asked Questions</h2>${opts.faqs
          .map(
            (f) =>
              `<div><h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p></div>`
          )
          .join('')}</section>`
      : '';

  const extrasHtml =
    opts.extraParagraphs && opts.extraParagraphs.length > 0
      ? opts.extraParagraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')
      : '';

  return `<div data-cafedesk-ssr="true" style="max-width:1120px;margin:0 auto;padding:24px 16px;font-family:system-ui,-apple-system,sans-serif;color:#1c1613;line-height:1.6;">
  <header>
    <p><a href="/">CafeDesk</a> · <a href="/discover">Explore Cafes</a> · <a href="/finder">Cafe Finder</a> · <a href="/guides">Bengaluru Guides</a></p>
    ${opts.kicker ? `<p><strong>${escapeHtml(opts.kicker)}</strong></p>` : ''}
    <h1>${escapeHtml(opts.h1)}</h1>
    ${heroImgHtml}
    <p>${escapeHtml(opts.intro)}</p>
  </header>
  ${extrasHtml}
  ${placesHtml}
  ${faqsHtml}
  ${linksHtml}
</div>`;
}

export function resolveWorkerRouteSeoHtmlPayload(
  rawPathname: string,
  searchParams: URLSearchParams,
  baseUrl: string,
  ctx: WorkerSeoDataContext
): WorkerResolvedRouteHtml {
  const cleanPath = normalizeWorkerPath(rawPathname);
  const { settings, locations } = ctx;
  const siteIndexing: 'index,follow' | 'noindex,nofollow' = settings.seo_allow_indexing
    ? 'index,follow'
    : 'noindex,nofollow';
  const googleVerify = settings.google_site_verification || '';
  const effectiveOgPath =
    !settings.seo_og_image || settings.seo_og_image.includes('hero_cafedesk_interior')
      ? OFFICIAL_BRAND_IMAGE_PATH
      : settings.seo_og_image;
  const defaultOgImage = toAbsoluteUrl(baseUrl, effectiveOgPath);

  // 1. Private / Admin / Auth routes
  if (
    cleanPath === '/admin' ||
    cleanPath.startsWith('/admin/') ||
    cleanPath === '/owner' ||
    cleanPath.startsWith('/owner/') ||
    cleanPath === '/partner-portal' ||
    cleanPath.startsWith('/partner-portal/') ||
    cleanPath === '/account' ||
    cleanPath === '/login' ||
    cleanPath === '/signup' ||
    cleanPath === '/forgot-password'
  ) {
    const label = cleanPath.startsWith('/admin') || cleanPath.startsWith('/owner')
      ? 'Owner Panel'
      : 'Member Account';
    return {
      status: 200,
      title: `${label} – ${settings.brand_name}`,
      description: `Manage your ${settings.brand_name} Bengaluru cafe discovery account.`,
      canonicalUrl: `${baseUrl}${cleanPath}`,
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: 'noindex,nofollow',
      googleSiteVerification: googleVerify,
      schemas: [],
      ssrBodyHtml: buildSemanticSsrBody({
        h1: `${label} – ${settings.brand_name}`,
        intro: 'Sign in required to manage private settings.',
        links: [
          { label: 'Back to Home', href: '/' },
          { label: 'Explore Bengaluru Cafes', href: '/discover' },
        ],
      }),
    };
  }

  // 2. Homepage (/)
  if (cleanPath === '/') {
    const homeTitle = settings.seo_home_title;
    const homeDesc = settings.seo_home_description;
    const homeItemList = buildItemListSchema(baseUrl, 'Featured Bengaluru Cafes', homeDesc, locations);
    const links: Array<{ label: string; href: string }> = [
      { label: 'Explore All Bengaluru Cafes', href: '/discover' },
      { label: 'Cafes in Bengaluru', href: '/cafes-in-bengaluru' },
      { label: 'Best Cafes in Bangalore', href: '/best-cafes-in-bangalore' },
      { label: 'Affordable Cafes in Bengaluru', href: '/affordable-cafes-in-bengaluru' },
      { label: 'Budget Cafes in Bengaluru', href: '/budget-cafes-in-bengaluru' },
      { label: 'Coffee Shops in Bengaluru', href: '/coffee-shops-in-bengaluru' },
      { label: 'Tea Shops in Bengaluru', href: '/tea-shops-in-bengaluru' },
      { label: 'Bakeries in Bengaluru', href: '/bakeries-in-bengaluru' },
      { label: 'Cafes with Wi-Fi in Bengaluru', href: '/cafes-with-wifi-in-bengaluru' },
      { label: 'Laptop-Friendly Cafes in Bengaluru', href: '/laptop-friendly-cafes-in-bengaluru' },
      { label: 'Cafes with Charging Points in Bengaluru', href: '/cafes-with-charging-points-in-bengaluru' },
      { label: 'Study-Friendly Cafes in Bengaluru', href: '/study-friendly-cafes-in-bengaluru' },
      { label: 'Cafes in Koramangala', href: '/cafes-in-koramangala' },
      { label: 'Cafes in Indiranagar', href: '/cafes-in-indiranagar' },
      { label: 'Cafes in HSR Layout', href: '/cafes-in-hsr-layout' },
      { label: 'Cafes in Jayanagar', href: '/cafes-in-jayanagar' },
      { label: 'Cafes in Whitefield', href: '/cafes-in-whitefield' },
      { label: 'Cafes in Electronic City', href: '/cafes-in-electronic-city' },
      { label: 'Cafes in Rajajinagar', href: '/cafes-in-rajajinagar' },
      { label: 'Cafes in Yelahanka', href: '/cafes-in-yelahanka' },
      { label: 'Cafes in Jalahalli', href: '/cafes-in-jalahalli' },
      { label: 'Cafes in Peenya', href: '/cafes-in-peenya' },
      { label: 'Bengaluru Cafe Guides', href: '/guides' },
    ];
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
      ssrBodyHtml: buildSemanticSsrBody({
        kicker: 'Bengaluru Cafe Discovery Platform',
        h1:
          !settings.hero_tagline ||
          settings.hero_tagline === 'Find Your Perfect Cafe in Bengaluru.' ||
          settings.hero_tagline === 'Find Your Perfect Workspace.'
            ? 'Best Cafes in Bengaluru — Affordable Coffee, Tea & Wi-Fi Spaces'
            : settings.hero_tagline,
        heroImage: {
          src: OFFICIAL_BRAND_IMAGE_PATH,
          alt: OFFICIAL_BRAND_IMAGE_ALT,
        },
        intro: homeDesc,
        extraParagraphs: [
          'CafeDesk helps students, freelancers, remote workers, travellers, and coffee lovers discover cafes across Bengaluru and Bangalore — from affordable ₹50–₹200 neighbourhood chai corners, bakeries, and budget cafes near you to Wi-Fi-verified coffee shops with power charging sockets and laptop-friendly desks.',
        ],
        links,
        places: locations.slice(0, 16),
      }),
    };
  }

  // 3. Main Directory (/discover)
  if (cleanPath === '/discover') {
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
    ].some((k) => Boolean(searchParams.get(k)?.trim()));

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
      locations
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
      ssrBodyHtml: buildSemanticSsrBody({
        kicker: 'Bengaluru Cafe Directory',
        h1: 'Explore Cafes, Coffee Shops, Tea Spots & Workspaces in Bengaluru',
        intro: settings.seo_locations_description,
        links: [
          { label: 'Cafes in Bengaluru', href: '/cafes-in-bengaluru' },
          { label: 'Affordable Cafes in Bengaluru', href: '/affordable-cafes-in-bengaluru' },
          { label: 'Coffee Shops in Bengaluru', href: '/coffee-shops-in-bengaluru' },
          { label: 'Tea Shops in Bengaluru', href: '/tea-shops-in-bengaluru' },
          { label: 'Cafes with Wi-Fi in Bengaluru', href: '/cafes-with-wifi-in-bengaluru' },
          { label: 'Laptop-Friendly Cafes', href: '/laptop-friendly-cafes-in-bengaluru' },
          { label: 'Cafes in Koramangala', href: '/cafes-in-koramangala' },
          { label: 'Cafes in Indiranagar', href: '/cafes-in-indiranagar' },
        ],
        places: locations.slice(0, 20),
      }),
    };
  }

  // 4. Individual Cafe Detail Page (/cafe/:slug)
  // Public curated routes emit unique SEO metadata, CafeOrCoffeeShop JSON-LD, and non-sensitive preview + Mandatory Login gate (zero cloaking).
  if (cleanPath.startsWith('/cafe/')) {
    let rawSlug = cleanPath.slice('/cafe/'.length);
    try {
      rawSlug = decodeURIComponent(rawSlug);
    } catch {
      // keep raw
    }
    const isGooglePlace = rawSlug.startsWith('google:');
    const rawCafe = isGooglePlace
      ? undefined
      : locations.find(
          (c) =>
            (c.slug || '').toLowerCase() === rawSlug.toLowerCase() ||
            c.id.toLowerCase() === rawSlug.toLowerCase()
        );
    if (!isGooglePlace && (!rawCafe || rawCafe.published === false || rawCafe.merged_into_id)) {
      return {
        status: 404,
        title: `Cafe Not Found – ${settings.brand_name}`,
        description: 'This Bengaluru cafe listing could not be found or is unpublished.',
        canonicalUrl: `${baseUrl}${cleanPath}`,
        ogType: 'website',
        ogImage: defaultOgImage,
        robots: 'noindex,nofollow',
        googleSiteVerification: googleVerify,
        schemas: [],
        ssrBodyHtml: buildSemanticSsrBody({
          h1: 'Cafe Not Found',
          intro: 'The requested cafe page does not exist or has been unpublished.',
          links: [
            { label: 'Explore Bengaluru Cafes', href: '/discover' },
            { label: 'Home', href: '/' },
          ],
        }),
      };
    }

    const targetCafePath = `/cafe/${encodeURIComponent(rawCafe?.slug || rawCafe?.id || rawSlug)}`;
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
        ssrBodyHtml: buildSemanticSsrBody({
          kicker: 'Member Access Required',
          h1: 'Login to Explore More!',
          intro:
            'Create your free CafeDesk account to discover cafe details, facilities, prices, menus, and more.',
          links: [
            { label: 'Sign In to View Details', href: loginNextPath },
            { label: 'Create Free Account', href: signupNextPath },
            { label: 'Explore Bengaluru Directory', href: '/discover' },
            { label: 'Cafes in Bengaluru', href: '/cafes-in-bengaluru' },
          ],
        }),
      };
    }

    const publicCafe = sanitizeWorkerCafeForGuestPreview(rawCafe);
    const cafeOverride = ctx.overrides.find(
      (o) => normalizeWorkerPath(o.path) === normalizeWorkerPath(targetCafePath)
    );
    const publicVerdict = stripWorkerInlineRupeePrice(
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
        ? toAbsoluteUrl(baseUrl, publicCafe.photos[0])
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
      description: stripWorkerInlineRupeePrice(publicCafe.description || ''),
    });
    const breadcrumbSchema = buildBreadcrumbSchema(baseUrl, [
      { name: 'Home', path: '/' },
      { name: 'Discover Cafes', path: '/discover' },
      ...(areaSeoPath ? [{ name: `${publicCafe.area} Cafes`, path: areaSeoPath }] : []),
      { name: publicCafe.name, path: targetCafePath },
    ]);

    const extraParagraphs: string[] = [
      ...(publicCafe.address ? [`Location: ${publicCafe.address}.`] : []),
      ...(publicCafe.timings ? [`Hours: ${publicCafe.timings}.`] : []),
      ...(facilityHighlights.length > 0 ? [`Verified features: ${facilityHighlights.join(' · ')}.`] : []),
      ...(publicCafe.popular_items.length > 0
        ? [`Popular items: ${publicCafe.popular_items.slice(0, 6).join(', ')}.`]
        : []),
      'Login to Explore More! Create your free CafeDesk account to discover cafe details, facilities, prices, menus, and more.',
    ];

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
      ssrBodyHtml: buildSemanticSsrBody({
        kicker: `${publicCafe.category || 'Cafe'} · ${publicCafe.area}, ${publicCafe.city || 'Bengaluru'}`,
        h1:
          cafeOverride?.h1_override ||
          `${publicCafe.name} — ${publicCafe.area}, ${publicCafe.city || 'Bengaluru'}`,
        intro: cafeOverride?.intro_copy || publicVerdict,
        extraParagraphs,
        links: [
          { label: 'Login to Explore More!', href: loginNextPath },
          { label: 'Create Free Account', href: signupNextPath },
          ...(areaSeoPath ? [{ label: `Cafes in ${publicCafe.area}`, href: areaSeoPath }] : []),
          { label: 'Explore Bengaluru Directory', href: '/discover' },
          { label: 'Cafes in Bengaluru', href: '/cafes-in-bengaluru' },
        ],
      }),
    };
  }

  // 5. Guides Index (/guides) & Article (/guides/:slug)
  if (cleanPath === '/guides') {
    const title = `Bengaluru Local Cafe & Chai Guides | ${settings.brand_name}`;
    const desc =
      'Editorial guides to Bengaluru neighbourhoods, affordable chai & filter coffee stops, power-socket cafes, and quiet study corners.';
    return {
      status: 200,
      title,
      description: desc,
      canonicalUrl: `${baseUrl}/guides`,
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: siteIndexing,
      googleSiteVerification: googleVerify,
      schemas: [
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: 'Bengaluru Guides', path: '/guides' },
        ]),
        buildCollectionPageSchema(baseUrl, '/guides', title, desc, locations.slice(0, 10)),
      ],
      ssrBodyHtml: buildSemanticSsrBody({
        kicker: 'Editorial Guides',
        h1: 'Bengaluru Cafe, Coffee, Chai & Study Guides',
        intro: desc,
        links: LOCAL_GUIDES.map((g) => ({ label: g.title, href: `/guides/${g.slug}` })),
      }),
    };
  }

  if (cleanPath.startsWith('/guides/')) {
    const slug = cleanPath.slice('/guides/'.length);
    const guide = LOCAL_GUIDES.find((g) => g.slug === slug);
    if (!guide) {
      return {
        status: 404,
        title: `Guide Not Found – ${settings.brand_name}`,
        description: 'This Bengaluru cafe guide could not be found.',
        canonicalUrl: `${baseUrl}${cleanPath}`,
        ogType: 'website',
        ogImage: defaultOgImage,
        robots: 'noindex,nofollow',
        googleSiteVerification: googleVerify,
        schemas: [],
        ssrBodyHtml: buildSemanticSsrBody({
          h1: 'Guide Not Found',
          intro: 'The requested guide does not exist.',
          links: [
            { label: 'All Bengaluru Guides', href: '/guides' },
            { label: 'Home', href: '/' },
          ],
        }),
      };
    }

    const usesLegacyHero = guide.coverImage.includes('hero_cafedesk_interior');
    return {
      status: 200,
      title: guide.seoTitle,
      description: guide.metaDescription,
      canonicalUrl: `${baseUrl}/guides/${encodeURIComponent(guide.slug)}`,
      ogType: 'article',
      ogImage: usesLegacyHero ? defaultOgImage : toAbsoluteUrl(baseUrl, guide.coverImage),
      ogImageAlt: usesLegacyHero ? OFFICIAL_BRAND_IMAGE_ALT : guide.coverAlt,
      robots: siteIndexing,
      googleSiteVerification: googleVerify,
      schemas: [
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: 'Guides', path: '/guides' },
          { name: guide.title, path: `/guides/${guide.slug}` },
        ]),
        buildArticleSchema(baseUrl, guide, settings.brand_name),
      ],
      ssrBodyHtml: buildSemanticSsrBody({
        kicker: `${guide.category} · ${guide.readTimeMinutes} min read`,
        h1: guide.title,
        intro: guide.summary,
        extraParagraphs: guide.sections.flatMap((s) => [s.heading, ...s.paragraphs]),
        links: guide.relatedSeoPaths.map((r) => ({ label: r.label, href: r.path })),
      }),
    };
  }

  // 6. Static Functional Pages
  const staticFunctional: Record<string, { title: string; desc: string; h1: string }> = {
    '/finder': {
      title: `Interactive Cafe Finder – ${settings.brand_name}`,
      desc: 'Answer a few quick preferences to discover your best-matched Bengaluru cafe for work, study, dates, or affordable coffee.',
      h1: 'Interactive Bengaluru Cafe Finder',
    },
    '/ask': {
      title: `Ask CafeDesk AI – Smart Bengaluru Cafe Assistant | ${settings.brand_name}`,
      desc: 'Ask conversational questions to find quiet study cafes, affordable coffee under ₹200, Wi-Fi speeds, and charging sockets around Bengaluru.',
      h1: 'Ask CafeDesk Bengaluru Assistant',
    },
    '/community': {
      title: `Study Community – Cafe Tips & Peer Notes | ${settings.brand_name}`,
      desc: 'Share and browse practical study spots, Wi-Fi checks, socket notes, and budget cafe tips from students and remote workers in Bengaluru.',
      h1: 'Bengaluru Study Community',
    },
    '/pricing': {
      title: `Plans & Pricing – ${settings.brand_name}`,
      desc: 'Explore Bengaluru cafes free forever, or upgrade to Cafe Desk Plus for full menus, budget filters, comparisons, and exclusive deals.',
      h1: 'Cafe Desk Plans & Membership Benefits',
    },
    '/about': {
      title: settings.seo_about_title,
      desc: settings.seo_about_description,
      h1: settings.about_heading || `About ${settings.brand_name}`,
    },
    '/contact': {
      title: settings.seo_contact_title,
      desc: settings.seo_contact_description,
      h1: settings.contact_heading || `Contact ${settings.brand_name}`,
    },
    '/submit': {
      title: `Suggest or Update a Bengaluru Cafe – ${settings.brand_name}`,
      desc: 'Submit a new neighbourhood cafe, tea shop, bakery, or Wi-Fi/socket update in Bengaluru.',
      h1: 'Suggest or Update a Bengaluru Cafe',
    },
    '/owners': {
      title: `For Cafe Owners & Partners – ${settings.brand_name}`,
      desc: 'Partner with Cafe Desk to showcase your Bengaluru cafe, coffee house, or workspace to students and remote professionals.',
      h1: 'Cafe Desk for Bengaluru Cafe Owners',
    },
  };

  if (staticFunctional[cleanPath]) {
    const info = staticFunctional[cleanPath];
    return {
      status: 200,
      title: info.title,
      description: info.desc,
      canonicalUrl: `${baseUrl}${cleanPath}`,
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: siteIndexing,
      googleSiteVerification: googleVerify,
      schemas: [
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: info.h1, path: cleanPath },
        ]),
      ],
      ssrBodyHtml: buildSemanticSsrBody({
        kicker: settings.brand_name,
        h1: info.h1,
        intro: info.desc,
        links: [
          { label: 'Explore Bengaluru Cafes', href: '/discover' },
          { label: 'Affordable Cafes in Bengaluru', href: '/affordable-cafes-in-bengaluru' },
          { label: 'Cafes with Wi-Fi in Bengaluru', href: '/cafes-with-wifi-in-bengaluru' },
        ],
      }),
    };
  }

  // 7. Static & Dynamic SEO Landing Pages (/cafes-in-*, /affordable-cafes-in-bengaluru, etc.)
  const resolvedSeo = resolveWorkerDynamicSeoPagePayload(cleanPath, ctx);
  if (resolvedSeo) {
    const faqSchema = buildFaqSchema(resolvedSeo.faqs);
    const collectionSchema = buildCollectionPageSchema(
      baseUrl,
      resolvedSeo.canonicalPath,
      resolvedSeo.h1,
      resolvedSeo.metaDescription,
      resolvedSeo.places
    );
    return {
      status: 200,
      title: resolvedSeo.title,
      description: resolvedSeo.metaDescription,
      canonicalUrl: `${baseUrl}${resolvedSeo.canonicalPath}`,
      ogType: 'website',
      ogImage: defaultOgImage,
      robots: resolvedSeo.robotsDirective,
      googleSiteVerification: googleVerify,
      schemas: [
        buildBreadcrumbSchema(baseUrl, [
          { name: 'Home', path: '/' },
          { name: 'Discover Cafes', path: '/discover' },
          { name: resolvedSeo.h1, path: resolvedSeo.canonicalPath },
        ]),
        collectionSchema,
        ...(faqSchema ? [faqSchema] : []),
      ],
      ssrBodyHtml: buildSemanticSsrBody({
        kicker: resolvedSeo.kicker,
        h1: resolvedSeo.h1,
        intro: resolvedSeo.intro,
        extraParagraphs: resolvedSeo.coverageNotice ? [resolvedSeo.coverageNotice] : resolvedSeo.highlights,
        places: resolvedSeo.places,
        faqs: resolvedSeo.faqs,
        links: [
          ...resolvedSeo.relatedLinks.map((r) => ({ label: r.label, href: r.path })),
          ...resolvedSeo.nearbyLocalities.slice(0, 4).map((n) => ({
            label: `Cafes in ${n.name}`,
            href: n.path,
          })),
        ],
      }),
    };
  }

  // 8. Genuine 404 Not Found (never return index,follow soft-404 on unknown routes)
  return {
    status: 404,
    title: `Page Not Found – ${settings.brand_name}`,
    description: 'The requested page could not be found on Cafe Desk.',
    canonicalUrl: `${baseUrl}${cleanPath}`,
    ogType: 'website',
    ogImage: defaultOgImage,
    robots: 'noindex,nofollow',
    googleSiteVerification: googleVerify,
    schemas: [],
    ssrBodyHtml: buildSemanticSsrBody({
      kicker: 'Error 404',
      h1: 'Page Not Found',
      intro: 'The URL you requested does not exist or may have moved.',
      links: [
        { label: 'Back to Home', href: '/' },
        { label: 'Explore Bengaluru Cafes', href: '/discover' },
        { label: 'Cafes in Bengaluru', href: '/cafes-in-bengaluru' },
        { label: 'Bengaluru Guides', href: '/guides' },
      ],
    }),
  };
}

export function injectWorkerSeoIntoHtml(
  baseHtml: string,
  payload: WorkerResolvedRouteHtml
): string {
  const safeTitle = escapeHtml(payload.title);
  const safeDesc = escapeHtml(payload.description);
  const safeCanonical = escapeHtml(payload.canonicalUrl);
  const safeOgImage = escapeHtml(payload.ogImage);
  const effectiveRobots =
    payload.robots === 'index,follow'
      ? 'index, follow, max-image-preview:large'
      : payload.robots;
  const safeRobots = escapeHtml(effectiveRobots);

  const jsonLdBlocks = payload.schemas
    .map(
      (schema) =>
        `    <script type="application/ld+json" data-cafedesk-seo="true">${JSON.stringify(
          schema
        )
          .replace(/</g, '\\u003c')
          .replace(/>/g, '\\u003e')}</script>`
    )
    .join('\n');

  const gscMeta = payload.googleSiteVerification
    ? `\n    <meta name="google-site-verification" content="${escapeHtml(
        payload.googleSiteVerification
      )}" />`
    : '';

  const safeOgAlt = escapeHtml(payload.ogImageAlt || OFFICIAL_BRAND_IMAGE_ALT);
  const ogDimensionTags = payload.ogImage.endsWith(OFFICIAL_BRAND_IMAGE_PATH)
    ? `\n    <meta property="og:image:type" content="image/webp" />\n    <meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="1200" />`
    : '';

  const headInject = `<meta name="robots" content="${safeRobots}" />${gscMeta}
    <title>${safeTitle}</title>
    <meta name="description" content="${safeDesc}" />
    <link rel="canonical" href="${safeCanonical}" />
    <meta property="og:type" content="${payload.ogType}" />
    <meta property="og:site_name" content="CafeDesk" />
    <meta property="og:url" content="${safeCanonical}" />
    <meta property="og:title" content="${safeTitle}" />
    <meta property="og:description" content="${safeDesc}" />
    <meta property="og:image" content="${safeOgImage}" />${ogDimensionTags}
    <meta property="og:image:alt" content="${safeOgAlt}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${safeTitle}" />
    <meta name="twitter:description" content="${safeDesc}" />
    <meta name="twitter:image" content="${safeOgImage}" />
    <meta name="twitter:image:alt" content="${safeOgAlt}" />
${jsonLdBlocks}`;

  let html = baseHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/gi, '');
  html = html.replace(/<meta[^>]*name=["'](?:description|robots|google-site-verification)["'][^>]*>/gi, '');
  html = html.replace(/<link[^>]*rel=["']canonical["'][^>]*>/gi, '');
  html = html.replace(/<meta[^>]*property=["']og:[^"']*["'][^>]*>/gi, '');
  html = html.replace(/<meta[^>]*name=["']twitter:[^"']*["'][^>]*>/gi, '');
  html = html.replace(/<script[^>]*data-cafedesk-seo="true"[^>]*>[\s\S]*?<\/script>/gi, '');

  html = html.replace(/<\/head>/i, () => `    ${headInject}\n  </head>`);
  html = html.replace(
    /<div\s+id=["']root["']\s*>\s*<\/div>/i,
    () => `<div id="root">${payload.ssrBodyHtml}</div>`
  );
  return html;
}

export function runWorkerTechnicalSeoAudit(
  baseUrl: string,
  ctx: WorkerSeoDataContext
): {
  audit: SeoAuditReport;
  candidateRoutes: Array<{ path: string; label: string; pageType: string }>;
} {
  const sitemapEntries = buildWorkerSitemapEntries(baseUrl, ctx);
  const issues: SeoAuditIssue[] = [];
  const seenTitles = new Map<string, string[]>();
  const seenDescs = new Map<string, string[]>();

  let missingTitles = 0;
  let missingDescriptions = 0;
  let brokenLinks = 0;
  let thinContentPages = 0;
  let excludedNoindex = 0;

  const trackMeta = (path: string, title: string, desc: string) => {
    const cleanTitle = (title || '').trim();
    const cleanDesc = (desc || '').trim();
    if (!cleanTitle) {
      missingTitles += 1;
      issues.push({ severity: 'critical', category: 'Missing Title', path, message: 'Missing <title>.' });
    } else {
      const k = cleanTitle.toLowerCase();
      seenTitles.set(k, [...(seenTitles.get(k) || []), path]);
    }
    if (!cleanDesc) {
      missingDescriptions += 1;
      issues.push({ severity: 'critical', category: 'Missing Description', path, message: 'Missing meta description.' });
    } else {
      const k = cleanDesc.toLowerCase();
      seenDescs.set(k, [...(seenDescs.get(k) || []), path]);
    }
  };

  const staticPathSet = new Set(LOCAL_SEO_PAGES.map((p) => p.path));
  for (const p of LOCAL_SEO_PAGES) {
    const resolved = resolveWorkerDynamicSeoPagePayload(p.path, ctx);
    if (resolved) {
      trackMeta(p.path, resolved.title, resolved.metaDescription);
      if (!resolved.isIndexable) {
        thinContentPages += 1;
        excludedNoindex += 1;
      }
    }
    for (const rel of p.relatedSlugs) {
      if (!staticPathSet.has(`/${rel}`)) {
        brokenLinks += 1;
        issues.push({
          severity: 'critical',
          category: 'Broken Internal Link',
          path: p.path,
          message: `relatedSlugs references missing route /${rel}`,
        });
      }
    }
  }

  let localitiesIndexable = 0;
  let localitiesNoindexThin = 0;
  for (const loc of ctx.localities) {
    const matched = matchWorkerPlacesForLocality(loc, ctx.locations);
    if (matched.length >= 1) {
      localitiesIndexable += 1;
    } else {
      localitiesNoindexThin += 1;
      thinContentPages += 1;
      excludedNoindex += 1;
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
        message: `Title "${titleKey.slice(0, 55)}" duplicated across ${paths.join(', ')}`,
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
        message: `Meta description duplicated across ${paths.join(', ')}`,
      });
    }
  }

  if (localitiesNoindexThin > 0) {
    issues.push({
      severity: 'info',
      category: 'Thin Locality Protection',
      path: '/admin',
      message: `${localitiesNoindexThin} Bengaluru localities currently have 0 curated cafes and remain protected with noindex,follow until populated.`,
    });
  }

  const candidateRoutes: Array<{ path: string; label: string; pageType: string }> = [
    { path: '/', label: 'Homepage', pageType: 'static' },
    { path: '/discover', label: 'Discover Directory', pageType: 'static' },
    { path: '/guides', label: 'Local Guides Index', pageType: 'static' },
    ...LOCAL_SEO_PAGES.map((p) => ({
      path: p.path,
      label: p.h1,
      pageType: p.group === 'locality' ? 'locality' : 'intent',
    })),
    ...ctx.localities
      .filter((l) => !LOCAL_SEO_PAGES.some((p) => p.path === `/cafes-in-${l.slug}`))
      .map((l) => ({
        path: `/cafes-in-${l.slug}`,
        label: `Cafes in ${l.name} (${l.region})`,
        pageType: 'locality',
      })),
  ];

  return {
    audit: {
      checked_at: Date.now(),
      total_crawlable_routes: sitemapEntries.length + excludedNoindex,
      total_indexable_pages: sitemapEntries.length,
      sitemap_url_count: sitemapEntries.length,
      missing_titles: missingTitles,
      missing_descriptions: missingDescriptions,
      duplicate_titles: duplicateTitles,
      duplicate_descriptions: duplicateDescriptions,
      broken_internal_links: brokenLinks,
      thin_content_pages: thinContentPages,
      excluded_noindex_pages: excludedNoindex,
      localities_total: ctx.localities.length,
      localities_indexable: localitiesIndexable,
      localities_noindex_thin: localitiesNoindexThin,
      issues,
    },
    candidateRoutes,
  };
}
