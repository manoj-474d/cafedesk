import { CAFES } from '../src/data/cafes.ts';
import { SITE_CONFIG } from '../src/config/constants.ts';
import { BENGALURU_REGIONS } from '../src/config/localities.ts';
import {
  DEFAULT_WORKER_SEO_KEYWORDS,
  DEFAULT_WORKER_SEO_REDIRECTS,
  fetchSupabaseKvMap,
  invalidateWorkerSeoCache,
  loadWorkerSeoDataContext,
  normalizeWorkerPath,
  runWorkerTechnicalSeoAudit,
} from './workerSeo.ts';
import type {
  LocationItem,
  NavigationItem,
  SeoKeywordMappingRecord,
  SeoPageOverrideRecord,
  SeoPageType,
  SeoRedirectRecord,
  SiteSettings,
} from '../src/types/cms.ts';

export interface AdminWorkerEnv {
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SESSION_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  ADMIN_BOOTSTRAP_USER?: string;
  ADMIN_BOOTSTRAP_PASSWORD?: string;
  ADMIN_EMAIL?: string;
  BACKEND_ORIGIN?: string;
  API_ORIGIN?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
}

interface AdminTokenPayload {
  sub: string;
  username: string;
  email: string;
  displayName: string;
  role: 'super_admin' | 'admin' | 'editor';
  csrfToken: string;
  twoFactorEnabled: boolean;
  tokenVersion: number;
  source: 'supabase' | 'env';
  exp: number;
}

interface AdminAccountRow {
  id: number;
  username: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: 'super_admin' | 'admin' | 'editor';
  two_factor_enabled: boolean;
  two_factor_secret: string;
  reset_token_hash: string | null;
  reset_token_expires_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  token_version: number;
}

export interface WorkerHelperBridge<TEnv extends AdminWorkerEnv = AdminWorkerEnv> {
  cleanStr: (val: unknown, maxLen?: number) => string;
  getSupabaseConfig: (env: TEnv) => {
    url: string;
    publishableKey: string;
    serviceRoleKey: string;
  };
  getSigningSecret: (env: TEnv) => string;
  jsonResponse: (
    req: Request,
    env: TEnv,
    body: unknown,
    status?: number,
    setCookies?: string[]
  ) => Response;
  parseCookies: (cookieHeader: string | null) => Record<string, string>;
  buildCookieHeader: (
    name: string,
    value: string,
    maxAgeSec: number,
    isHttps: boolean
  ) => string;
  signJsonToken: (secret: string, payload: unknown) => Promise<string>;
  verifyJsonToken: <T>(secret: string, token: string) => Promise<T | null>;
  supabaseServiceRest: (
    env: TEnv,
    path: string,
    init?: RequestInit
  ) => Promise<Response | null>;
  randomHex: (byteLen?: number) => string;
  timingSafeEqualStr: (a: string, b: string) => boolean;
}

const ADMIN_SESSION_COOKIE = 'cafedesk_admin_session';
const ADMIN_SESSION_TTL_SEC = 60 * 60 * 12; // 12 hours

const textEncoder = new TextEncoder();

// Edge instance rate-limit map (best-effort defense-in-depth per isolate)
const edgeRateBuckets = new Map<string, number[]>();

function pruneEdgeRateBuckets(now: number, maxWindowMs = 15 * 60 * 1000): void {
  if (edgeRateBuckets.size < 400) return;
  for (const [k, list] of edgeRateBuckets.entries()) {
    const fresh = list.filter((t) => now - t < maxWindowMs);
    if (fresh.length === 0) {
      edgeRateBuckets.delete(k);
    } else {
      edgeRateBuckets.set(k, fresh);
    }
  }
}

function checkEdgeRateLimit(
  key: string,
  maxAttempts: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  pruneEdgeRateBuckets(now, windowMs);
  const list = (edgeRateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= maxAttempts) {
    const oldest = list[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    edgeRateBuckets.set(key, list);
    return { allowed: false, retryAfterSec };
  }
  edgeRateBuckets.set(key, list);
  return { allowed: true, retryAfterSec: 0 };
}

function recordEdgeRateAttempt(key: string, windowMs: number): void {
  const now = Date.now();
  pruneEdgeRateBuckets(now, windowMs);
  const list = (edgeRateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  edgeRateBuckets.set(key, list);
}

function clearEdgeRateLimit(key: string): void {
  edgeRateBuckets.delete(key);
}

function getClientIpFromRequest(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function sha256HexWeb(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return bytesToHex(new Uint8Array(digest));
}

async function hashPasswordWeb(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: 100_000,
    },
    keyMaterial,
    256
  );
  return `pbkdf2:${bytesToHex(salt)}:${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPasswordWeb(
  password: string,
  storedHash: string,
  timingSafeEqualStr: (a: string, b: string) => boolean
): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const salt = hexToBytes(parts[1]);
  const expectedHex = parts[2];
  if (!salt || !expectedHex) return false;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: salt as BufferSource,
      iterations: 100_000,
    },
    keyMaterial,
    256
  );
  const actualHex = bytesToHex(new Uint8Array(bits));
  return timingSafeEqualStr(expectedHex.toLowerCase(), actualHex.toLowerCase());
}

function validatePasswordStrength(password: string): string | null {
  if (password.length < 10) return 'Password must be at least 10 characters long.';
  if (!/[A-Z]/.test(password)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Password must include at least one lowercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include at least one number.';
  return null;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

function base32Encode(buf: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

async function verifyTotpWeb(
  secret: string,
  token: string,
  timingSafeEqualStr: (a: string, b: string) => boolean
): Promise<boolean> {
  const clean = String(token || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return false;
  const keyBytes = base32Decode(secret);
  if (keyBytes.length === 0) return false;
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const nowSec = Math.floor(Date.now() / 1000 / 30);
  for (const offset of [-1, 0, 1]) {
    const counter = nowSec + offset;
    const buf = new ArrayBuffer(8);
    new DataView(buf).setBigInt64(0, BigInt(counter), false);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, buf));
    const dynOffset = sig[sig.length - 1] & 0x0f;
    const code =
      ((sig[dynOffset] & 0x7f) << 24) |
      ((sig[dynOffset + 1] & 0xff) << 16) |
      ((sig[dynOffset + 2] & 0xff) << 8) |
      (sig[dynOffset + 3] & 0xff);
    const expected = String(code % 1_000_000).padStart(6, '0');
    if (timingSafeEqualStr(expected, clean)) return true;
  }
  return false;
}

const DEV_MUTATION_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function isAllowedSameOriginForMutation(
  req: Request,
  env: AdminWorkerEnv & { ALLOW_DEV_ORIGINS?: string }
): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true; // Non-browser/direct same-origin requests without Origin header rely on CSRF token
  const parsedReq = new URL(req.url);
  const reqOrigin = parsedReq.origin;
  if (origin === reqOrigin) return true;
  const isLocalHost = parsedReq.hostname === 'localhost' || parsedReq.hostname === '127.0.0.1';
  const allowDevOrigins = isLocalHost || env.ALLOW_DEV_ORIGINS === 'true';
  const allowedList = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    origin === 'https://cafedesk.space' ||
    origin === 'https://www.cafedesk.space' ||
    (origin.startsWith('https://') && origin.endsWith('.cafedesk.space')) ||
    (allowDevOrigins && DEV_MUTATION_ORIGINS.has(origin)) ||
    allowedList.includes(origin)
  );
}

function validateSafeUpstreamOrigin(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const h = u.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h === '169.254.169.254' ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
    ) {
      return null;
    }
    return u.origin;
  } catch {
    return null;
  }
}

async function checkSupabaseAdminTable(
  env: AdminWorkerEnv,
  bridge: WorkerHelperBridge
): Promise<{
  available: boolean;
  accounts: AdminAccountRow[];
}> {
  const res = await bridge.supabaseServiceRest(
    env,
    'admin_accounts?select=id,username,email,display_name,password_hash,role,two_factor_enabled,two_factor_secret,reset_token_hash,reset_token_expires_at,failed_attempts,locked_until,token_version&order=id.asc'
  );
  if (!res || !res.ok) {
    return { available: false, accounts: [] };
  }
  const rows = (await res.json().catch(() => [])) as AdminAccountRow[];
  return { available: true, accounts: Array.isArray(rows) ? rows : [] };
}

async function recordWorkerActivity(
  env: AdminWorkerEnv,
  bridge: WorkerHelperBridge,
  actor: string,
  action: string,
  target = '',
  previousValue = '',
  newValue = ''
): Promise<void> {
  await bridge
    .supabaseServiceRest(env, 'admin_activity_logs', {
      method: 'POST',
      body: JSON.stringify({
        actor,
        action,
        target,
        previous_value: previousValue,
        new_value: newValue,
      }),
    })
    .catch(() => {});
}

function getEnvBootstrapAdmin(env: AdminWorkerEnv): {
  configured: boolean;
  username: string;
  password: string;
  email: string;
} {
  const username = (env.ADMIN_BOOTSTRAP_USER || '').trim();
  const password = (env.ADMIN_BOOTSTRAP_PASSWORD || '').trim();
  const email = (env.ADMIN_EMAIL || SITE_CONFIG.contactEmail || '').trim();
  return {
    configured: Boolean(username && password),
    username,
    password,
    email,
  };
}

async function resolveAuthenticatedWorkerAdmin(
  request: Request,
  env: AdminWorkerEnv,
  bridge: WorkerHelperBridge
): Promise<AdminTokenPayload | null> {
  const cookies = bridge.parseCookies(request.headers.get('cookie'));
  const token = cookies[ADMIN_SESSION_COOKIE];
  if (!token) return null;

  const payload = await bridge.verifyJsonToken<AdminTokenPayload>(
    bridge.getSigningSecret(env),
    token
  );
  if (!payload || !payload.username || !payload.exp || payload.exp <= Date.now()) {
    return null;
  }

  if (payload.source === 'supabase') {
    const res = await bridge.supabaseServiceRest(
      env,
      `admin_accounts?id=eq.${encodeURIComponent(payload.sub)}&select=id,token_version`
    );
    if (res?.ok) {
      const rows = (await res.json().catch(() => [])) as Array<{
        id: number;
        token_version?: number;
      }>;
      if (!rows[0] || Number(rows[0].token_version ?? 1) !== Number(payload.tokenVersion ?? 1)) {
        return null;
      }
    }
  }
  return payload;
}

function isFullAdminRole(role: AdminTokenPayload['role']): boolean {
  return role === 'super_admin' || role === 'admin';
}

export async function requireWorkerAdmin<TEnv extends AdminWorkerEnv>(
  request: Request,
  env: TEnv,
  rawBridge: WorkerHelperBridge<TEnv>
): Promise<{ ok: true; admin: AdminTokenPayload } | { ok: false; response: Response }> {
  const bridge = rawBridge as unknown as WorkerHelperBridge<AdminWorkerEnv>;
  const isHttps = new URL(request.url).protocol === 'https:';
  const admin = await resolveAuthenticatedWorkerAdmin(request, env, bridge);
  if (!admin) {
    return {
      ok: false,
      response: bridge.jsonResponse(
        request,
        env,
        { error: 'Authentication required.' },
        401,
        [bridge.buildCookieHeader(ADMIN_SESSION_COOKIE, '', 0, isHttps)]
      ),
    };
  }

  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    if (!isAllowedSameOriginForMutation(request, env)) {
      return {
        ok: false,
        response: bridge.jsonResponse(request, env, { error: 'Origin not allowed.' }, 403),
      };
    }
    const csrfHeader = request.headers.get('x-csrf-token') || '';
    if (!bridge.timingSafeEqualStr(admin.csrfToken, csrfHeader)) {
      return {
        ok: false,
        response: bridge.jsonResponse(request, env, { error: 'Invalid CSRF token.' }, 403),
      };
    }
  }

  return { ok: true, admin };
}

export function buildWorkerFallbackSettings(): SiteSettings {
  return {
    brand_name: 'CafeDesk',
    brand_tagline: 'Bengaluru Cafe Discovery Platform',
    logo_url: '/cafedesk-logo-192.webp',
    favicon_url: '/favicon-32x32.png',
    accent_color: '#EA580C',
    business_legal_name: 'CafeDesk · Bengaluru Cafe Discovery',
    business_city: 'Bengaluru',
    business_address: 'Bengaluru, Karnataka',
    footer_copyright: '© 2026 CafeDesk. Bengaluru cafe discovery for coffee, tea, study, and work.',
    analytics_id: '',
    contact_email: SITE_CONFIG.contactEmail,
    contact_phone: SITE_CONFIG.whatsappDisplay,
    whatsapp_number: SITE_CONFIG.whatsappNumber,
    whatsapp_display: SITE_CONFIG.whatsappDisplay,
    instagram_url: SITE_CONFIG.instagramUrl,
    instagram_handle: SITE_CONFIG.instagramHandle,
    twitter_url: 'https://x.com/cafedesk_space',
    linkedin_url: 'https://linkedin.com/company/cafedesk',
    hero_kicker: 'Bengaluru · Mobile-First Cafe Discovery',
    hero_tagline: 'Find Your Perfect Cafe.',
    hero_subtitle:
      'Discover the best places to study, work, relax and enjoy coffee around Bengaluru.',
    hero_image_url: '/src/assets/images/hero_cafedesk_interior_1794976059561.jpg',
    hero_bg_image_url: '/src/assets/images/hero_cafedesk_interior_1794976059561.jpg',
    hero_cta_primary_label: 'Explore Cafes',
    hero_cta_primary_link: '/discover',
    hero_cta_secondary_label: 'Find Near Me',
    hero_cta_secondary_link: '/discover?nearby=1',
    hero_cta_tertiary_label: 'Explore Map',
    hero_cta_tertiary_link: '/discover?view=map',
    homepage_sections: [
      { key: 'hero', label: 'Hero, Quick Search & Filter Chips', visible: true, order: 1 },
      { key: 'announcements', label: 'Discovery Highlights Strip', visible: true, order: 2 },
      { key: 'locations', label: 'Bengaluru Interactive Map & Cafe Grid', visible: true, order: 3 },
      { key: 'experience', label: 'Coffee, Culinary & Craft Gallery', visible: true, order: 4 },
      { key: 'services', label: 'Work, Study & Budget Discovery Features', visible: true, order: 5 },
      { key: 'offers', label: 'Browse by Mood & Budget Brackets', visible: true, order: 6 },
      { key: 'testimonials', label: 'Community Stories', visible: true, order: 7 },
      { key: 'contact_cta', label: 'Community Updates & Submit a Cafe CTA', visible: true, order: 8 },
    ],
    banner_enabled: true,
    banner_text: 'Discover Bengaluru cafes by budget (₹50–₹500+), Wi-Fi, sockets, food & live distance.',
    banner_cta_label: 'Open Cafe Map',
    banner_link: '/discover?view=map',
    announcements: [],
    about_heading: 'Built for people who choose a cafe by its coffee, budget, and focus.',
    about_lead:
      'Cafe Desk began in Bengaluru with a simple goal: help students, freelancers, and remote workers discover nearby cafes using practical details that standard food apps miss.',
    about_story: '',
    about_image_url: '/src/assets/images/editorial_team_meeting_1794976060148.jpg',
    services_heading: 'Everything you check before visiting or bringing your laptop.',
    services_subtitle:
      'Whether you need affordable tea and coffee under ₹200, reachable wall sockets for a workday, or nearby cafes in your neighborhood.',
    services_image_url: '/src/assets/images/editorial_workspace_lounge_1794976060874.jpg',
    services_items: [],
    facilities_items: [],
    faqs_items: [],
    contact_heading: 'Questions, cafe suggestions, or data updates.',
    contact_subtitle:
      'Share feedback, suggest a great Bengaluru cafe, or reach our editorial team via email or WhatsApp.',
    contact_hours: 'Mon – Sun · 9:00 AM to 8:00 PM IST',
    contact_map_url: 'https://maps.google.com/?q=Bengaluru',
    editorial_gallery: [],
    seo_home_title: 'CafeDesk – Find Affordable & Laptop-Friendly Cafes in Bengaluru',
    seo_home_description:
      'Discover the best affordable cafes in Bengaluru with CafeDesk. Find cafes with Wi-Fi, charging sockets, laptop-friendly spaces, food, beverages and directions.',
    seo_locations_title: 'Discover Best Cafes in Bengaluru – Directory & Map | CafeDesk',
    seo_locations_description:
      'Browse verified Bengaluru cafes, coffee shops, tea counters, and bakeries by neighbourhood, budget (₹50–₹500+), Wi-Fi availability, and live distance.',
    seo_about_title: 'About CafeDesk & Discovery Standards',
    seo_about_description:
      'Learn how CafeDesk helps Bengaluru students and remote workers find reliable cafes.',
    seo_contact_title: 'Contact & Cafe Updates – CafeDesk',
    seo_contact_description: 'Reach the CafeDesk team or suggest cafe updates in Bengaluru.',
    seo_og_image: '/cafedesk-bengaluru-cafe-discovery.webp',
    seo_allow_indexing: true,
    google_site_verification: '',
    currency_code: 'INR',
    currency_symbol: '₹',
    bookings_enabled: false,
    booking_lead_hours: 2,
    booking_max_guests: 8,
    booking_policy_note: 'CafeDesk is a pure cafe discovery platform and does not offer seat reservations.',
    notify_new_booking: false,
    notify_new_customer: true,
    notify_new_payment: true,
    notify_new_suggestion: true,
    notification_email: '',
    cafe_of_the_week: {
      enabled: true,
      cafe_id: 'third-wave-indiranagar',
      cafe_slug: 'third-wave-indiranagar',
      headline_reason:
        'Consistent high-speed Wi-Fi, wall plugs across study tables, and calm weekday mornings in Indiranagar.',
      highlights: ['Wi-Fi Available', 'Charging Sockets', 'Study & Laptop Friendly'],
      updated_at: 0,
    },
    referral_policy: {
      enabled: true,
      referrer_points: 50,
      referee_points: 25,
      headline: 'Invite friends to CafeDesk Bengaluru',
      description:
        'Share your referral link with classmates or teammates. Earn +50 Explorer Points when they join, and they get +25 bonus points.',
    },
  };
}

function buildDefaultWorkerLocations(): LocationItem[] {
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
    charging_sockets: c.sockets_count || c.sockets_claimed ? 'yes' : 'unknown',
    comfortable_seating: c.laptop_friendly ? 'yes' : 'unknown',
    suitable_for_studying: c.modes.includes('calm') ? 'yes' : 'unknown',
    suitable_for_working: c.modes.includes('work') || c.laptop_friendly ? 'yes' : 'unknown',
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
    updated_at: Date.now(),
    access: {
      hasAccess: false,
      viewerState: 'guest',
      cafeRule: 'inherit',
      allowedPlanIds: [],
      unlockedSections: {
        wifi_details: false,
        power_sockets: false,
        workspace_details: false,
        food_menu: true,
        menu_pricing: true,
        amenities: false,
        subscriber_benefits: false,
        booking: false,
      },
      lockedSections: [
        'wifi_details',
        'power_sockets',
        'workspace_details',
        'amenities',
        'subscriber_benefits',
        'booking',
      ],
      lockReason: 'guest',
    },
  }));
}

let isolateBootstrapCache: { payload: Record<string, unknown>; loadedAt: number } | null = null;
const BOOTSTRAP_CACHE_TTL_MS = 45 * 1000;

async function getCmsKvValue<T>(
  env: AdminWorkerEnv,
  bridge: WorkerHelperBridge,
  key: string,
  fallback: T
): Promise<T> {
  const { url, publishableKey, serviceRoleKey } = bridge.getSupabaseConfig(env);
  const authKey = serviceRoleKey || publishableKey;
  if (!url || !authKey) return fallback;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(
      `${url}/rest/v1/cms_kv?key=eq.${encodeURIComponent(key)}&select=value`,
      {
        signal: controller.signal,
        headers: {
          apikey: authKey,
          Authorization: `Bearer ${authKey}`,
          Accept: 'application/json',
        },
      }
    );
    if (!res.ok) return fallback;
    const rows = (await res.json().catch(() => [])) as Array<{ value?: T }>;
    if (rows[0] && rows[0].value !== undefined && rows[0].value !== null) {
      return rows[0].value;
    }
    return fallback;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

async function setCmsKvValue(
  env: AdminWorkerEnv,
  bridge: WorkerHelperBridge,
  key: string,
  value: unknown
): Promise<boolean> {
  const res = await bridge.supabaseServiceRest(env, 'cms_kv?on_conflict=key', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({
      key,
      value,
      updated_at: new Date().toISOString(),
    }),
  });
  if (res?.ok) {
    isolateBootstrapCache = null;
  }
  return Boolean(res?.ok);
}

function sanitizeWorkerLink(raw: unknown, allowRelative = true, maxLen = 500): string {
  const s = String(raw ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
  if (!s) return '';
  if (allowRelative && s.startsWith('/') && !s.startsWith('//')) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore unsafe URL
  }
  return '';
}

function sanitizeWorkerSettingsPatch(
  defaults: SiteSettings,
  existing: Partial<SiteSettings>,
  body: Record<string, unknown>,
  cleanStr: (val: unknown, maxLen?: number) => string
): SiteSettings {
  const next: SiteSettings = {
    ...defaults,
    ...existing,
    bookings_enabled: false,
    notify_new_booking: false,
  };

  const strKeys: Array<[keyof SiteSettings, number]> = [
    ['brand_name', 120],
    ['brand_tagline', 220],
    ['accent_color', 24],
    ['business_legal_name', 160],
    ['business_city', 80],
    ['business_address', 240],
    ['footer_copyright', 240],
    ['analytics_id', 80],
    ['contact_email', 160],
    ['contact_phone', 40],
    ['whatsapp_number', 40],
    ['whatsapp_display', 40],
    ['instagram_handle', 80],
    ['hero_kicker', 140],
    ['hero_tagline', 200],
    ['hero_subtitle', 400],
    ['hero_cta_primary_label', 60],
    ['hero_cta_secondary_label', 60],
    ['hero_cta_tertiary_label', 60],
    ['banner_text', 260],
    ['banner_cta_label', 60],
    ['banner_start_at', 40],
    ['banner_end_at', 40],
    ['cafe_of_the_day_slug', 120],
    ['pricing_headline', 200],
    ['pricing_subtitle', 320],
    ['about_heading', 240],
    ['about_lead', 600],
    ['about_story', 2400],
    ['services_heading', 240],
    ['services_subtitle', 500],
    ['contact_heading', 200],
    ['contact_subtitle', 400],
    ['contact_hours', 120],
    ['seo_home_title', 180],
    ['seo_home_description', 340],
    ['seo_locations_title', 180],
    ['seo_locations_description', 340],
    ['seo_about_title', 180],
    ['seo_about_description', 340],
    ['seo_contact_title', 180],
    ['seo_contact_description', 340],
    ['google_site_verification', 120],
    ['currency_code', 10],
    ['currency_symbol', 8],
    ['booking_policy_note', 400],
    ['notification_email', 160],
  ];

  for (const [k, maxLen] of strKeys) {
    if (body[k] !== undefined) {
      (next as unknown as Record<string, unknown>)[k] = cleanStr(body[k], maxLen);
    }
  }

  const urlKeys: Array<[keyof SiteSettings, boolean]> = [
    ['logo_url', true],
    ['favicon_url', true],
    ['instagram_url', false],
    ['twitter_url', false],
    ['linkedin_url', false],
    ['hero_image_url', true],
    ['hero_bg_image_url', true],
    ['hero_cta_primary_link', true],
    ['hero_cta_secondary_link', true],
    ['hero_cta_tertiary_link', true],
    ['banner_link', true],
    ['about_image_url', true],
    ['services_image_url', true],
    ['contact_map_url', false],
    ['seo_og_image', true],
  ];

  for (const [k, allowRel] of urlKeys) {
    if (body[k] !== undefined) {
      const cleaned = sanitizeWorkerLink(body[k], allowRel);
      if (cleaned || body[k] === '') {
        (next as unknown as Record<string, unknown>)[k] = cleaned;
      }
    }
  }

  const boolKeys: Array<keyof SiteSettings> = [
    'banner_enabled',
    'seo_allow_indexing',
    'notify_new_customer',
    'notify_new_payment',
    'notify_new_suggestion',
  ];
  for (const k of boolKeys) {
    if (body[k] !== undefined) {
      (next as unknown as Record<string, unknown>)[k] = Boolean(body[k]);
    }
  }

  if (Array.isArray(body.homepage_sections)) {
    const validKeys = new Set(defaults.homepage_sections.map((s) => s.key));
    next.homepage_sections = body.homepage_sections
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && validKeys.has(String((s as Record<string, unknown>).key) as never)))
      .slice(0, 12)
      .map((s, idx) => ({
        key: String(s.key) as SiteSettings['homepage_sections'][number]['key'],
        label: cleanStr(s.label, 80) || String(s.key),
        visible: s.visible !== false,
        order: Number.isFinite(Number(s.order)) ? Number(s.order) : idx + 1,
      }));
  }

  if (Array.isArray(body.announcements)) {
    next.announcements = body.announcements
      .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
      .slice(0, 15)
      .map((a, idx) => ({
        id: cleanStr(a.id, 60) || `ann-${idx + 1}`,
        title: cleanStr(a.title, 120),
        detail: cleanStr(a.detail, 300),
        badge: cleanStr(a.badge, 40),
        link: sanitizeWorkerLink(a.link, true) || '/discover',
        active: a.active !== false,
      }));
  }

  if (body.access_control && typeof body.access_control === 'object') {
    const ac = body.access_control as Record<string, unknown>;
    const curAc = next.access_control;
    const rawSections = (ac.sections && typeof ac.sections === 'object' ? ac.sections : {}) as Record<string, unknown>;
    next.access_control = {
      default_rule: ac.default_rule === 'free_public' ? 'free_public' : 'subscription_required',
      sections: {
        wifi_details: rawSections.wifi_details === 'public' ? 'public' : (curAc?.sections.wifi_details ?? 'subscription'),
        power_sockets: rawSections.power_sockets === 'public' ? 'public' : (curAc?.sections.power_sockets ?? 'subscription'),
        workspace_details: rawSections.workspace_details === 'public' ? 'public' : (curAc?.sections.workspace_details ?? 'subscription'),
        food_menu: rawSections.food_menu === 'subscription' ? 'subscription' : 'public',
        menu_pricing: rawSections.menu_pricing === 'public' ? 'public' : (curAc?.sections.menu_pricing ?? 'subscription'),
        amenities: rawSections.amenities === 'public' ? 'public' : (curAc?.sections.amenities ?? 'subscription'),
        subscriber_benefits: rawSections.subscriber_benefits === 'public' ? 'public' : (curAc?.sections.subscriber_benefits ?? 'subscription'),
        booking: 'subscription',
      },
      free_cafe_preview_note: cleanStr(ac.free_cafe_preview_note, 300) || curAc?.free_cafe_preview_note || '',
    };
  }

  if (body.referral_policy && typeof body.referral_policy === 'object') {
    const rp = body.referral_policy as Record<string, unknown>;
    next.referral_policy = {
      enabled: rp.enabled !== false,
      referrer_points: Math.min(500, Math.max(0, Math.round(Number(rp.referrer_points ?? 50)))),
      referee_points: Math.min(500, Math.max(0, Math.round(Number(rp.referee_points ?? 25)))),
      headline: cleanStr(rp.headline, 140) || 'Invite friends to CafeDesk Bengaluru',
      description: cleanStr(rp.description, 320),
    };
  }

  next.bookings_enabled = false;
  next.notify_new_booking = false;
  return next;
}

function sanitizeWorkerCafePayload(
  base: LocationItem,
  body: Record<string, unknown>,
  idOverride: string,
  cleanStr: (val: unknown, maxLen?: number) => string
): LocationItem {
  const amenity = (val: unknown, fallback: LocationItem['wifi_available']): LocationItem['wifi_available'] =>
    val === 'yes' || val === 'no' || val === 'unknown' ? val : fallback;

  const sanitizePhotos = (arr: unknown, limit = 12): string[] | undefined =>
    Array.isArray(arr)
      ? arr
          .slice(0, limit)
          .map((u) => sanitizeWorkerLink(u, true, 600))
          .filter(Boolean)
      : undefined;

  const sanitizeStrArr = (arr: unknown, maxLen = 80, limit = 20): string[] | undefined =>
    Array.isArray(arr)
      ? arr
          .slice(0, limit)
          .map((x) => cleanStr(x, maxLen))
          .filter(Boolean)
      : undefined;

  const next: LocationItem = {
    ...base,
    id: idOverride,
    slug: cleanStr(body.slug, 80) || base.slug || idOverride,
    updated_at: Date.now(),
  };

  if (body.name !== undefined) next.name = cleanStr(body.name, 140) || next.name;
  if (body.category !== undefined) next.category = cleanStr(body.category, 60);
  if (body.city !== undefined) next.city = cleanStr(body.city, 80) || 'Bengaluru';
  if (body.area !== undefined) next.area = cleanStr(body.area, 120) || 'Bengaluru';
  if (body.address !== undefined) next.address = cleanStr(body.address, 260);
  if (body.phone !== undefined) next.phone = cleanStr(body.phone, 40);
  if (body.map_link !== undefined) next.map_link = sanitizeWorkerLink(body.map_link, false, 600) || next.map_link;
  if (body.website_url !== undefined) next.website_url = sanitizeWorkerLink(body.website_url, false, 400);
  if (body.menu_url !== undefined) next.menu_url = sanitizeWorkerLink(body.menu_url, false, 400);
  if (body.instagram_url !== undefined) next.instagram_url = sanitizeWorkerLink(body.instagram_url, false, 400);
  if (body.other_social_links !== undefined) next.other_social_links = cleanStr(body.other_social_links, 400);
  if (body.place_id !== undefined) next.place_id = cleanStr(body.place_id, 140);
  if (body.lat !== undefined) next.lat = body.lat === null ? null : (Number.isFinite(Number(body.lat)) ? Number(body.lat) : next.lat);
  if (body.lng !== undefined) next.lng = body.lng === null ? null : (Number.isFinite(Number(body.lng)) ? Number(body.lng) : next.lng);
  if (body.timings !== undefined) next.timings = cleanStr(body.timings, 160);
  if (body.description !== undefined) next.description = cleanStr(body.description, 1600);

  const photos = sanitizePhotos(body.photos);
  if (photos !== undefined) next.photos = photos;
  const intPhotos = sanitizePhotos(body.interior_photos);
  if (intPhotos !== undefined) next.interior_photos = intPhotos;
  const extPhotos = sanitizePhotos(body.exterior_photos);
  if (extPhotos !== undefined) next.exterior_photos = extPhotos;
  if (body.photos_approved !== undefined) next.photos_approved = Boolean(body.photos_approved);

  next.wifi_available = amenity(body.wifi_available, next.wifi_available);
  if (body.wifi_mbps !== undefined) next.wifi_mbps = body.wifi_mbps === null ? null : Math.max(0, Math.min(10000, Math.round(Number(body.wifi_mbps) || 0)));
  if (body.wifi_password !== undefined) next.wifi_password = cleanStr(body.wifi_password, 120);
  next.charging_sockets = amenity(body.charging_sockets, next.charging_sockets);
  if (body.sockets_count !== undefined) next.sockets_count = body.sockets_count === null ? null : Math.max(0, Math.min(500, Math.round(Number(body.sockets_count) || 0)));
  if (body.sockets_claimed !== undefined) next.sockets_claimed = Boolean(body.sockets_claimed);
  next.comfortable_seating = amenity(body.comfortable_seating, next.comfortable_seating);
  if (body.seating_info !== undefined) next.seating_info = cleanStr(body.seating_info, 260);
  if (body.ambience !== undefined) next.ambience = cleanStr(body.ambience, 260);
  if (body.outdoor_seating !== undefined) next.outdoor_seating = amenity(body.outdoor_seating, 'unknown');
  if (body.family_friendly !== undefined) next.family_friendly = amenity(body.family_friendly, 'unknown');
  next.suitable_for_studying = amenity(body.suitable_for_studying, next.suitable_for_studying);
  next.suitable_for_working = amenity(body.suitable_for_working, next.suitable_for_working);
  if (body.noise_level !== undefined) {
    const nl = Number(body.noise_level);
    next.noise_level = nl >= 1 && nl <= 5 ? (Math.round(nl) as 1 | 2 | 3 | 4 | 5) : null;
  }
  if (body.avg_cost_per_person !== undefined) {
    next.avg_cost_per_person = body.avg_cost_per_person === null ? null : Math.max(0, Math.min(50000, Math.round(Number(body.avg_cost_per_person) || 0)));
  }
  if (body.price_range !== undefined) next.price_range = cleanStr(body.price_range, 60);
  if (body.coffee_price !== undefined) next.coffee_price = body.coffee_price === null ? null : cleanStr(body.coffee_price, 60);
  if (body.tea_price !== undefined) next.tea_price = body.tea_price === null ? null : cleanStr(body.tea_price, 60);
  if (body.snacks_price !== undefined) next.snacks_price = body.snacks_price === null ? null : cleanStr(body.snacks_price, 60);
  if (body.desserts_price !== undefined) next.desserts_price = body.desserts_price === null ? null : cleanStr(body.desserts_price, 60);
  if (body.meals_price !== undefined) next.meals_price = body.meals_price === null ? null : cleanStr(body.meals_price, 60);

  const popular = sanitizeStrArr(body.popular_items, 100, 30);
  if (popular !== undefined) next.popular_items = popular;
  const facilities = sanitizeStrArr(body.facilities, 80, 25);
  if (facilities !== undefined) next.facilities = facilities;
  const offers = sanitizeStrArr(body.offers, 140, 15);
  if (offers !== undefined) next.offers = offers;
  const subBenefits = sanitizeStrArr(body.subscriber_benefits, 140, 15);
  if (subBenefits !== undefined) next.subscriber_benefits = subBenefits;
  const bestFor = sanitizeStrArr(body.best_for, 80, 15);
  if (bestFor !== undefined) next.best_for = bestFor;
  const claims = sanitizeStrArr(body.claims, 180, 15);
  if (claims !== undefined) next.claims = claims;

  if (Array.isArray(body.menu_services)) {
    next.menu_services = body.menu_services
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .slice(0, 60)
      .map((m) => ({
        name: cleanStr(m.name, 100),
        price: cleanStr(m.price, 40),
        category: cleanStr(m.category, 60),
        description: cleanStr(m.description, 220),
      }))
      .filter((m) => m.name);
  }

  if (body.verdict !== undefined) next.verdict = cleanStr(body.verdict, 320);
  if (body.avoid_if !== undefined) next.avoid_if = body.avoid_if === null ? null : cleanStr(body.avoid_if, 240);
  if (body.student_discount !== undefined) next.student_discount = body.student_discount === null ? null : cleanStr(body.student_discount, 160);
  if (body.verified !== undefined) next.verified = Boolean(body.verified);
  if (body.wifi_verified !== undefined) next.wifi_verified = Boolean(body.wifi_verified);
  if (body.sockets_verified !== undefined) next.sockets_verified = Boolean(body.sockets_verified);
  if (body.featured !== undefined) next.featured = Boolean(body.featured);
  if (body.published !== undefined) next.published = Boolean(body.published);
  if (body.laptop_friendly !== undefined) next.laptop_friendly = Boolean(body.laptop_friendly);
  if (body.display_order !== undefined && Number.isFinite(Number(body.display_order))) {
    next.display_order = Math.round(Number(body.display_order));
  }
  if (body.source_name !== undefined) next.source_name = cleanStr(body.source_name, 120);
  if (body.source_url !== undefined) next.source_url = sanitizeWorkerLink(body.source_url, false, 400);

  return next;
}

export async function getWorkerCatalogAndSettings<TEnv extends AdminWorkerEnv>(
  env: TEnv,
  rawBridge: WorkerHelperBridge<TEnv>
): Promise<{ locations: LocationItem[]; settings: SiteSettings }> {
  const bridge = rawBridge as unknown as WorkerHelperBridge<AdminWorkerEnv>;
  const { url: sbUrl, publishableKey, serviceRoleKey } = bridge.getSupabaseConfig(env);
  const kv = await fetchSupabaseKvMap(sbUrl, serviceRoleKey || publishableKey, [
    'site_settings',
    'cafes_catalog',
  ]);
  const defaults = buildWorkerFallbackSettings();
  const storedSettings = (kv.get('site_settings') as Partial<SiteSettings> | undefined) || {};
  const settings: SiteSettings = { ...defaults, ...storedSettings, bookings_enabled: false, notify_new_booking: false };
  const storedLocations = (kv.get('cafes_catalog') as LocationItem[] | undefined) || null;
  const locations =
    Array.isArray(storedLocations) && storedLocations.length > 0
      ? storedLocations
      : buildDefaultWorkerLocations();
  return { locations, settings };
}

async function sendRecoveryCodeEmailIfConfigured(
  env: AdminWorkerEnv,
  toEmail: string,
  username: string,
  recoveryCode: string
): Promise<boolean> {
  const resendKey = (env.RESEND_API_KEY || '').trim();
  const fromEmail = (env.RESEND_FROM_EMAIL || 'CafeDesk Security <no-reply@cafedesk.space>').trim();
  if (!resendKey || !toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) return false;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        subject: 'CafeDesk Owner Password Recovery Code',
        text: [
          `Hello ${username},`,
          '',
          `Your single-use CafeDesk owner password recovery code (valid for 15 minutes) is:`,
          '',
          `    ${recoveryCode}`,
          '',
          'If you did not request this reset, you can safely ignore this message.',
        ].join('\n'),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function handleWorkerAdminAndBootstrapRoutes<TEnv extends AdminWorkerEnv>(
  request: Request,
  env: TEnv,
  rawBridge: WorkerHelperBridge<TEnv>
): Promise<Response | null> {
  const bridge = rawBridge as unknown as WorkerHelperBridge<AdminWorkerEnv>;
  const url = new URL(request.url);
  const pathname = url.pathname;
  const isHttps = url.protocol === 'https:';

  // Optional upstream Node proxy when BACKEND_ORIGIN / API_ORIGIN is explicitly configured
  const upstreamOrigin = validateSafeUpstreamOrigin(env.BACKEND_ORIGIN || env.API_ORIGIN);
  if (
    upstreamOrigin &&
    (pathname.startsWith('/api/admin/') ||
      pathname === '/api/public/bootstrap' ||
      pathname.startsWith('/api/cafes/'))
  ) {
    const targetUrl = `${upstreamOrigin}${pathname}${url.search}`;
    const fwdHeaders = new Headers();
    for (const hName of [
      'content-type',
      'accept',
      'cookie',
      'authorization',
      'x-csrf-token',
      'x-cafedesk-session',
    ]) {
      const val = request.headers.get(hName);
      if (val) fwdHeaders.set(hName, val);
    }
    const init: RequestInit = {
      method: request.method,
      headers: fwdHeaders,
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = await request.arrayBuffer();
    }
    const upstreamRes = await fetch(targetUrl, init);
    const outHeaders = new Headers(upstreamRes.headers);
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: outHeaders,
    });
  }

  // Public CMS bootstrap in Worker mode
  if (pathname === '/api/public/bootstrap' && request.method === 'GET') {
    const currentAdmin = await resolveAuthenticatedWorkerAdmin(request, env, bridge);
    const now = Date.now();
    if (!currentAdmin && isolateBootstrapCache && now - isolateBootstrapCache.loadedAt < BOOTSTRAP_CACHE_TTL_MS) {
      const cachedRes = bridge.jsonResponse(request, env, isolateBootstrapCache.payload);
      cachedRes.headers.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=180');
      return cachedRes;
    }

    const { url: sbUrl, publishableKey, serviceRoleKey } = bridge.getSupabaseConfig(env);
    const kv = await fetchSupabaseKvMap(sbUrl, serviceRoleKey || publishableKey, [
      'site_settings',
      'navigation_items',
      'cafes_catalog',
    ]);

    const defaultSettings = buildWorkerFallbackSettings();
    const storedSettings = (kv.get('site_settings') as Partial<SiteSettings> | undefined) || {};
    const mergedSettings: SiteSettings = { ...defaultSettings, ...storedSettings, bookings_enabled: false, notify_new_booking: false };
    if (
      mergedSettings.hero_tagline === 'Find Your Perfect Cafe in Bengaluru.' ||
      mergedSettings.hero_tagline === 'Find Your Perfect Cafe. Work, Study & Relax.' ||
      mergedSettings.hero_tagline === 'Find Your Perfect Workspace.'
    ) {
      mergedSettings.hero_tagline = defaultSettings.hero_tagline;
    }
    if (
      mergedSettings.hero_subtitle ===
        'Discover cafes to work, study, meet and relax.' ||
      mergedSettings.hero_subtitle ===
        'Discover affordable, laptop-friendly cafes around Bengaluru.' ||
      mergedSettings.hero_subtitle?.startsWith('Discover hidden gems')
    ) {
      mergedSettings.hero_subtitle = defaultSettings.hero_subtitle;
    }
    if (
      !mergedSettings.brand_name ||
      mergedSettings.brand_name === 'Cafe Desk'
    ) {
      mergedSettings.brand_name = defaultSettings.brand_name;
    }
    if (!mergedSettings.logo_url) {
      mergedSettings.logo_url = defaultSettings.logo_url;
    }
    if (!mergedSettings.favicon_url) {
      mergedSettings.favicon_url = defaultSettings.favicon_url;
    }
    if (
      !mergedSettings.seo_og_image ||
      mergedSettings.seo_og_image.includes('hero_cafedesk_interior')
    ) {
      mergedSettings.seo_og_image = defaultSettings.seo_og_image;
    }
    if (
      mergedSettings.seo_home_title === 'Cafe Desk – Find Your Perfect Cafe in Bengaluru' ||
      mergedSettings.seo_home_title === 'CafeDesk – Find your desk, find your cafe in Bengaluru' ||
      mergedSettings.seo_home_title === 'CafeDesk – Discover Best Cafes in Bengaluru | Affordable Cafes Near You' ||
      mergedSettings.seo_home_title === 'CafeDesk – Best Cafes in Bengaluru | Affordable Cafes Near You' ||
      mergedSettings.seo_home_title === 'CafeDesk – Best Cafes, Study Places & Wi-Fi Cafes in Bengaluru'
    ) {
      mergedSettings.seo_home_title = defaultSettings.seo_home_title;
    }
    if (
      mergedSettings.seo_home_description ===
        'Discover nearby Bengaluru cafes for coffee, tea, studying, casual meetings, and remote working.' ||
      mergedSettings.seo_home_description ===
        'Verified work and study-friendly cafes in Bengaluru with real WiFi speeds, plug points, noise levels, and cost details.' ||
      mergedSettings.seo_home_description ===
        'Discover cafes in Bengaluru with CafeDesk. Explore affordable cafes, coffee shops, tea spots, menus, laptop-friendly spaces, Wi-Fi facilities and nearby places.' ||
      mergedSettings.seo_home_description ===
        'Discover the best cafes in Bengaluru with CafeDesk. Find affordable cafes, coffee shops, budget-friendly places, Wi-Fi cafes, laptop-friendly spaces and great places to hang out near you.' ||
      mergedSettings.seo_home_description ===
        'Find affordable cafes, study places, laptop-friendly cafes and Wi-Fi cafes in Bengaluru. Explore cafe facilities, charging sockets, menus and nearby locations with CafeDesk.'
    ) {
      mergedSettings.seo_home_description = defaultSettings.seo_home_description;
    }
    if (mergedSettings.hero_cta_primary_link === '/locations') {
      mergedSettings.hero_cta_primary_link = '/discover';
    }
    if (mergedSettings.hero_cta_secondary_link === '/locations?nearby=1') {
      mergedSettings.hero_cta_secondary_link = '/discover?nearby=1';
    }
    if (mergedSettings.hero_cta_tertiary_link === '/locations?view=map') {
      mergedSettings.hero_cta_tertiary_link = '/discover?view=map';
    }
    if (mergedSettings.banner_link === '/locations?view=map') {
      mergedSettings.banner_link = '/discover?view=map';
    }

    const storedNav = (kv.get('navigation_items') as NavigationItem[] | undefined) || null;
    const defaultNav: NavigationItem[] = [
      { id: 1, location: 'header', label: 'Explore Cafes', url: '/discover', sort_order: 1, visible: true, is_external: false },
      { id: 2, location: 'header', label: 'Cafe Finder', url: '/finder', sort_order: 2, visible: true, is_external: false },
      { id: 3, location: 'header', label: 'Cafe Map', url: '/discover?view=map', sort_order: 3, visible: true, is_external: false },
      { id: 4, location: 'header', label: 'Pricing', url: '/pricing', sort_order: 4, visible: true, is_external: false },
      { id: 5, location: 'header', label: 'About', url: '/about', sort_order: 5, visible: true, is_external: false },
      { id: 6, location: 'header', label: 'Contact', url: '/contact', sort_order: 6, visible: true, is_external: false },
    ];
    const normalizedNav =
      Array.isArray(storedNav) && storedNav.length > 0
        ? storedNav.map((n) => ({
            ...n,
            url:
              n.url === '/locations'
                ? '/discover'
                : n.url === '/locations?view=map'
                ? '/discover?view=map'
                : n.url,
          }))
        : defaultNav;

    const storedLocations = (kv.get('cafes_catalog') as LocationItem[] | undefined) || null;
    const rawLocations =
      Array.isArray(storedLocations) && storedLocations.length > 0
        ? storedLocations
        : buildDefaultWorkerLocations();

    const stripItemPrice = (text: string): string =>
      String(text || '')
        .replace(/\s*\([^)]*(?:₹|Rs\.?)[^)]*\)/gi, '')
        .replace(/\s*(?:from|under|at|approx\.?)?\s*₹\s*\d+(?:\s*[–-]\s*₹?\s*\d+)?/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();

    const publicLocations = currentAdmin
      ? rawLocations
      : rawLocations
          .filter((loc) => loc.published !== false)
          .map((cafe) => {
            const copy: LocationItem = {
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
              popular_items: (cafe.popular_items || []).map(stripItemPrice).filter(Boolean),
              menu_services: [],
              menu_items: [],
              menu_url: '',
              coffee_price: null,
              tea_price: null,
              snacks_price: null,
              desserts_price: null,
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
            delete copy.access_rule;
            delete copy.allowed_plan_ids;
            delete copy.locked_sections_override;
            return copy;
          });

    const responsePayload = {
      locations: publicLocations,
      settings: mergedSettings,
      navigation: normalizedNav,
      testimonials: [],
      media: [],
    };
    if (!currentAdmin) {
      isolateBootstrapCache = { payload: responsePayload, loadedAt: now };
    }
    const res = bridge.jsonResponse(request, env, responsePayload);
    if (!currentAdmin) {
      res.headers.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=180');
    }
    return res;
  }

  if (!pathname.startsWith('/api/admin/')) {
    return null;
  }

  // 1. GET /api/admin/status
  if (pathname === '/api/admin/status' && request.method === 'GET') {
    const envBootstrap = getEnvBootstrapAdmin(env);
    const { available: sbAvailable, accounts } = await checkSupabaseAdminTable(env, bridge);
    const setupRequired = sbAvailable && accounts.length === 0 && !envBootstrap.configured;

    const currentAdmin = await resolveAuthenticatedWorkerAdmin(request, env, bridge);
    if (!currentAdmin) {
      return bridge.jsonResponse(request, env, {
        setupRequired,
        authenticated: false,
      });
    }

    return bridge.jsonResponse(request, env, {
      setupRequired: false,
      authenticated: true,
      admin: {
        username: currentAdmin.username,
        email: currentAdmin.email,
        displayName: currentAdmin.displayName,
        role: currentAdmin.role,
        csrfToken: currentAdmin.csrfToken,
        expiresAt: currentAdmin.exp,
        twoFactorEnabled: currentAdmin.twoFactorEnabled,
      },
    });
  }

  // 2. POST /api/admin/setup (one-time initial owner claim when no admin exists)
  if (pathname === '/api/admin/setup' && request.method === 'POST') {
    const ip = getClientIpFromRequest(request);
    const setupRl = checkEdgeRateLimit(`worker-admin-setup:${ip}`, 5, 15 * 60 * 1000);
    if (!setupRl.allowed) {
      return bridge.jsonResponse(
        request,
        env,
        { error: `Too many setup attempts. Try again in ${setupRl.retryAfterSec} seconds.` },
        429
      );
    }
    recordEdgeRateAttempt(`worker-admin-setup:${ip}`, 15 * 60 * 1000);

    const envBootstrap = getEnvBootstrapAdmin(env);
    const { available: sbAvailable, accounts } = await checkSupabaseAdminTable(env, bridge);
    if (!sbAvailable) {
      return bridge.jsonResponse(
        request,
        env,
        {
          error: envBootstrap.configured
            ? 'Owner account is already configured. Please sign in.'
            : 'Initial setup is not available. Sign in with your owner credentials.',
        },
        403
      );
    }

    if (accounts.length > 0 || envBootstrap.configured) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Administrator account already configured.' },
        403
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const username = bridge.cleanStr(body.username, 40);
    const email = bridge.cleanStr(body.email, 120);
    const displayName = bridge.cleanStr(body.displayName, 60) || 'Site Administrator';
    const password = String(body.password ?? '');

    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Username must be 3–40 characters (letters, numbers, dot, underscore, or hyphen).' },
        400
      );
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return bridge.jsonResponse(request, env, { error: 'Please enter a valid email address.' }, 400);
    }
    const pwErr = validatePasswordStrength(password);
    if (pwErr) {
      return bridge.jsonResponse(request, env, { error: pwErr }, 400);
    }

    const pwHash = await hashPasswordWeb(password);
    const insertRes = await bridge.supabaseServiceRest(env, 'admin_accounts', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        username,
        email,
        display_name: displayName,
        password_hash: pwHash,
        role: 'super_admin',
        token_version: 1,
      }),
    });
    if (!insertRes || !insertRes.ok) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Could not save administrator account. Check Supabase configuration.' },
        500
      );
    }
    const createdRows = (await insertRes.json().catch(() => [])) as AdminAccountRow[];
    const created = createdRows[0];
    if (!created) {
      return bridge.jsonResponse(request, env, { error: 'Failed to create owner account.' }, 500);
    }

    const csrfToken = bridge.randomHex(24);
    const expiresAt = Date.now() + ADMIN_SESSION_TTL_SEC * 1000;
    const payload: AdminTokenPayload = {
      sub: String(created.id),
      username: created.username,
      email: created.email || '',
      displayName: created.display_name,
      role: 'super_admin',
      csrfToken,
      twoFactorEnabled: false,
      tokenVersion: Number(created.token_version ?? 1),
      source: 'supabase',
      exp: expiresAt,
    };
    const token = await bridge.signJsonToken(bridge.getSigningSecret(env), payload);
    await recordWorkerActivity(env, bridge, created.username, 'Initial admin setup', 'Super Admin account created');

    return bridge.jsonResponse(
      request,
      env,
      {
        ok: true,
        admin: {
          username: payload.username,
          email: payload.email,
          displayName: payload.displayName,
          role: payload.role,
          csrfToken,
          expiresAt,
          twoFactorEnabled: false,
        },
      },
      201,
      [bridge.buildCookieHeader(ADMIN_SESSION_COOKIE, token, ADMIN_SESSION_TTL_SEC, isHttps)]
    );
  }

  // 3. POST /api/admin/login
  if (pathname === '/api/admin/login' && request.method === 'POST') {
    const ip = getClientIpFromRequest(request);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const identifier = bridge.cleanStr(body.username, 120);
    const password = String(body.password ?? '');
    const totpCode = bridge.cleanStr(body.totpCode, 12);

    const ipKey = `worker-login:ip:${ip}`;
    const userKey = `worker-login:user:${identifier.toLowerCase()}`;

    const ipCheck = checkEdgeRateLimit(ipKey, 15, 15 * 60 * 1000);
    if (!ipCheck.allowed) {
      return bridge.jsonResponse(
        request,
        env,
        { error: `Too many login attempts. Try again in ${ipCheck.retryAfterSec} seconds.` },
        429
      );
    }
    const userCheck = checkEdgeRateLimit(userKey, 6, 15 * 60 * 1000);
    if (!userCheck.allowed) {
      return bridge.jsonResponse(
        request,
        env,
        { error: `Account temporarily locked due to failed attempts. Try again in ${userCheck.retryAfterSec} seconds.` },
        429
      );
    }

    if (!identifier || !password) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Username/email and password are required.' },
        400
      );
    }

    const envBootstrap = getEnvBootstrapAdmin(env);
    const { available: sbAvailable, accounts } = await checkSupabaseAdminTable(env, bridge);

    // Match against Supabase admin_accounts first if available
    const idLower = identifier.toLowerCase();
    const matchedRow = accounts.find(
      (a) =>
        a.username.toLowerCase() === idLower ||
        (a.email && a.email.trim().toLowerCase() === idLower)
    );

    // Env bootstrap login (when Worker secrets are configured; overrides any stale DB hash)
    if (envBootstrap.configured) {
      const userMatches =
        idLower === envBootstrap.username.toLowerCase() ||
        (envBootstrap.email && idLower === envBootstrap.email.toLowerCase());
      const passMatches = bridge.timingSafeEqualStr(password, envBootstrap.password);
      if (userMatches && passMatches) {
        clearEdgeRateLimit(ipKey);
        clearEdgeRateLimit(userKey);

        const csrfToken = bridge.randomHex(24);
        const expiresAt = Date.now() + ADMIN_SESSION_TTL_SEC * 1000;
        const payload: AdminTokenPayload = {
          sub: 'env-bootstrap',
          username: envBootstrap.username,
          email: envBootstrap.email,
          displayName: matchedRow?.display_name || 'Site Administrator',
          role: 'super_admin',
          csrfToken,
          twoFactorEnabled: false,
          tokenVersion: 1,
          source: 'env',
          exp: expiresAt,
        };
        const token = await bridge.signJsonToken(bridge.getSigningSecret(env), payload);

        return bridge.jsonResponse(
          request,
          env,
          {
            ok: true,
            admin: {
              username: payload.username,
              email: payload.email,
              displayName: payload.displayName,
              role: payload.role,
              csrfToken,
              expiresAt,
              twoFactorEnabled: false,
            },
          },
          200,
          [bridge.buildCookieHeader(ADMIN_SESSION_COOKIE, token, ADMIN_SESSION_TTL_SEC, isHttps)]
        );
      }
    }

    // Match against Supabase admin_accounts if available
    if (matchedRow) {
      const lockMs = matchedRow.locked_until ? new Date(matchedRow.locked_until).getTime() : 0;
      if (lockMs > Date.now()) {
        const retrySec = Math.max(1, Math.ceil((lockMs - Date.now()) / 1000));
        return bridge.jsonResponse(
          request,
          env,
          { error: `Account locked after repeated failed attempts. Try again in ${retrySec} seconds.` },
          429
        );
      }

      const validPw = await verifyPasswordWeb(
        password,
        matchedRow.password_hash,
        bridge.timingSafeEqualStr
      );
      if (!validPw) {
        recordEdgeRateAttempt(ipKey, 15 * 60 * 1000);
        recordEdgeRateAttempt(userKey, 15 * 60 * 1000);
        const nextAttempts = (matchedRow.failed_attempts ?? 0) + 1;
        const lockedUntil =
          nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
        await bridge
          .supabaseServiceRest(env, `admin_accounts?id=eq.${matchedRow.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              failed_attempts: nextAttempts,
              locked_until: lockedUntil,
              updated_at: new Date().toISOString(),
            }),
          })
          .catch(() => {});
        return bridge.jsonResponse(request, env, { error: 'Invalid credentials.' }, 401);
      }

      if (matchedRow.two_factor_enabled) {
        if (!totpCode) {
          return bridge.jsonResponse(request, env, {
            ok: false,
            requires2FA: true,
            message: 'Enter the 6-digit verification code from your authenticator app.',
          });
        }
        const okTotp = await verifyTotpWeb(
          matchedRow.two_factor_secret,
          totpCode,
          bridge.timingSafeEqualStr
        );
        if (!okTotp) {
          recordEdgeRateAttempt(ipKey, 15 * 60 * 1000);
          recordEdgeRateAttempt(userKey, 15 * 60 * 1000);
          return bridge.jsonResponse(request, env, { error: 'Invalid 2FA verification code.' }, 401);
        }
      }

      await bridge
        .supabaseServiceRest(env, `admin_accounts?id=eq.${matchedRow.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            failed_attempts: 0,
            locked_until: null,
            updated_at: new Date().toISOString(),
          }),
        })
        .catch(() => {});

      clearEdgeRateLimit(ipKey);
      clearEdgeRateLimit(userKey);

      const csrfToken = bridge.randomHex(24);
      const expiresAt = Date.now() + ADMIN_SESSION_TTL_SEC * 1000;
      const payload: AdminTokenPayload = {
        sub: String(matchedRow.id),
        username: matchedRow.username,
        email: matchedRow.email || '',
        displayName: matchedRow.display_name,
        role: matchedRow.role || 'admin',
        csrfToken,
        twoFactorEnabled: Boolean(matchedRow.two_factor_enabled),
        tokenVersion: Number(matchedRow.token_version ?? 1),
        source: 'supabase',
        exp: expiresAt,
      };
      const token = await bridge.signJsonToken(bridge.getSigningSecret(env), payload);
      await recordWorkerActivity(env, bridge, matchedRow.username, 'Signed in', 'Admin dashboard');

      return bridge.jsonResponse(
        request,
        env,
        {
          ok: true,
          admin: {
            username: payload.username,
            email: payload.email,
            displayName: payload.displayName,
            role: payload.role,
            csrfToken,
            expiresAt,
            twoFactorEnabled: payload.twoFactorEnabled,
          },
        },
        200,
        [bridge.buildCookieHeader(ADMIN_SESSION_COOKIE, token, ADMIN_SESSION_TTL_SEC, isHttps)]
      );
    }

    // Supabase Auth email/password fallback (strictly requires app_metadata.role in ['admin', 'super_admin'])
    if (identifier.includes('@')) {
      const { url: sbUrl, publishableKey } = bridge.getSupabaseConfig(env);
      if (sbUrl && publishableKey) {
        try {
          const authRes = await fetch(`${sbUrl}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: {
              apikey: publishableKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ email: idLower, password }),
          });
          if (authRes.ok) {
            const authJson = (await authRes.json().catch(() => ({}))) as {
              user?: {
                id?: string;
                email?: string;
                app_metadata?: { role?: string };
                user_metadata?: { full_name?: string; name?: string };
              };
            };
            const role = String(authJson.user?.app_metadata?.role || '');
            if (authJson.user?.id && !isFullAdminRole(role as AdminTokenPayload['role'])) {
              return bridge.jsonResponse(
                request,
                env,
                { error: 'This account does not have owner/admin permissions.' },
                403
              );
            }
            if (authJson.user?.id && (role === 'super_admin' || role === 'admin')) {
              clearEdgeRateLimit(ipKey);
              clearEdgeRateLimit(userKey);
              const csrfToken = bridge.randomHex(24);
              const expiresAt = Date.now() + ADMIN_SESSION_TTL_SEC * 1000;
              const payload: AdminTokenPayload = {
                sub: authJson.user.id,
                username: authJson.user.email || idLower,
                email: authJson.user.email || idLower,
                displayName:
                  bridge.cleanStr(
                    authJson.user.user_metadata?.full_name || authJson.user.user_metadata?.name || 'Admin',
                    60
                  ) || 'Admin',
                role,
                csrfToken,
                twoFactorEnabled: false,
                tokenVersion: 1,
                source: 'env',
                exp: expiresAt,
              };
              const token = await bridge.signJsonToken(bridge.getSigningSecret(env), payload);
              return bridge.jsonResponse(
                request,
                env,
                {
                  ok: true,
                  admin: {
                    username: payload.username,
                    email: payload.email,
                    displayName: payload.displayName,
                    role: payload.role,
                    csrfToken,
                    expiresAt,
                    twoFactorEnabled: false,
                  },
                },
                200,
                [bridge.buildCookieHeader(ADMIN_SESSION_COOKIE, token, ADMIN_SESSION_TTL_SEC, isHttps)]
              );
            }
          }
        } catch {
          // Fall through to invalid credentials
        }
      }
    }

    recordEdgeRateAttempt(ipKey, 15 * 60 * 1000);
    recordEdgeRateAttempt(userKey, 15 * 60 * 1000);
    if (!sbAvailable && !envBootstrap.configured) {
      return bridge.jsonResponse(
        request,
        env,
        {
          error:
            'Owner credentials are not configured on this Cloudflare Worker yet. Set ADMIN_BOOTSTRAP_USER and ADMIN_BOOTSTRAP_PASSWORD (or SUPABASE_SERVICE_ROLE_KEY) in Cloudflare Worker Secrets.',
        },
        401
      );
    }
    return bridge.jsonResponse(request, env, { error: 'Invalid credentials.' }, 401);
  }

  // 4. POST /api/admin/reset-request
  if (pathname === '/api/admin/reset-request' && request.method === 'POST') {
    const ip = getClientIpFromRequest(request);
    const rl = checkEdgeRateLimit(`worker-reset-req:${ip}`, 3, 15 * 60 * 1000);
    if (!rl.allowed) {
      return bridge.jsonResponse(
        request,
        env,
        { error: `Too many reset requests. Please wait ${rl.retryAfterSec} seconds.` },
        429
      );
    }
    recordEdgeRateAttempt(`worker-reset-req:${ip}`, 15 * 60 * 1000);

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const identifier = bridge.cleanStr(body.username, 120);
    if (!identifier) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Please enter your owner username or email address.' },
        400
      );
    }

    const envBootstrap = getEnvBootstrapAdmin(env);
    const { available: sbAvailable, accounts } = await checkSupabaseAdminTable(env, bridge);

    if (!sbAvailable) {
      const idLower = identifier.toLowerCase();
      if (idLower.includes('@')) {
        const { url: sbUrl, publishableKey } = bridge.getSupabaseConfig(env);
        if (sbUrl && publishableKey) {
          await fetch(`${sbUrl}/auth/v1/recover`, {
            method: 'POST',
            headers: {
              apikey: publishableKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ email: idLower }),
          }).catch(() => {});
        }
      }
      return bridge.jsonResponse(request, env, {
        ok: true,
        delivery: 'email',
        message:
          'If an owner account matches that email address, password reset instructions have been sent.',
      });
    }

    let emailSent = false;
    const idLower = identifier.toLowerCase();
    const admin = accounts.find(
      (a) =>
        a.username.toLowerCase() === idLower ||
        (a.email && a.email.trim().toLowerCase() === idLower)
    );
    if (admin) {
      const recoveryCode = bridge.randomHex(6).toUpperCase();
      const codeHash = await sha256HexWeb(recoveryCode);
      const expiresAtIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      await bridge.supabaseServiceRest(env, `admin_accounts?id=eq.${admin.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          reset_token_hash: codeHash,
          reset_token_expires_at: expiresAtIso,
          updated_at: new Date().toISOString(),
        }),
      });

      emailSent = await sendRecoveryCodeEmailIfConfigured(
        env,
        admin.email || envBootstrap.email,
        admin.username,
        recoveryCode
      );
      if (!emailSent) {
        console.info(
          `[CafeDesk Security] Password recovery code for "${admin.username}" (valid 15m): ${recoveryCode}`
        );
      }
      await recordWorkerActivity(env, bridge, admin.username, 'Requested password reset', 'Recovery token issued');
    }

    return bridge.jsonResponse(request, env, {
      ok: true,
      delivery: 'code',
      message: emailSent
        ? 'If an account matches that username or email, a 15-minute single-use recovery code has been sent to your admin email.'
        : 'If an account matches that username or email, a 15-minute single-use recovery code has been generated on the server.',
    });
  }

  // 5. POST /api/admin/reset-confirm
  if (pathname === '/api/admin/reset-confirm' && request.method === 'POST') {
    const ip = getClientIpFromRequest(request);
    const rl = checkEdgeRateLimit(`worker-reset-confirm:${ip}`, 5, 15 * 60 * 1000);
    if (!rl.allowed) {
      return bridge.jsonResponse(
        request,
        env,
        { error: `Too many attempts. Try again in ${rl.retryAfterSec} seconds.` },
        429
      );
    }
    recordEdgeRateAttempt(`worker-reset-confirm:${ip}`, 15 * 60 * 1000);

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const identifier = bridge.cleanStr(body.username, 120);
    const recoveryCode = bridge.cleanStr(body.recoveryCode, 32).toUpperCase();
    const newPassword = String(body.newPassword ?? '');

    if (!identifier || !recoveryCode || !newPassword) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Username/email, recovery code, and new password are required.' },
        400
      );
    }

    const pwErr = validatePasswordStrength(newPassword);
    if (pwErr) {
      return bridge.jsonResponse(request, env, { error: pwErr }, 400);
    }

    const { available: sbAvailable, accounts } = await checkSupabaseAdminTable(env, bridge);
    if (!sbAvailable) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Recovery-code password reset is unavailable in this configuration.' },
        503
      );
    }

    const idLower = identifier.toLowerCase();
    const admin = accounts.find(
      (a) =>
        a.username.toLowerCase() === idLower ||
        (a.email && a.email.trim().toLowerCase() === idLower)
    );
    const expiresMs = admin?.reset_token_expires_at
      ? new Date(admin.reset_token_expires_at).getTime()
      : 0;
    if (!admin || !admin.reset_token_hash || !expiresMs || expiresMs < Date.now()) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Invalid or expired recovery code.' },
        400
      );
    }

    const actualHash = await sha256HexWeb(recoveryCode);
    if (!bridge.timingSafeEqualStr(admin.reset_token_hash, actualHash)) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Invalid or expired recovery code.' },
        400
      );
    }

    const newHash = await hashPasswordWeb(newPassword);
    const nextVersion = Number(admin.token_version ?? 1) + 1;
    const updRes = await bridge.supabaseServiceRest(env, `admin_accounts?id=eq.${admin.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        password_hash: newHash,
        reset_token_hash: null,
        reset_token_expires_at: null,
        failed_attempts: 0,
        locked_until: null,
        token_version: nextVersion,
        updated_at: new Date().toISOString(),
      }),
    });
    if (!updRes || !updRes.ok) {
      return bridge.jsonResponse(request, env, { error: 'Could not update password.' }, 500);
    }

    await recordWorkerActivity(env, bridge, admin.username, 'Reset password', 'All old sessions revoked');
    return bridge.jsonResponse(request, env, {
      ok: true,
      message: 'Password updated. You may now sign in.',
    });
  }

  // ============================================================================
  // PROTECTED WORKER ADMIN ROUTES
  // ============================================================================
  const auth = await requireWorkerAdmin(request, env, bridge);
  if (!auth.ok) return auth.response;
  const currentAdmin = auth.admin;

  if (pathname === '/api/admin/logout' && request.method === 'POST') {
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'Signed out', 'Admin dashboard');
    return bridge.jsonResponse(
      request,
      env,
      { ok: true },
      200,
      [bridge.buildCookieHeader(ADMIN_SESSION_COOKIE, '', 0, isHttps)]
    );
  }

  if (pathname === '/api/admin/overview' && request.method === 'GET') {
    const [profilesRes, subsRes, paymentsRes, correctionsRes, logsRes, eventsRes, submissionsRes, storedCafes] = await Promise.all([
      bridge.supabaseServiceRest(env, 'profiles?select=id,full_name,email,created_at&order=created_at.desc&limit=100'),
      bridge.supabaseServiceRest(env, 'user_subscriptions?select=user_id,plan_id,status,expires_at'),
      bridge.supabaseServiceRest(env, 'payments?select=id,receipt_number,plan_id,amount_inr,status,created_at&order=created_at.desc&limit=100'),
      bridge.supabaseServiceRest(env, 'community_corrections?select=id,status'),
      bridge.supabaseServiceRest(env, 'admin_activity_logs?select=id,actor,action,target,previous_value,new_value,created_at&order=id.desc&limit=25'),
      bridge.supabaseServiceRest(env, 'analytics_events?select=event_name,label,created_at&order=created_at.desc&limit=500'),
      bridge.supabaseServiceRest(env, 'cafe_submissions?select=id,status'),
      getCmsKvValue<LocationItem[] | null>(env, bridge, 'cafes_catalog', null),
    ]);

    const profiles = profilesRes?.ok ? ((await profilesRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const subs = subsRes?.ok ? ((await subsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const payments = paymentsRes?.ok ? ((await paymentsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const corrections = correctionsRes?.ok ? ((await correctionsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const logs = logsRes?.ok ? ((await logsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const events = eventsRes?.ok ? ((await eventsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const submissionsRows = submissionsRes?.ok ? ((await submissionsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const cafeList = Array.isArray(storedCafes) && storedCafes.length > 0 ? storedCafes : buildDefaultWorkerLocations();

    const now = Date.now();
    const activeSubs = subs.filter(
      (s) =>
        s.plan_id !== 'free' &&
        s.status === 'active' &&
        (!s.expires_at || new Date(String(s.expires_at)).getTime() > now)
    ).length;
    const paidPayments = payments.filter((p) => p.status === 'paid');
    const totalRevenueInr = paidPayments.reduce((sum, p) => sum + Number(p.amount_inr ?? 0), 0);

    const eventCounts: Record<string, number> = {};
    const searchCounts = new Map<string, number>();
    const cafeClickCounts = new Map<string, number>();
    for (const ev of events) {
      const en = String(ev.event_name || '');
      const lbl = String(ev.label || '').trim();
      if (en) eventCounts[en] = (eventCounts[en] ?? 0) + 1;
      if (en === 'search_performed' && lbl) searchCounts.set(lbl, (searchCounts.get(lbl) ?? 0) + 1);
      if (en === 'cafe_card_click' && lbl) cafeClickCounts.set(lbl, (cafeClickCounts.get(lbl) ?? 0) + 1);
    }

    return bridge.jsonResponse(request, env, {
      totalVisitors: eventCounts.homepage_visit ?? 0,
      totalPageViews: events.length,
      todayVisitors: 0,
      todayPageViews: 0,
      totalCafes: cafeList.length,
      publishedCafes: cafeList.filter((c) => c.published !== false).length,
      inactiveCafes: cafeList.filter((c) => c.published === false).length,
      verifiedCafes: cafeList.filter((c) => c.verified).length,
      featuredCafes: cafeList.filter((c) => c.featured).length,
      newCafesThisWeek: 0,
      totalMenuItems: 0,
      totalUsers: profiles.length,
      freeUsers: Math.max(0, profiles.length - activeSubs),
      paidUsers: activeSubs,
      activeSubs,
      cancelledSubs: subs.filter((s) => s.status === 'cancelled').length,
      expiredSubs: subs.filter((s) => s.status === 'expired').length,
      totalRevenueInr,
      monthRevenueInr: totalRevenueInr,
      yearRevenueInr: totalRevenueInr,
      mrrInr: 0,
      totalBookings: 0,
      todayBookings: 0,
      pendingBookings: 0,
      confirmedBookings: 0,
      cancelledBookings: 0,
      totalSubmissions: corrections.length + submissionsRows.length,
      newSubmissions:
        corrections.filter((c) => c.status === 'pending').length +
        submissionsRows.filter((s) => s.status === 'new').length,
      totalSuggestions: 0,
      newSuggestions: 0,
      totalMedia: 0,
      totalAdmins: 1,
      analyticsEvents: {
        homepage_visit: eventCounts.homepage_visit ?? 0,
        search_performed: eventCounts.search_performed ?? 0,
        cafe_card_click: eventCounts.cafe_card_click ?? 0,
        login_page_view: eventCounts.login_page_view ?? 0,
        google_login_attempt: eventCounts.google_login_attempt ?? 0,
        registration_success: eventCounts.registration_success ?? 0,
        subscription_upgrade: eventCounts.subscription_upgrade ?? 0,
        wishlist_add: eventCounts.wishlist_add ?? 0,
        cafe_suggestion: eventCounts.cafe_suggestion ?? 0,
        topSearches: Array.from(searchCounts.entries())
          .map(([query, count]) => ({ query, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 6),
        topClickedCafes: Array.from(cafeClickCounts.entries())
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 6),
      },
      dailyChart: [],
      revenueChart: [],
      recentPayments: paidPayments.slice(0, 6),
      recentUsers: profiles.slice(0, 6),
      recentRenewals: [],
      recentBookings: [],
      popularWorkspaceTypes: [],
      popularMenuItems: [],
      recentActivity: logs.map((l) => ({
        ...l,
        created_at: l.created_at ? new Date(String(l.created_at)).getTime() : Date.now(),
      })),
    });
  }

  if (pathname === '/api/admin/settings' && request.method === 'GET') {
    const defaults = buildWorkerFallbackSettings();
    const stored = await getCmsKvValue<Partial<SiteSettings>>(env, bridge, 'site_settings', {});
    return bridge.jsonResponse(request, env, { settings: { ...defaults, ...stored, bookings_enabled: false, notify_new_booking: false } });
  }

  if (pathname === '/api/admin/settings' && request.method === 'PUT') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can update site settings.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const defaults = buildWorkerFallbackSettings();
    const existing = await getCmsKvValue<Partial<SiteSettings>>(env, bridge, 'site_settings', {});
    const merged = sanitizeWorkerSettingsPatch(defaults, existing, body, bridge.cleanStr);
    const saved = await setCmsKvValue(env, bridge, 'site_settings', merged);
    if (!saved) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Unable to save settings right now. Please try again shortly.' },
        503
      );
    }
    invalidateWorkerSeoCache();
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'Saved CMS & website settings', 'Global configuration');
    return bridge.jsonResponse(request, env, { settings: merged });
  }

  if (pathname === '/api/admin/cafes' && request.method === 'GET') {
    const stored = await getCmsKvValue<LocationItem[] | null>(env, bridge, 'cafes_catalog', null);
    return bridge.jsonResponse(request, env, {
      cafes: Array.isArray(stored) && stored.length > 0 ? stored : buildDefaultWorkerLocations(),
    });
  }

  if (pathname === '/api/admin/navigation' && request.method === 'GET') {
    const nav = await getCmsKvValue<NavigationItem[]>(env, bridge, 'navigation_items', [
      { id: 1, location: 'header', label: 'Explore Cafes', url: '/discover', sort_order: 1, visible: true, is_external: false },
      { id: 2, location: 'header', label: 'Cafe Finder', url: '/finder', sort_order: 2, visible: true, is_external: false },
      { id: 3, location: 'header', label: 'Cafe Map', url: '/discover?view=map', sort_order: 3, visible: true, is_external: false },
      { id: 4, location: 'header', label: 'Pricing', url: '/pricing', sort_order: 4, visible: true, is_external: false },
      { id: 5, location: 'header', label: 'About', url: '/about', sort_order: 5, visible: true, is_external: false },
      { id: 6, location: 'header', label: 'Contact', url: '/contact', sort_order: 6, visible: true, is_external: false },
    ]);
    return bridge.jsonResponse(request, env, { navigation: nav });
  }

  if (pathname === '/api/admin/testimonials' && request.method === 'GET') {
    return bridge.jsonResponse(request, env, { testimonials: [] });
  }

  if (pathname === '/api/admin/media' && request.method === 'GET') {
    return bridge.jsonResponse(request, env, { media: [] });
  }

  if (pathname === '/api/admin/submissions' && request.method === 'GET') {
    const res = await bridge.supabaseServiceRest(
      env,
      'cafe_submissions?select=*&order=created_at.desc&limit=200'
    );
    const rows = res?.ok ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    return bridge.jsonResponse(request, env, {
      submissions: rows.map((r) => ({
        ...r,
        payload_json: typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(r.payload_json ?? {}),
        created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
      })),
    });
  }

  if (pathname === '/api/admin/suggestions' && request.method === 'GET') {
    return bridge.jsonResponse(request, env, { suggestions: [] });
  }

  if (pathname === '/api/admin/bookings' && request.method === 'GET') {
    return bridge.jsonResponse(request, env, { bookings: [] });
  }

  if (pathname === '/api/admin/users' && request.method === 'GET') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can view admin accounts.' }, 403);
    }
    const { accounts } = await checkSupabaseAdminTable(env, bridge);
    return bridge.jsonResponse(request, env, {
      users: accounts.map((a) => ({
        id: a.id,
        username: a.username,
        email: a.email,
        display_name: a.display_name,
        role: a.role,
        two_factor_enabled: a.two_factor_enabled,
      })),
    });
  }

  if (pathname === '/api/admin/corrections' && request.method === 'GET') {
    const res = await bridge.supabaseServiceRest(
      env,
      'community_corrections?select=*&order=created_at.desc&limit=100'
    );
    const rows = res?.ok ? ((await res.json().catch(() => [])) as unknown[]) : [];
    return bridge.jsonResponse(request, env, { corrections: rows });
  }

  if (pathname.startsWith('/api/admin/corrections/') && request.method === 'PATCH') {
    const id = pathname.split('/').pop() || '';
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const status = bridge.cleanStr(body.status, 30);
    const adminNote = bridge.cleanStr(body.admin_note, 500);
    if (!['pending', 'approved', 'rejected', 'resolved'].includes(status)) {
      return bridge.jsonResponse(request, env, { error: 'Invalid status value.' }, 400);
    }
    const res = await bridge.supabaseServiceRest(
      env,
      `community_corrections?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          status,
          admin_note: adminNote,
          updated_at: new Date().toISOString(),
        }),
      }
    );
    if (!res?.ok) {
      return bridge.jsonResponse(request, env, { error: 'Could not update correction.' }, 500);
    }
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'Updated community correction', `#${id} -> ${status}`);
    const updated = (await res.json().catch(() => [])) as unknown[];
    return bridge.jsonResponse(request, env, { ok: true, correction: updated[0] ?? null });
  }

  if (pathname === '/api/admin/audit-logs' && request.method === 'GET') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can view security audit logs.' }, 403);
    }
    const res = await bridge.supabaseServiceRest(
      env,
      'admin_activity_logs?select=*&order=id.desc&limit=200'
    );
    const rows = res?.ok ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const actors = Array.from(new Set(rows.map((r) => String(r.actor || '')).filter(Boolean))).sort();
    return bridge.jsonResponse(request, env, {
      logs: rows.map((r) => ({
        ...r,
        created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
      })),
      actors,
    });
  }

  if (pathname === '/api/admin/places/usage' && request.method === 'GET') {
    const res = await bridge.supabaseServiceRest(
      env,
      'places_api_logs?select=*&order=created_at.desc&limit=50'
    );
    const logs = res?.ok ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    return bridge.jsonResponse(request, env, {
      totalRequests: logs.length,
      cachedRequests: logs.filter((l) => Boolean(l.cached)).length,
      recentLogs: logs,
    });
  }

  if (pathname === '/api/admin/2fa/setup' && request.method === 'POST') {
    if (currentAdmin.source !== 'supabase') {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Two-factor setup is not available for this account type.' },
        503
      );
    }
    const secretBytes = new Uint8Array(20);
    crypto.getRandomValues(secretBytes);
    const secret = base32Encode(secretBytes);
    await bridge.supabaseServiceRest(env, `admin_accounts?id=eq.${encodeURIComponent(currentAdmin.sub)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        two_factor_secret: secret,
        updated_at: new Date().toISOString(),
      }),
    });
    const issuer = encodeURIComponent('Cafe Desk Admin');
    const label = encodeURIComponent(`Cafe Desk Admin:${currentAdmin.username}`);
    const otpauthUri = `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
    return bridge.jsonResponse(request, env, {
      secret,
      otpauthUri,
      alreadyEnabled: currentAdmin.twoFactorEnabled,
    });
  }

  if (pathname === '/api/admin/2fa/enable' && request.method === 'POST') {
    if (currentAdmin.source !== 'supabase') {
      return bridge.jsonResponse(request, env, { error: 'Two-factor authentication is not available for this account type.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const code = bridge.cleanStr(body.code, 12);
    const currentPassword = String(body.currentPassword ?? '');
    const { accounts } = await checkSupabaseAdminTable(env, bridge);
    const row = accounts.find((a) => String(a.id) === currentAdmin.sub);
    if (!row || !row.two_factor_secret) {
      return bridge.jsonResponse(request, env, { error: 'Generate a 2FA setup key first.' }, 400);
    }
    if (!currentPassword || !(await verifyPasswordWeb(currentPassword, row.password_hash, bridge.timingSafeEqualStr))) {
      return bridge.jsonResponse(request, env, { error: 'Current password is required to enable 2FA.' }, 400);
    }
    if (!(await verifyTotpWeb(row.two_factor_secret, code, bridge.timingSafeEqualStr))) {
      return bridge.jsonResponse(request, env, { error: 'Invalid 6-digit authenticator code.' }, 400);
    }
    await bridge.supabaseServiceRest(env, `admin_accounts?id=eq.${row.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ two_factor_enabled: true, updated_at: new Date().toISOString() }),
    });
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'Enabled 2FA', 'Authenticator verification enabled');
    return bridge.jsonResponse(request, env, { ok: true, twoFactorEnabled: true });
  }

  if (pathname === '/api/admin/2fa/disable' && request.method === 'POST') {
    if (currentAdmin.source !== 'supabase') {
      return bridge.jsonResponse(request, env, { error: 'Two-factor authentication is not available for this account type.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const currentPassword = String(body.currentPassword ?? '');
    const { accounts } = await checkSupabaseAdminTable(env, bridge);
    const row = accounts.find((a) => String(a.id) === currentAdmin.sub);
    if (!row || !currentPassword || !(await verifyPasswordWeb(currentPassword, row.password_hash, bridge.timingSafeEqualStr))) {
      return bridge.jsonResponse(request, env, { error: 'Current password is required to disable 2FA.' }, 400);
    }
    await bridge.supabaseServiceRest(env, `admin_accounts?id=eq.${row.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        two_factor_enabled: false,
        two_factor_secret: '',
        updated_at: new Date().toISOString(),
      }),
    });
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'Disabled 2FA', 'Authenticator verification turned off');
    return bridge.jsonResponse(request, env, { ok: true, twoFactorEnabled: false });
  }

  if (pathname === '/api/admin/profile' && request.method === 'PUT') {
    if (currentAdmin.source !== 'supabase') {
      return bridge.jsonResponse(request, env, { error: 'Profile updates are not available for this account type.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const displayName = bridge.cleanStr(body.displayName, 60) || currentAdmin.displayName;
    const email = bridge.cleanStr(body.email, 120);
    const currentPassword = String(body.currentPassword ?? '');
    const newPassword = String(body.newPassword ?? '');
    const { accounts } = await checkSupabaseAdminTable(env, bridge);
    const row = accounts.find((a) => String(a.id) === currentAdmin.sub);
    if (!row) {
      return bridge.jsonResponse(request, env, { error: 'Admin account not found.' }, 404);
    }
    const patch: Record<string, unknown> = {
      display_name: displayName,
      email: email || row.email,
      updated_at: new Date().toISOString(),
    };
    let nextVersion = Number(row.token_version ?? 1);
    const cookiesToSet: string[] = [];
    if (newPassword) {
      if (!currentPassword || !(await verifyPasswordWeb(currentPassword, row.password_hash, bridge.timingSafeEqualStr))) {
        return bridge.jsonResponse(request, env, { error: 'Current password is incorrect.' }, 400);
      }
      const pwErr = validatePasswordStrength(newPassword);
      if (pwErr) return bridge.jsonResponse(request, env, { error: pwErr }, 400);
      patch.password_hash = await hashPasswordWeb(newPassword);
      nextVersion += 1;
      patch.token_version = nextVersion;
    }
    await bridge.supabaseServiceRest(env, `admin_accounts?id=eq.${row.id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (newPassword) {
      const refreshedPayload: AdminTokenPayload = {
        ...currentAdmin,
        displayName,
        email: String(patch.email || ''),
        tokenVersion: nextVersion,
        exp: Date.now() + ADMIN_SESSION_TTL_SEC * 1000,
      };
      const refreshedToken = await bridge.signJsonToken(bridge.getSigningSecret(env), refreshedPayload);
      cookiesToSet.push(bridge.buildCookieHeader(ADMIN_SESSION_COOKIE, refreshedToken, ADMIN_SESSION_TTL_SEC, isHttps));
      await recordWorkerActivity(env, bridge, currentAdmin.username, 'Changed owner password', 'Prior sessions revoked');
    } else {
      await recordWorkerActivity(env, bridge, currentAdmin.username, 'Updated owner profile', displayName);
    }
    return bridge.jsonResponse(
      request,
      env,
      {
        ok: true,
        admin: {
          username: row.username,
          email: String(patch.email || ''),
          displayName,
          role: row.role,
        },
      },
      200,
      cookiesToSet
    );
  }

  if (pathname === '/api/admin/users/directory' && request.method === 'GET') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can view the user directory.' }, 403);
    }
    const [profilesRes, subsRes, paymentsRes] = await Promise.all([
      bridge.supabaseServiceRest(env, 'profiles?select=*&order=created_at.desc&limit=200'),
      bridge.supabaseServiceRest(env, 'user_subscriptions?select=*'),
      bridge.supabaseServiceRest(env, 'payments?select=*&order=created_at.desc&limit=200'),
    ]);
    const profiles = profilesRes?.ok ? ((await profilesRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const subs = subsRes?.ok ? ((await subsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const payments = paymentsRes?.ok ? ((await paymentsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const subMap = new Map<string, Record<string, unknown>>();
    for (const s of subs) {
      if (s.user_id) subMap.set(String(s.user_id), s);
    }
    const users = profiles.map((p) => {
      const uid = String(p.id || '');
      const sub = subMap.get(uid);
      const userPayments = payments.filter((pay) => String(pay.user_id || '') === uid && pay.status === 'paid');
      const totalSpentInr = userPayments.reduce((acc, pay) => acc + Number(pay.amount_inr ?? 0), 0);
      return {
        id: uid,
        name: String(p.full_name || ''),
        email: String(p.email || ''),
        phone: String(p.phone || ''),
        auth_provider: String(p.auth_provider || 'email'),
        email_verified: Boolean(p.email_verified),
        status: String(p.account_status || 'active'),
        plan_id: String(sub?.plan_id || 'free'),
        subscription_status: String(sub?.status || 'active'),
        expires_at: sub?.expires_at ? new Date(String(sub.expires_at)).getTime() : null,
        total_spent_inr: totalSpentInr,
        last_login_at: p.last_login_at ? new Date(String(p.last_login_at)).getTime() : null,
        created_at: p.created_at ? new Date(String(p.created_at)).getTime() : Date.now(),
      };
    });
    return bridge.jsonResponse(request, env, { users });
  }

  if (pathname === '/api/admin/subscriptions/overview' && request.method === 'GET') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can view subscription billing.' }, 403);
    }
    const [plansRes, subsRes, paymentsRes, profilesRes] = await Promise.all([
      bridge.supabaseServiceRest(env, 'subscription_plans?select=*&order=sort_order.asc'),
      bridge.supabaseServiceRest(env, 'user_subscriptions?select=*'),
      bridge.supabaseServiceRest(env, 'payments?select=*&order=created_at.desc&limit=100'),
      bridge.supabaseServiceRest(env, 'profiles?select=id,full_name,email'),
    ]);
    const plans = plansRes?.ok ? ((await plansRes.json().catch(() => [])) as unknown[]) : [];
    const subs = subsRes?.ok ? ((await subsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const payments = paymentsRes?.ok ? ((await paymentsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const profiles = profilesRes?.ok ? ((await profilesRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const profileMap = new Map(profiles.map((p) => [String(p.id || ''), p]));
    return bridge.jsonResponse(request, env, {
      plans,
      subscriptions: subs.map((s) => {
        const p = profileMap.get(String(s.user_id || ''));
        return {
          ...s,
          user_name: String(p?.full_name || ''),
          user_email: String(p?.email || ''),
        };
      }),
      payments,
    });
  }

  if (pathname === '/api/admin/menu' && request.method === 'GET') {
    return bridge.jsonResponse(request, env, { items: [] });
  }

  if (pathname === '/api/admin/navigation' && request.method === 'POST') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can modify navigation.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const existing = await getCmsKvValue<NavigationItem[]>(env, bridge, 'navigation_items', []);
    const nextId = existing.reduce((max, it) => Math.max(max, Number(it.id || 0)), 0) + 1;
    const safeNavUrl = sanitizeWorkerLink(body.url, true, 300) || '/';
    const created: NavigationItem = {
      id: nextId,
      location: body.location === 'footer' ? 'footer' : 'header',
      label: bridge.cleanStr(body.label, 80) || 'Link',
      url: safeNavUrl,
      sort_order: Number.isFinite(Number(body.sort_order)) ? Number(body.sort_order) : nextId,
      visible: body.visible !== false,
      is_external: Boolean(body.is_external),
    };
    const next = [...existing, created];
    const saved = await setCmsKvValue(env, bridge, 'navigation_items', next);
    if (!saved) {
      return bridge.jsonResponse(request, env, { error: 'Unable to save navigation changes.' }, 503);
    }
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'Added navigation link', created.label);
    return bridge.jsonResponse(request, env, { item: created }, 201);
  }

  if (pathname.startsWith('/api/admin/navigation/') && (request.method === 'PUT' || request.method === 'DELETE')) {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can modify navigation.' }, 403);
    }
    const id = Number(pathname.split('/').pop());
    const existing = await getCmsKvValue<NavigationItem[]>(env, bridge, 'navigation_items', []);
    if (request.method === 'DELETE') {
      const saved = await setCmsKvValue(env, bridge, 'navigation_items', existing.filter((i) => i.id !== id));
      if (!saved) {
        return bridge.jsonResponse(request, env, { error: 'Unable to delete navigation item.' }, 503);
      }
      await recordWorkerActivity(env, bridge, currentAdmin.username, 'Deleted navigation link', `#${id}`);
      return bridge.jsonResponse(request, env, { ok: true });
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const next = existing.map((i) => {
      if (i.id !== id) return i;
      const candidateUrl = body.url !== undefined ? sanitizeWorkerLink(body.url, true, 300) || i.url : i.url;
      return {
        id,
        location: (body.location === 'footer' ? 'footer' : body.location === 'header' ? 'header' : i.location) as NavigationItem['location'],
        label: body.label !== undefined ? (bridge.cleanStr(body.label, 80) || i.label) : i.label,
        url: candidateUrl,
        sort_order: body.sort_order !== undefined && Number.isFinite(Number(body.sort_order)) ? Number(body.sort_order) : i.sort_order,
        visible: body.visible !== undefined ? Boolean(body.visible) : i.visible,
        is_external: body.is_external !== undefined ? Boolean(body.is_external) : i.is_external,
      };
    });
    const saved = await setCmsKvValue(env, bridge, 'navigation_items', next);
    if (!saved) {
      return bridge.jsonResponse(request, env, { error: 'Unable to update navigation item.' }, 503);
    }
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'Updated navigation link', `#${id}`);
    return bridge.jsonResponse(request, env, { ok: true });
  }

  if (pathname === '/api/admin/cafes' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const existing = await getCmsKvValue<LocationItem[] | null>(env, bridge, 'cafes_catalog', null) ?? buildDefaultWorkerLocations();
    const id = bridge.cleanStr(body.id || body.slug || `cafe-${bridge.randomHex(3)}`, 80);
    const created = sanitizeWorkerCafePayload(buildDefaultWorkerLocations()[0], body, id, bridge.cleanStr);
    created.slug = id;
    const saved = await setCmsKvValue(env, bridge, 'cafes_catalog', [created, ...existing]);
    if (!saved) {
      return bridge.jsonResponse(request, env, { error: 'Could not save cafe right now.' }, 503);
    }
    invalidateWorkerSeoCache();
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'Created cafe listing', created.name || id);
    return bridge.jsonResponse(request, env, { cafe: created }, 201);
  }

  if (pathname.startsWith('/api/admin/cafes/') && (request.method === 'PUT' || request.method === 'DELETE')) {
    const cafeId = decodeURIComponent(pathname.slice('/api/admin/cafes/'.length));
    const existing = await getCmsKvValue<LocationItem[] | null>(env, bridge, 'cafes_catalog', null) ?? buildDefaultWorkerLocations();
    if (request.method === 'DELETE') {
      if (!isFullAdminRole(currentAdmin.role)) {
        return bridge.jsonResponse(request, env, { error: 'Only full administrators can delete cafes.' }, 403);
      }
      const saved = await setCmsKvValue(env, bridge, 'cafes_catalog', existing.filter((c) => c.id !== cafeId));
      if (!saved) {
        return bridge.jsonResponse(request, env, { error: 'Could not delete cafe right now.' }, 503);
      }
      invalidateWorkerSeoCache();
      await recordWorkerActivity(env, bridge, currentAdmin.username, 'Deleted cafe listing', cafeId);
      return bridge.jsonResponse(request, env, { ok: true });
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const next = existing.map((c) => (c.id === cafeId ? sanitizeWorkerCafePayload(c, body, cafeId, bridge.cleanStr) : c));
    const saved = await setCmsKvValue(env, bridge, 'cafes_catalog', next);
    if (!saved) {
      return bridge.jsonResponse(request, env, { error: 'Could not update cafe right now.' }, 503);
    }
    invalidateWorkerSeoCache();
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'Updated cafe listing', cafeId);
    return bridge.jsonResponse(request, env, { cafe: next.find((c) => c.id === cafeId) ?? null });
  }

  // Admin SEO Control Centre endpoints (Worker parity with server/seoRoutes.ts)
  if (pathname === '/api/admin/seo/overview' && request.method === 'GET') {
    const sbCfg = bridge.getSupabaseConfig(env);
    const baseUrl =
      url.hostname === 'cafedesk.space' || url.hostname === 'www.cafedesk.space'
        ? 'https://cafedesk.space'
        : url.origin;
    const ctx = await loadWorkerSeoDataContext({
      supabaseUrl: sbCfg.url,
      authKey: sbCfg.serviceRoleKey || sbCfg.publishableKey,
      fallbackSettings: buildWorkerFallbackSettings(),
    });
    const { audit, candidateRoutes } = runWorkerTechnicalSeoAudit(baseUrl, ctx);
    return bridge.jsonResponse(request, env, {
      audit,
      overrides: ctx.overrides,
      keywords: ctx.keywords,
      redirects: ctx.redirects,
      candidateRoutes,
      regions: BENGALURU_REGIONS,
    });
  }

  if (pathname === '/api/admin/seo/overrides' && request.method === 'PUT') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can modify SEO overrides.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const rawPath = bridge.cleanStr(body.path, 200);
    if (!rawPath || !rawPath.startsWith('/')) {
      return bridge.jsonResponse(request, env, { error: 'Valid path starting with / is required.' }, 400);
    }
    const cleanPath = normalizeWorkerPath(rawPath);
    const robotsRaw = bridge.cleanStr(body.robots_directive, 40);
    const robotsDirective =
      robotsRaw === 'noindex,follow' || robotsRaw === 'noindex,nofollow'
        ? robotsRaw
        : 'index,follow';
    const pageTypeRaw = bridge.cleanStr(body.page_type, 20);
    const pageType: SeoPageType =
      pageTypeRaw === 'intent' ||
      pageTypeRaw === 'locality' ||
      pageTypeRaw === 'combo' ||
      pageTypeRaw === 'cafe' ||
      pageTypeRaw === 'guide'
        ? pageTypeRaw
        : 'static';
    const faqs = Array.isArray(body.faqs)
      ? body.faqs
          .filter((f): f is { question: unknown; answer: unknown } => Boolean(f && typeof f === 'object'))
          .map((f) => ({
            question: bridge.cleanStr(f.question, 240),
            answer: bridge.cleanStr(f.answer, 800),
          }))
          .filter((f) => f.question && f.answer)
      : [];

    const existing = await getCmsKvValue<SeoPageOverrideRecord[]>(env, bridge, 'seo_overrides', []);
    const savedRecord: SeoPageOverrideRecord = {
      path: cleanPath,
      page_type: pageType,
      seo_title: bridge.cleanStr(body.seo_title, 180),
      meta_description: bridge.cleanStr(body.meta_description, 320),
      canonical_url: bridge.cleanStr(body.canonical_url, 240),
      robots_directive: robotsDirective,
      h1_override: bridge.cleanStr(body.h1_override, 180),
      intro_copy: bridge.cleanStr(body.intro_copy, 1200),
      faqs,
      include_in_sitemap: body.include_in_sitemap !== false,
      target_keyword: bridge.cleanStr(body.target_keyword, 160),
      search_intent_group: bridge.cleanStr(body.search_intent_group, 80),
      published: body.published !== false,
      updated_at: Date.now(),
    };
    const next = [savedRecord, ...existing.filter((o) => normalizeWorkerPath(o.path) !== cleanPath)];
    const ok = await setCmsKvValue(env, bridge, 'seo_overrides', next);
    if (!ok) {
      return bridge.jsonResponse(request, env, { error: 'Unable to save SEO override.' }, 503);
    }
    invalidateWorkerSeoCache();
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'seo_override_updated', savedRecord.path);
    return bridge.jsonResponse(request, env, { override: savedRecord });
  }

  if (pathname === '/api/admin/seo/overrides' && request.method === 'DELETE') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can delete SEO overrides.' }, 403);
    }
    const rawPath = bridge.cleanStr(url.searchParams.get('path'), 200);
    if (!rawPath) {
      return bridge.jsonResponse(request, env, { error: 'Path query parameter is required.' }, 400);
    }
    const cleanPath = normalizeWorkerPath(rawPath);
    const existing = await getCmsKvValue<SeoPageOverrideRecord[]>(env, bridge, 'seo_overrides', []);
    const next = existing.filter((o) => normalizeWorkerPath(o.path) !== cleanPath);
    await setCmsKvValue(env, bridge, 'seo_overrides', next);
    invalidateWorkerSeoCache();
    return bridge.jsonResponse(request, env, { ok: next.length !== existing.length });
  }

  if (pathname === '/api/admin/seo/redirects' && request.method === 'POST') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can create redirects.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const sourcePath = normalizeWorkerPath(bridge.cleanStr(body.source_path, 220));
    const targetPath = bridge.cleanStr(body.target_path, 240);
    if (!sourcePath || sourcePath === '/' || !targetPath) {
      return bridge.jsonResponse(request, env, { error: 'Non-root source_path and target_path are required.' }, 400);
    }
    if (targetPath.startsWith('//') || (!targetPath.startsWith('/') && !/^https?:\/\//i.test(targetPath))) {
      return bridge.jsonResponse(request, env, { error: 'Target path must start with / or https://.' }, 400);
    }
    if (normalizeWorkerPath(targetPath) === sourcePath) {
      return bridge.jsonResponse(request, env, { error: 'Redirect source and target cannot be identical.' }, 400);
    }
    const now = Date.now();
    const existing = await getCmsKvValue<SeoRedirectRecord[]>(
      env,
      bridge,
      'seo_redirects',
      DEFAULT_WORKER_SEO_REDIRECTS.map((r) => ({ ...r, active: true, hit_count: 0, created_at: now }))
    );
    const nextId = existing.reduce((m, r) => Math.max(m, Number(r.id || 0)), 0) + 1;
    const savedRecord: SeoRedirectRecord = {
      id: nextId,
      source_path: sourcePath,
      target_path: targetPath,
      status_code: Number(body.status_code) === 302 ? 302 : 301,
      active: body.active !== false,
      hit_count: 0,
      created_at: now,
    };
    const next = [savedRecord, ...existing.filter((r) => normalizeWorkerPath(r.source_path) !== sourcePath)];
    const ok = await setCmsKvValue(env, bridge, 'seo_redirects', next);
    if (!ok) {
      return bridge.jsonResponse(request, env, { error: 'Unable to save redirect.' }, 503);
    }
    invalidateWorkerSeoCache();
    await recordWorkerActivity(env, bridge, currentAdmin.username, 'seo_redirect_saved', sourcePath);
    return bridge.jsonResponse(request, env, { redirect: savedRecord }, 201);
  }

  if (pathname.startsWith('/api/admin/seo/redirects/') && request.method === 'DELETE') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can delete redirects.' }, 403);
    }
    const id = Number(pathname.split('/').pop());
    if (!Number.isFinite(id) || id <= 0) {
      return bridge.jsonResponse(request, env, { error: 'Valid redirect id is required.' }, 400);
    }
    const existing = await getCmsKvValue<SeoRedirectRecord[]>(env, bridge, 'seo_redirects', []);
    const next = existing.filter((r) => r.id !== id);
    await setCmsKvValue(env, bridge, 'seo_redirects', next);
    invalidateWorkerSeoCache();
    return bridge.jsonResponse(request, env, { ok: next.length !== existing.length });
  }

  if (pathname === '/api/admin/seo/keywords' && request.method === 'POST') {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can update keyword mappings.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const keyword = bridge.cleanStr(body.keyword, 180);
    const targetPath = normalizeWorkerPath(bridge.cleanStr(body.target_path, 200));
    if (!keyword || !targetPath) {
      return bridge.jsonResponse(request, env, { error: 'Keyword and target_path are required.' }, 400);
    }
    const now = Date.now();
    const existing = await getCmsKvValue<SeoKeywordMappingRecord[]>(
      env,
      bridge,
      'seo_keywords',
      DEFAULT_WORKER_SEO_KEYWORDS.map((k) => ({ ...k, updated_at: now }))
    );
    const nextId = existing.reduce((m, k) => Math.max(m, Number(k.id || 0)), 0) + 1;
    const savedRecord: SeoKeywordMappingRecord = {
      id: nextId,
      keyword,
      intent_group: bridge.cleanStr(body.intent_group, 80) || 'Group A · High Intent',
      target_path: targetPath,
      notes: bridge.cleanStr(body.notes, 300),
      gsc_clicks: body.gsc_clicks !== undefined && body.gsc_clicks !== null && body.gsc_clicks !== '' ? Number(body.gsc_clicks) : null,
      gsc_impressions: body.gsc_impressions !== undefined && body.gsc_impressions !== null && body.gsc_impressions !== '' ? Number(body.gsc_impressions) : null,
      gsc_position: body.gsc_position !== undefined && body.gsc_position !== null && body.gsc_position !== '' ? Number(body.gsc_position) : null,
      updated_at: now,
    };
    const ok = await setCmsKvValue(env, bridge, 'seo_keywords', [savedRecord, ...existing]);
    if (!ok) {
      return bridge.jsonResponse(request, env, { error: 'Unable to save keyword mapping.' }, 503);
    }
    invalidateWorkerSeoCache();
    return bridge.jsonResponse(request, env, { keyword: savedRecord }, 201);
  }

  if (pathname.startsWith('/api/admin/seo/keywords/') && (request.method === 'PUT' || request.method === 'DELETE')) {
    if (!isFullAdminRole(currentAdmin.role)) {
      return bridge.jsonResponse(request, env, { error: 'Only full administrators can update keyword mappings.' }, 403);
    }
    const id = Number(pathname.split('/').pop());
    if (!Number.isFinite(id) || id <= 0) {
      return bridge.jsonResponse(request, env, { error: 'Valid keyword id is required.' }, 400);
    }
    const now = Date.now();
    const existing = await getCmsKvValue<SeoKeywordMappingRecord[]>(
      env,
      bridge,
      'seo_keywords',
      DEFAULT_WORKER_SEO_KEYWORDS.map((k) => ({ ...k, updated_at: now }))
    );
    if (request.method === 'DELETE') {
      const next = existing.filter((k) => k.id !== id);
      await setCmsKvValue(env, bridge, 'seo_keywords', next);
      invalidateWorkerSeoCache();
      return bridge.jsonResponse(request, env, { ok: next.length !== existing.length });
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const keyword = bridge.cleanStr(body.keyword, 180);
    const targetPath = normalizeWorkerPath(bridge.cleanStr(body.target_path, 200));
    if (!keyword || !targetPath) {
      return bridge.jsonResponse(request, env, { error: 'Keyword and target_path are required.' }, 400);
    }
    const updated: SeoKeywordMappingRecord = {
      id,
      keyword,
      intent_group: bridge.cleanStr(body.intent_group, 80) || 'Group A · High Intent',
      target_path: targetPath,
      notes: bridge.cleanStr(body.notes, 300),
      gsc_clicks: body.gsc_clicks !== undefined && body.gsc_clicks !== null && body.gsc_clicks !== '' ? Number(body.gsc_clicks) : null,
      gsc_impressions: body.gsc_impressions !== undefined && body.gsc_impressions !== null && body.gsc_impressions !== '' ? Number(body.gsc_impressions) : null,
      gsc_position: body.gsc_position !== undefined && body.gsc_position !== null && body.gsc_position !== '' ? Number(body.gsc_position) : null,
      updated_at: now,
    };
    const next = existing.map((k) => (k.id === id ? updated : k));
    await setCmsKvValue(env, bridge, 'seo_keywords', next);
    invalidateWorkerSeoCache();
    return bridge.jsonResponse(request, env, { keyword: updated });
  }

  return bridge.jsonResponse(
    request,
    env,
    {
      error: 'This admin action is not supported in the current deployment.',
    },
    501
  );
}
