import { useEffect } from 'react';
import {
  BUDGET_BRACKETS,
  type BudgetBracketId,
  DISCOVERY_CATEGORY_TABS,
  type DiscoveryCategoryTabId,
  SITE_CONFIG,
  type WorkMoodId,
} from '../config/constants';
import type { CafeSourceType, LocationItem } from '../types/cms';
import { getCafeLowestVerifiedMenuPrice } from './smartFoodSearch';

/**
 * Validates user- or external-supplied URLs so only http(s) schemes are rendered in <a href>.
 */
export function safeExternalHttpUrl(raw?: string | null): string | undefined {
  const value = String(raw || '').trim();
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Validates navigation link URLs allowing relative single-slash paths or http(s) URLs.
 */
export function safeLinkHref(raw?: string | null): string | undefined {
  const value = String(raw || '').trim();
  if (!value) return undefined;
  if (value.startsWith('/') && !value.startsWith('//')) {
    return value;
  }
  return safeExternalHttpUrl(value);
}

/**
 * Parses "8:00 AM – 11:00 PM" or overnight "11:00 AM – 1:30 AM" into minutes from midnight.
 */
function parseTimeToMinutes(raw: string): number | null {
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return null;
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const meridiem = match[3].toUpperCase();
  if (meridiem === 'PM' && hours !== 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

function getBengaluruMinutesNow(): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
    const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return hh * 60 + mm;
  } catch {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }
}

export type CafeOpenStatus = 'open' | 'closed' | 'unknown';

export function getCafeOpenStatus(timings: string): CafeOpenStatus {
  const segments = timings.split(/[–-]/);
  if (segments.length !== 2) return 'unknown';
  const openMin = parseTimeToMinutes(segments[0]);
  const closeMin = parseTimeToMinutes(segments[1]);
  if (openMin === null || closeMin === null) return 'unknown';

  const currentMin = getBengaluruMinutesNow();
  if (closeMin > openMin) {
    return currentMin >= openMin && currentMin < closeMin ? 'open' : 'closed';
  }
  return currentMin >= openMin || currentMin < closeMin ? 'open' : 'closed';
}

export function isCafeOpenNow(timings: string): boolean {
  return getCafeOpenStatus(timings) === 'open';
}

/**
 * Haversine great-circle distance in kilometres.
 */
export function computeDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function formatDistanceKm(km: number | null | undefined): string | null {
  if (km === null || km === undefined || !Number.isFinite(km)) return null;
  if (km < 1) return `${Math.max(50, Math.round(km * 1000))} m away`;
  return `${km.toFixed(1)} km away`;
}

/**
 * Official Google Maps Directions URL builder — exact destination per cafe.
 * Priority:
 * 1. Valid Google Place ID + destination name/address
 * 2. Valid lat/lng coordinates
 * 3. Reliable full address string
 * 4. null when no valid location details exist (UI shows disabled/error state)
 * Never includes origin so Google Maps defaults to the user's own starting point.
 */
export function buildGoogleMapsDirectionsUrl(
  loc: Pick<LocationItem, 'place_id' | 'lat' | 'lng' | 'name' | 'address' | 'area' | 'city'>
): string | null {
  const rawPlaceId = String(loc.place_id || '').replace(/^google:/, '').trim();
  const hasValidPlaceId = Boolean(rawPlaceId) && !rawPlaceId.startsWith('place-');

  const cleanName = String(loc.name || '').trim();
  const cleanAddr = String(loc.address || '').trim();
  const cleanArea = String(loc.area || '').trim();
  const cleanCity = String(loc.city || 'Bengaluru').trim();

  const destinationLabel =
    cleanName && cleanAddr
      ? `${cleanName}, ${cleanAddr}`
      : cleanAddr || (cleanName && cleanArea ? `${cleanName}, ${cleanArea}, ${cleanCity}` : cleanName);

  if (hasValidPlaceId) {
    const dest = destinationLabel || `${loc.lat ?? ''},${loc.lng ?? ''}`.replace(/^,$/, '') || 'Destination';
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&destination_place_id=${encodeURIComponent(rawPlaceId)}`;
  }

  if (
    typeof loc.lat === 'number' &&
    typeof loc.lng === 'number' &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng)
  ) {
    return `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`;
  }

  if (destinationLabel && destinationLabel.length >= 4) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destinationLabel)}`;
  }

  return null;
}

/**
 * Opens the exact place page / pin on Google Maps (separate from Directions).
 */
export function buildGoogleMapsViewUrl(
  loc: Pick<LocationItem, 'place_id' | 'lat' | 'lng' | 'name' | 'address' | 'area' | 'city' | 'map_link'>
): string | null {
  const rawPlaceId = String(loc.place_id || '').replace(/^google:/, '').trim();
  const hasValidPlaceId = Boolean(rawPlaceId) && !rawPlaceId.startsWith('place-');
  const query = [loc.name, loc.address || loc.area, loc.city || 'Bengaluru']
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join(', ');

  if (hasValidPlaceId) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query || loc.name || 'Cafe')}&query_place_id=${encodeURIComponent(rawPlaceId)}`;
  }
  if (loc.map_link && /^https:\/\/(www\.)?(google\.com\/maps|maps\.google\.com|maps\.app\.goo\.gl)/i.test(loc.map_link)) {
    return loc.map_link;
  }
  if (
    typeof loc.lat === 'number' &&
    typeof loc.lng === 'number' &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng)
  ) {
    return `https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`;
  }
  if (query.length >= 4) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }
  return null;
}

export interface CafeSourceMeta {
  type: CafeSourceType;
  label: string;
  shortLabel: string;
  description: string;
  badgeClass: string;
}

export function getCafeSourceMeta(
  loc: Pick<LocationItem, 'source_type' | 'verified' | 'isLiveGooglePlace' | 'source_name'>
): CafeSourceMeta {
  let type: CafeSourceType = 'cafedesk_verified';
  if (loc.source_type === 'google_places' || loc.isLiveGooglePlace || /google/i.test(loc.source_name || '')) {
    type = loc.verified ? 'cafedesk_verified' : 'google_places';
  } else if (loc.source_type === 'community_updated') {
    type = 'community_updated';
  } else if (loc.verified) {
    type = 'cafedesk_verified';
  } else if (loc.source_type) {
    type = loc.source_type;
  }

  if (type === 'cafedesk_verified') {
    return {
      type,
      label: 'CafeDesk Verified',
      shortLabel: 'Verified',
      description: 'Curated or reviewed by the CafeDesk editorial team.',
      badgeClass: 'bg-[#ecfdf5] text-[#1b4d3e] border border-[#a7f3d0]',
    };
  }
  if (type === 'community_updated') {
    return {
      type,
      label: 'Community Updated',
      shortLabel: 'Community',
      description: 'Updated via a recent user or cafe owner correction.',
      badgeClass: 'bg-[#fef3c7] text-[#92400e] border border-[#fcd34d]',
    };
  }
  return {
    type: 'google_places',
    label: 'Google Places Discovery',
    shortLabel: 'Google Places',
    description: 'Live Google Places listing. Not independently verified by CafeDesk.',
    badgeClass: 'bg-[#eff6ff] text-[#1d4ed8] border border-[#bfdbfe]',
  };
}

export function normalizePlaceName(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(the|cafe|coffee|roasters|tea|shop|bakery|house|kitchen|restaurant|bengaluru|bangalore)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function deduplicateCafeItems<
  T extends Pick<LocationItem, 'id' | 'place_id' | 'name' | 'area' | 'lat' | 'lng'>,
>(curated: T[], external: T[]): T[] {
  const seenPlaceIds = new Set<string>();
  for (const item of curated) {
    const pid = String(item.place_id || '').replace(/^google:/, '').trim();
    if (pid) seenPlaceIds.add(pid);
  }

  const out: T[] = [...curated];
  for (const ext of external) {
    const extPid = String(ext.place_id || '').replace(/^google:/, '').trim();
    if (extPid && seenPlaceIds.has(extPid)) continue;

    const normExtName = normalizePlaceName(ext.name);
    const isDuplicate = out.some((existing) => {
      const existingPid = String(existing.place_id || '').replace(/^google:/, '').trim();
      if (extPid && existingPid && extPid === existingPid) return true;

      const normExisting = normalizePlaceName(existing.name);
      const nameMatches =
        Boolean(normExtName) &&
        Boolean(normExisting) &&
        (normExtName === normExisting ||
          (normExtName.length >= 5 && normExisting.includes(normExtName)) ||
          (normExisting.length >= 5 && normExtName.includes(normExisting)));

      if (!nameMatches) return false;

      if (
        typeof existing.lat === 'number' &&
        typeof existing.lng === 'number' &&
        typeof ext.lat === 'number' &&
        typeof ext.lng === 'number'
      ) {
        return computeDistanceKm(existing.lat, existing.lng, ext.lat, ext.lng) <= 0.18;
      }

      return existing.area.trim().toLowerCase() === ext.area.trim().toLowerCase();
    });

    if (!isDuplicate) {
      if (extPid) seenPlaceIds.add(extPid);
      out.push(ext);
    }
  }
  return out;
}

export function matchesDiscoveryCategoryTab(
  loc: Pick<
    LocationItem,
    | 'category'
    | 'name'
    | 'description'
    | 'popular_items'
    | 'claims'
    | 'facilities'
    | 'modes'
    | 'laptop_friendly'
    | 'avg_cost_per_person'
    | 'tea_price'
    | 'coffee_price'
    | 'snacks_price'
    | 'menu_services'
    | 'menu_items'
  >,
  tabId: DiscoveryCategoryTabId | string
): boolean {
  if (!tabId || tabId === 'all') return true;
  const tab = DISCOVERY_CATEGORY_TABS.find((t) => t.id === tabId);
  if (!tab) return true;

  const menuText = [
    ...(loc.menu_services || []).map((m) => `${m.name} ${m.category} ${m.description || ''}`),
    ...(loc.menu_items || []).map((m) => `${m.name} ${m.category || ''} ${m.description || ''}`),
  ];

  const haystack = [
    loc.category || '',
    loc.name || '',
    loc.description || '',
    ...(loc.popular_items || []),
    ...(loc.claims || []),
    ...(loc.facilities || []),
    ...menuText,
    loc.tea_price ? 'tea chai' : '',
    loc.coffee_price ? 'coffee espresso kaapi' : '',
    loc.snacks_price ? 'snacks' : '',
  ]
    .join(' ')
    .toLowerCase();

  if (tabId === 'workspaces') {
    return (
      loc.laptop_friendly ||
      loc.modes.includes('work') ||
      loc.modes.includes('calm') ||
      /work|study|laptop|cowork|workspace/i.test(haystack)
    );
  }
  if (tabId === 'budget_food') {
    return (
      loc.modes.includes('budget') ||
      (loc.avg_cost_per_person !== null && loc.avg_cost_per_person <= 220) ||
      tab.keywords.some((kw) => haystack.includes(kw))
    );
  }

  return tab.keywords.some((kw) => haystack.includes(kw));
}

export function matchesWorkMood(
  loc: Pick<
    LocationItem,
    'modes' | 'noise_level' | 'wifi_available' | 'charging_sockets' | 'suitable_for_studying' | 'suitable_for_working' | 'laptop_friendly' | 'avg_cost_per_person' | 'best_for' | 'category'
  >,
  moodId: WorkMoodId | string
): boolean {
  if (!moodId) return true;
  switch (moodId) {
    case 'deep_focus':
      return (
        (loc.noise_level !== null ? loc.noise_level <= 2 : loc.modes.includes('calm') || loc.modes.includes('work')) &&
        (loc.laptop_friendly || loc.suitable_for_working === 'yes' || loc.wifi_available === 'yes')
      );
    case 'study_mode':
      return (
        loc.suitable_for_studying === 'yes' ||
        loc.modes.includes('calm') ||
        (loc.noise_level !== null && loc.noise_level <= 2) ||
        loc.best_for.some((b) => /study|read|focus/i.test(b))
      );
    case 'business_meeting':
      return (
        loc.modes.includes('plan') ||
        loc.modes.includes('work') ||
        loc.best_for.some((b) => /meeting|call|team/i.test(b))
      );
    case 'casual_coffee':
      return /coffee|cafe|tea|chai|bakery/i.test(loc.category || 'cafe') || loc.modes.includes('budget');
    case 'creative_work':
      return loc.laptop_friendly || loc.modes.includes('work') || loc.modes.includes('calm');
    case 'social_workspace':
      return loc.modes.includes('plan') || (loc.noise_level !== null && loc.noise_level >= 3);
    default:
      return true;
  }
}

export function matchesBudgetBracket(
  avgCost: number | null,
  priceRange: string,
  bracketId: BudgetBracketId | string | '',
  lowestMenuPrice: number | null = null
): boolean {
  if (!bracketId) return true;

  const effLow = lowestMenuPrice ?? avgCost;
  if (bracketId === 'under-30') {
    return effLow !== null && effLow <= 30;
  }
  if (bracketId === 'under-50') {
    return effLow !== null && effLow <= 50;
  }
  if (bracketId === 'under-100') {
    return effLow !== null && effLow <= 100;
  }
  if (bracketId === 'under-150') {
    return effLow !== null && effLow <= 150;
  }
  if (bracketId === 'under-200') {
    if (avgCost !== null && avgCost <= 200) return true;
    if (lowestMenuPrice !== null && lowestMenuPrice <= 200) return true;
    return false;
  }
  if (bracketId === 'under-300') {
    if (avgCost !== null && avgCost <= 300) return true;
    if (lowestMenuPrice !== null && lowestMenuPrice <= 300) return true;
    return false;
  }
  if (bracketId === 'under-500') {
    if (avgCost !== null && avgCost <= 500) return true;
    if (lowestMenuPrice !== null && lowestMenuPrice <= 500) return true;
    return /₹100|₹200|₹300|₹400|Budget|Moderate/i.test(priceRange);
  }
  if (bracketId === '300-plus') {
    if (avgCost !== null) return avgCost >= 300;
    if (lowestMenuPrice !== null) return lowestMenuPrice >= 300;
    return /₹300|₹400|₹500\+|Premium/i.test(priceRange);
  }

  if (bracketId === '200-500') {
    if (avgCost !== null) return avgCost >= 200 && avgCost <= 500;
    return /₹200–₹300|₹300–₹500|₹200–₹500|Moderate/i.test(priceRange);
  }
  if (bracketId === '200-300') {
    if (avgCost !== null) return avgCost >= 200 && avgCost <= 300;
    return /₹200–₹300|Moderate/i.test(priceRange);
  }
  if (bracketId === '300-500') {
    if (avgCost !== null) return avgCost >= 300 && avgCost <= 500;
    return /₹300–₹500/i.test(priceRange);
  }
  const bracket = BUDGET_BRACKETS.find((b) => b.id === bracketId);
  if (!bracket) return true;
  if (avgCost !== null) {
    if (bracket.max === null) return avgCost >= bracket.min;
    if (bracketId === '50-100') return avgCost >= 50 && avgCost <= 100;
    return avgCost >= bracket.min && avgCost <= bracket.max;
  }
  if (bracketId === '50-100' || bracketId === '100-200') {
    return priceRange.includes(bracket.label) || /Budget-friendly/i.test(priceRange);
  }
  if (bracketId === '500+') {
    return priceRange.includes('₹500+') || /Premium|High-end/i.test(priceRange);
  }
  return priceRange.includes(bracket.label);
}

export function buildWhatsAppUrl(message: string, phoneNumber?: string): string {
  const cleanDigits = (phoneNumber || SITE_CONFIG.whatsappNumber).replace(/[^\d]/g, '');
  return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message)}`;
}

export function triggerWhatsAppLink(message: string, phoneNumber?: string): string {
  const url = buildWhatsAppUrl(message, phoneNumber);
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return url;
}

/**
 * Updates document title, meta description, canonical URL, OpenGraph, Twitter,
 * robots tags, Google Search Console verification, and JSON-LD structured data per route.
 */
export function useDocumentMeta(
  title: string,
  description: string,
  options?: {
    ogImage?: string;
    ogImageAlt?: string;
    allowIndexing?: boolean;
    robots?: 'index,follow' | 'noindex,follow' | 'noindex,nofollow';
    canonicalPath?: string;
    ogType?: 'website' | 'article' | 'place';
    schemas?: Array<Record<string, unknown> | null | undefined>;
    googleSiteVerification?: string;
  }
) {
  const schemasKey = JSON.stringify(options?.schemas?.filter(Boolean) ?? []);

  useEffect(() => {
    document.title = title;

    const rawOrigin = window.location.origin;
    const origin =
      window.location.hostname === 'cafedesk.space' ||
      window.location.hostname === 'www.cafedesk.space'
        ? 'https://cafedesk.space'
        : rawOrigin;
    const rawCanonicalPath = options?.canonicalPath ?? window.location.pathname;
    const cleanCanonicalPath =
      rawCanonicalPath === '/' ? '/' : rawCanonicalPath.replace(/\/+$/, '');
    const canonicalUrl = /^https?:\/\//i.test(cleanCanonicalPath)
      ? cleanCanonicalPath
      : `${origin}${cleanCanonicalPath.startsWith('/') ? '' : '/'}${cleanCanonicalPath}`;

    const setOrCreateMeta = (attr: 'name' | 'property', key: string, content: string) => {
      let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
    };

    const removeMeta = (attr: 'name' | 'property', key: string) => {
      document.querySelectorAll(`meta[${attr}="${key}"]`).forEach((node) => node.remove());
    };

    setOrCreateMeta('name', 'description', description);
    setOrCreateMeta('property', 'og:type', options?.ogType || 'website');
    setOrCreateMeta('property', 'og:site_name', 'CafeDesk');
    setOrCreateMeta('property', 'og:url', canonicalUrl);
    setOrCreateMeta('property', 'og:title', title);
    setOrCreateMeta('property', 'og:description', description);
    setOrCreateMeta('name', 'twitter:card', 'summary_large_image');
    setOrCreateMeta('name', 'twitter:title', title);
    setOrCreateMeta('name', 'twitter:description', description);

    let canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.setAttribute('rel', 'canonical');
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.setAttribute('href', canonicalUrl);

    const rawImg = options?.ogImage;
    const effectiveImg =
      !rawImg || rawImg.includes('hero_cafedesk_interior')
        ? '/cafedesk-bengaluru-cafe-discovery.webp'
        : rawImg;
    const absImg = /^https?:\/\//i.test(effectiveImg)
      ? effectiveImg
      : `${origin}${effectiveImg.startsWith('/') ? '' : '/'}${effectiveImg}`;
    const imgAlt =
      options?.ogImageAlt ||
      'CafeDesk – Discover affordable and laptop-friendly cafes in Bengaluru.';

    setOrCreateMeta('property', 'og:image', absImg);
    setOrCreateMeta('property', 'og:image:alt', imgAlt);
    setOrCreateMeta('name', 'twitter:image', absImg);
    setOrCreateMeta('name', 'twitter:image:alt', imgAlt);

    if (absImg.endsWith('/cafedesk-bengaluru-cafe-discovery.webp')) {
      setOrCreateMeta('property', 'og:image:type', 'image/webp');
      setOrCreateMeta('property', 'og:image:width', '1200');
      setOrCreateMeta('property', 'og:image:height', '1200');
    } else {
      removeMeta('property', 'og:image:type');
      removeMeta('property', 'og:image:width');
      removeMeta('property', 'og:image:height');
    }

    const rawRobots =
      options?.robots ||
      (options?.allowIndexing === false
        ? 'noindex,nofollow'
        : 'index, follow, max-image-preview:large');
    const robotsDirective =
      rawRobots === 'index,follow'
        ? 'index, follow, max-image-preview:large'
        : rawRobots;
    setOrCreateMeta('name', 'robots', robotsDirective);

    if (options?.googleSiteVerification?.trim()) {
      setOrCreateMeta('name', 'google-site-verification', options.googleSiteVerification.trim());
    }

    // Replace route-scoped JSON-LD blocks cleanly
    document
      .querySelectorAll('script[type="application/ld+json"][data-cafedesk-seo="true"]')
      .forEach((node) => node.remove());

    const parsedSchemas = JSON.parse(schemasKey) as Array<Record<string, unknown>>;
    parsedSchemas.forEach((schemaObj) => {
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.setAttribute('data-cafedesk-seo', 'true');
      script.textContent = JSON.stringify(schemaObj);
      document.head.appendChild(script);
    });
  }, [
    title,
    description,
    options?.ogImage,
    options?.ogImageAlt,
    options?.allowIndexing,
    options?.robots,
    options?.canonicalPath,
    options?.ogType,
    options?.googleSiteVerification,
    schemasKey,
  ]);
}

/**
 * Strips inline INR price labels like "(₹180)" or "₹50–₹100" when menu_pricing is locked.
 */
export function stripInlineRupeePrice(text: string): string {
  return String(text || '')
    .replace(/\s*\([^)]*(?:₹|Rs\.?)[^)]*\)/gi, '')
    .replace(/\s*(?:from|under|at|approx\.?)?\s*₹\s*\d+(?:\s*[–-]\s*₹?\s*\d+)?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const PENDING_AUTH_NEXT_KEY = 'cafedesk_pending_auth_next';

export function isSafeInternalNextPath(rawPath: string | null | undefined): boolean {
  const val = String(rawPath || '').trim();
  if (!val.startsWith('/') || val.startsWith('//')) return false;
  if (val.startsWith('/login') || val.startsWith('/signup') || val.startsWith('/forgot-password')) {
    return false;
  }
  return true;
}

export function savePendingAuthNext(nextPath: string): void {
  if (!isSafeInternalNextPath(nextPath)) return;
  try {
    sessionStorage.setItem(PENDING_AUTH_NEXT_KEY, nextPath);
  } catch {
    // Ignore storage errors
  }
  try {
    localStorage.setItem(PENDING_AUTH_NEXT_KEY, nextPath);
  } catch {
    // Ignore storage errors
  }
}

export function readPendingAuthNext(): string {
  try {
    const s = sessionStorage.getItem(PENDING_AUTH_NEXT_KEY);
    if (isSafeInternalNextPath(s)) return s!;
  } catch {
    // Ignore storage errors
  }
  try {
    const l = localStorage.getItem(PENDING_AUTH_NEXT_KEY);
    if (isSafeInternalNextPath(l)) return l!;
  } catch {
    // Ignore storage errors
  }
  return '';
}

export function clearPendingAuthNext(): void {
  try {
    sessionStorage.removeItem(PENDING_AUTH_NEXT_KEY);
  } catch {
    // Ignore storage errors
  }
  try {
    localStorage.removeItem(PENDING_AUTH_NEXT_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Returns the canonical cafe detail route (/cafe/:slug) when authenticated,
 * or redirects guests to /login?next=/cafe/:slug so every cafe click enforces sign-in.
 */
export function getCafeDetailRoute(slugOrKey: string, authenticated?: boolean): string {
  const normalized = slugOrKey.startsWith('/cafe/')
    ? slugOrKey
    : slugOrKey.startsWith('/locations/')
    ? slugOrKey.replace(/^\/locations\//, '/cafe/')
    : `/cafe/${slugOrKey}`;
  if (!authenticated) {
    return `/login?next=${encodeURIComponent(normalized)}`;
  }
  return normalized;
}

/**
 * Extracts a clean verified starting price label (e.g., "From ₹15") for public cafe cards.
 */
export function getStartingPriceLabel(
  loc: Pick<
    LocationItem,
    'tea_price' | 'coffee_price' | 'price_range' | 'avg_cost_per_person'
  > &
    Partial<Pick<LocationItem, 'snacks_price' | 'meals_price' | 'menu_items' | 'menu_services' | 'popular_items'>>
): string {
  const lowestMenu = getCafeLowestVerifiedMenuPrice({
    menu_items: loc.menu_items ?? [],
    menu_services: loc.menu_services ?? [],
    popular_items: loc.popular_items ?? [],
    tea_price: loc.tea_price,
    coffee_price: loc.coffee_price,
    snacks_price: loc.snacks_price ?? '',
    meals_price: loc.meals_price ?? '',
  } as LocationItem);

  if (lowestMenu !== null) {
    return `From ₹${lowestMenu}`;
  }
  if (loc.avg_cost_per_person !== null && loc.avg_cost_per_person > 0) {
    return `Avg ₹${loc.avg_cost_per_person}`;
  }
  if (loc.price_range && loc.price_range.trim()) {
    return loc.price_range.trim();
  }
  return 'Price not available';
}

export function getPublicBudgetLabel(
  loc: Pick<LocationItem, 'avg_cost_per_person' | 'price_range'>
): string {
  if (loc.avg_cost_per_person !== null && loc.avg_cost_per_person > 0) {
    return `~₹${loc.avg_cost_per_person} avg`;
  }
  if (loc.price_range && loc.price_range.trim()) {
    return loc.price_range.trim();
  }
  return 'Price not available';
}

export function isRecentlyUpdatedCafe(
  loc: Pick<LocationItem, 'last_verified_date' | 'updated_at'>
): boolean {
  const now = Date.now();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  if (loc.last_verified_date) {
    const parsed = Date.parse(loc.last_verified_date);
    if (Number.isFinite(parsed) && parsed <= now && now - parsed <= thirtyDaysMs) {
      return true;
    }
  }
  if (typeof loc.updated_at === 'number' && loc.updated_at > 0 && loc.updated_at <= now) {
    return now - loc.updated_at <= thirtyDaysMs;
  }
  return false;
}

export const RECENT_SEARCHES_KEY = 'cafedesk_recent_searches_v1';

export function readRecentSearches(limit = 6): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, limit)
      : [];
  } catch {
    return [];
  }
}

export function writeRecentSearch(term: string, limit = 6): string[] {
  const clean = term.trim();
  if (typeof window === 'undefined' || clean.length < 2) return readRecentSearches(limit);
  try {
    const existing = readRecentSearches(12).filter(
      (item) => item.toLowerCase() !== clean.toLowerCase()
    );
    const next = [clean, ...existing].slice(0, limit);
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

export function clearRecentSearches(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Derives available workspace types for public cafe cards & cafe detail views.
 */
export function getWorkspaceTypesForCafe(
  loc: Pick<
    LocationItem,
    'laptop_friendly' | 'suitable_for_working' | 'suitable_for_studying' | 'comfortable_seating' | 'modes' | 'charging_sockets' | 'isLiveGooglePlace' | 'verified'
  >
): string[] {
  const types: string[] = [];
  if (loc.laptop_friendly || loc.suitable_for_working === 'yes' || loc.modes.includes('work')) {
    types.push('Laptop Desk');
  }
  if (loc.suitable_for_studying === 'yes' || loc.modes.includes('calm')) {
    types.push('Quiet Study');
  }
  if (loc.modes.includes('plan')) {
    types.push('Meeting Seats');
  }
  if (loc.modes.includes('budget')) {
    types.push('Budget Tables');
  }
  if (types.length === 0 && loc.comfortable_seating === 'yes') {
    types.push('Comfortable Seating');
  }
  if (types.length === 0 && (loc.isLiveGooglePlace || !loc.verified)) {
    return ['Workspace not verified'];
  }
  if (types.length === 0) {
    types.push('Cafe Seating');
  }
  return types.slice(0, 3);
}
