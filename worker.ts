import type {
  PaymentRecord,
  PlanPermissions,
  PlanTier,
  SubscriptionHistoryItem,
  SubscriptionPlan,
  UserProfile,
  UserSubscription,
} from './src/types/subscription';
import type { LocationItem } from './src/types/cms.ts';
import type { CafeMode } from './src/config/constants.ts';
import { BENGALURU_REGIONS, classifyGooglePlaceCategory } from './src/config/localities.ts';
import {
  buildWorkerFallbackSettings,
  getWorkerCatalogAndSettings,
  handleWorkerAdminAndBootstrapRoutes,
  requireWorkerAdmin,
  type AdminWorkerEnv,
} from './server/workerAdmin.ts';
import {
  fetchWorkerSavedCafes,
  handleWorkerUpgradeRoutes,
} from './server/workerUpgradeRoutes.ts';
import {
  generateWorkerRobotsTxt,
  generateWorkerSitemapXml,
  injectWorkerSeoIntoHtml,
  loadWorkerSeoDataContext,
  matchWorkerPlacesForLocality,
  normalizeWorkerPath,
  resolveWorkerDynamicSeoPagePayload,
  resolveWorkerRouteSeoHtmlPayload,
} from './server/workerSeo.ts';

interface WorkerEnv extends AdminWorkerEnv {
  ASSETS: {
    fetch: (request: Request) => Promise<Response>;
  };
  RAZORPAY_KEY_ID?: string;
  VITE_RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  GOOGLE_PLACES_API_KEY?: string;
  GOOGLE_MAPS_API_KEY?: string;
  VITE_GOOGLE_MAPS_API_KEY?: string;
  GEMINI_API_KEY?: string;
  APP_URL?: string;
}

interface WorkerSessionPayload {
  sub: string;
  email: string;
  name: string;
  phone: string;
  avatar: string;
  provider: 'email' | 'google';
  emailVerified: boolean;
  createdAt: number;
  exp: number;
}

interface WorkerOrderTokenPayload {
  orderId: string;
  paymentId: number;
  receiptNumber: string;
  userId: string;
  planId: PlanTier;
  planName: string;
  amountInr: number;
  durationDays: number;
  createdAt: number;
  exp: number;
}

const DEFAULT_SUPABASE_URL = 'https://avsdaviludflfedkxzys.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_UAlk63CEsWWL1rFOhJi6aA_ntkz9FqV';
const USER_SESSION_COOKIE = 'cafedesk_user_session';

const FREE_PERMISSIONS: PlanPermissions = {
  wifi_details: false,
  power_sockets: false,
  workspace_details: false,
  food_menu: true,
  menu_pricing: false,
  amenities: false,
  subscriber_benefits: false,
  booking: false,
  collections: false,
  compare: false,
};

const PAID_PERMISSIONS: PlanPermissions = {
  wifi_details: true,
  power_sockets: true,
  workspace_details: true,
  food_menu: true,
  menu_pricing: true,
  amenities: true,
  subscriber_benefits: true,
  booking: false,
  collections: true,
  compare: true,
};

const DEFAULT_PLANS: SubscriptionPlan[] = [
  {
    id: 'free',
    name: 'Free Explorer',
    tagline:
      'Discover Bengaluru cafes, popular menu items, and Google Maps directions.',
    price_inr: 0,
    interval_days: 0,
    badge_text: 'Free Forever',
    is_recommended: false,
    features: [
      'Search food, tea, coffee, snacks & local cafes across Bengaluru with smart item matching',
      'Browse popular items and food & beverage menu offerings at curated Bengaluru cafes',
      'Discover nearby local cafes using GPS distance, photos & Google Maps directions',
      'Upgrade to Cafe Desk Plus (from ₹79/mo) to unlock verified item prices, Wi-Fi speeds & sockets',
      'Save & bookmark favourite Bengaluru cafes to your free account',
    ],
    permissions: { ...FREE_PERMISSIONS },
    cafe_access_scope: 'all',
    sort_order: 1,
    active: true,
    updated_at: 0,
  },
  {
    id: 'plus',
    name: 'Cafe Desk Plus (Monthly)',
    tagline: 'Complete menus & prices, budget filters, verified Wi-Fi speeds, comparisons & deals.',
    price_inr: 79,
    interval_days: 30,
    badge_text: 'Most Popular',
    is_recommended: true,
    features: [
      'Everything in Free Explorer',
      'Full food & beverage menus, coffee/tea/snack prices & average budget per person',
      'Verified Wi-Fi availability, measured speeds (Mbps) & work/meeting filters',
      'Advanced budget & food category filters',
      'Compare multiple cafes side-by-side (up to 3 cafes)',
      'Personal custom cafe collections & personalized recommendations',
      'Exclusive cafe deals, partner perks & student discounts',
    ],
    permissions: { ...PAID_PERMISSIONS },
    cafe_access_scope: 'all',
    sort_order: 2,
    active: true,
    updated_at: 0,
  },
  {
    id: 'premium',
    name: 'Cafe Desk Plus (Annual)',
    tagline: 'Full Cafe Desk Plus access all year — save 47% over monthly billing.',
    price_inr: 499,
    interval_days: 365,
    badge_text: 'Best Value · Save 47%',
    is_recommended: false,
    features: [
      'All Cafe Desk Plus features unlocked for 365 days (₹42/mo effective)',
      'Full food & beverage menus, prices & average budget filters',
      'Verified Wi-Fi speeds, remote work & meeting filters',
      'Side-by-side cafe comparison & unlimited custom collections',
      'Personalized cafe recommendations & exclusive partner deals',
    ],
    permissions: { ...PAID_PERMISSIONS },
    cafe_access_scope: 'all',
    sort_order: 3,
    active: true,
    updated_at: 0,
  },
];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function cleanStr(val: unknown, maxLen = 400): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function getSupabaseConfig(env: WorkerEnv) {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const publishableKey = (
    env.SUPABASE_PUBLISHABLE_KEY ||
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    env.SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_KEY
  ).trim();
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, publishableKey, serviceRoleKey };
}

function getRazorpayCredentials(env: WorkerEnv) {
  const keyId = (env.RAZORPAY_KEY_ID || env.VITE_RAZORPAY_KEY_ID || '').trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET || '').trim();
  const missing: string[] = [];
  if (!keyId) missing.push('RAZORPAY_KEY_ID');
  if (!keySecret) missing.push('RAZORPAY_KEY_SECRET');
  return {
    keyId,
    keySecret,
    hasKeyId: Boolean(keyId),
    hasKeySecret: Boolean(keySecret),
    missing,
    enabled: Boolean(keyId && keySecret),
  };
}

let ephemeralIsolateSecret: string | null = null;
function getEphemeralIsolateSecret(): string {
  if (!ephemeralIsolateSecret) {
    const buf = new Uint8Array(32);
    crypto.getRandomValues(buf);
    let hex = '';
    for (let i = 0; i < buf.length; i += 1) {
      hex += buf[i].toString(16).padStart(2, '0');
    }
    ephemeralIsolateSecret = hex;
  }
  return ephemeralIsolateSecret;
}

const DEV_ALLOWED_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function getSigningSecret(env: WorkerEnv & { ALLOW_DEV_ORIGINS?: string }): string {
  const explicit = (env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  return getEphemeralIsolateSecret();
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function toHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(message));
  return toHex(sig);
}

function sanitizeSafeHttpUrl(raw: unknown, maxLen = 500): string {
  const s = cleanStr(raw, maxLen);
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return '';
}

async function verifyRazorpayWebhookSignature(
  rawBody: string,
  signature: string,
  webhookSecret: string
): Promise<boolean> {
  if (!rawBody || !signature || !webhookSecret) return false;
  const expected = await hmacSha256Hex(webhookSecret, rawBody);
  return timingSafeEqualStr(expected.toLowerCase(), signature.trim().toLowerCase());
}

async function signJsonToken(secret: string, payload: unknown): Promise<string> {
  const encoded = toBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const sig = await hmacSha256Hex(secret, encoded);
  return `${encoded}.${sig}`;
}

async function verifyJsonToken<T>(secret: string, token: string): Promise<T | null> {
  if (!token || !token.includes('.')) return null;
  const dotIdx = token.indexOf('.');
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;
  const expected = await hmacSha256Hex(secret, encoded);
  if (!timingSafeEqualStr(expected, sig)) return null;
  const decodedBytes = fromBase64Url(encoded);
  if (!decodedBytes) return null;
  try {
    return JSON.parse(textDecoder.decode(decodedBytes)) as T;
  } catch {
    return null;
  }
}

function randomHex(byteLen = 6): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return toHex(bytes.buffer);
}

function makeReceiptNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `CD-${datePart}-${randomHex(3).toUpperCase()}`;
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function buildCookieHeader(
  name: string,
  value: string,
  maxAgeSec: number,
  isHttps: boolean
): string {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    isHttps ? 'Secure' : '',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    isHttps ? 'Partitioned' : '',
  ].filter(Boolean);
  return attrs.join('; ');
}

const WORKER_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com https://cafedesk.space https://*.cafedesk.space",
  "form-action 'self' https://checkout.razorpay.com",
  "script-src 'self' 'unsafe-inline' https://accounts.google.com https://maps.googleapis.com https://checkout.razorpay.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://maps.googleapis.com https://places.googleapis.com https://oauth2.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com",
  "frame-src 'self' https://accounts.google.com https://api.razorpay.com https://checkout.razorpay.com",
].join('; ');

const workerRateBuckets = new Map<string, number[]>();

function checkWorkerRateLimit(
  key: string,
  maxAttempts: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const timestamps = (workerRateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxAttempts) {
    const oldest = timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    workerRateBuckets.set(key, timestamps);
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);
  workerRateBuckets.set(key, timestamps);
  if (workerRateBuckets.size > 4000) {
    const firstKey = workerRateBuckets.keys().next().value;
    if (firstKey) workerRateBuckets.delete(firstKey);
  }
  return { allowed: true, retryAfterSec: 0 };
}

function getWorkerClientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  ).slice(0, 64);
}

function applySecurityHeaders(headers: Headers, isHttps: boolean): void {
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=(self)');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  headers.set('Content-Security-Policy', WORKER_CSP);
  headers.set('X-XSS-Protection', '0');
  if (isHttps) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function isAllowedCorsOrigin(
  origin: string,
  reqUrl: string,
  env: WorkerEnv & { ALLOW_DEV_ORIGINS?: string }
): boolean {
  const allowedList = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const parsedReq = new URL(reqUrl);
  const reqOrigin = parsedReq.origin;
  const isLocalHost = parsedReq.hostname === 'localhost' || parsedReq.hostname === '127.0.0.1';
  const allowDevOrigins = isLocalHost || env.ALLOW_DEV_ORIGINS === 'true';
  return (
    origin === reqOrigin ||
    origin === 'https://cafedesk.space' ||
    origin === 'https://www.cafedesk.space' ||
    (origin.startsWith('https://') && origin.endsWith('.cafedesk.space')) ||
    (allowDevOrigins && DEV_ALLOWED_ORIGINS.has(origin)) ||
    allowedList.includes(origin)
  );
}

function corsHeadersFor(req: Request, env: WorkerEnv): HeadersInit {
  const origin = req.headers.get('origin');
  const headers: Record<string, string> = {};
  if (origin && isAllowedCorsOrigin(origin, req.url, env)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] =
      'Content-Type, Authorization, X-CafeDesk-Session, X-CSRF-Token';
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function jsonResponse(
  req: Request,
  env: WorkerEnv,
  body: unknown,
  status = 200,
  setCookies: string[] = []
): Response {
  const isHttps = new URL(req.url).protocol === 'https:';
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    ...corsHeadersFor(req, env),
  });
  applySecurityHeaders(headers, isHttps);
  for (const cookie of setCookies) {
    headers.append('Set-Cookie', cookie);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 3000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function supabaseServiceRest(
  env: WorkerEnv,
  path: string,
  init: RequestInit = {}
): Promise<Response | null> {
  const { url, serviceRoleKey } = getSupabaseConfig(env);
  if (!serviceRoleKey) return null;
  const headers = new Headers(init.headers);
  headers.set('apikey', serviceRoleKey);
  headers.set('Authorization', `Bearer ${serviceRoleKey}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetchWithTimeout(
    `${url}/rest/v1/${path.replace(/^\/+/, '')}`,
    {
      ...init,
      headers,
    },
    4000
  );
}

async function verifySupabaseJwt(
  accessToken: string,
  env: WorkerEnv
): Promise<{
  id: string;
  email: string;
  name: string;
  phone: string;
  avatar: string;
  provider: 'email' | 'google';
  emailVerified: boolean;
  createdAt: number;
} | null> {
  if (!accessToken) return null;
  const { url, publishableKey, serviceRoleKey } = getSupabaseConfig(env);
  try {
    const res = await fetchWithTimeout(
      `${url}/auth/v1/user`,
      {
        headers: {
          apikey: serviceRoleKey || publishableKey,
          Authorization: `Bearer ${accessToken}`,
        },
      },
      3500
    );
    if (!res.ok) return null;
    const sbUser = (await res.json()) as {
      id?: string;
      email?: string;
      phone?: string;
      email_confirmed_at?: string | null;
      banned_until?: string | null;
      created_at?: string;
      user_metadata?: Record<string, unknown>;
      app_metadata?: Record<string, unknown>;
    };
    if (sbUser.banned_until && new Date(sbUser.banned_until).getTime() > Date.now()) {
      return null;
    }
    const meta = sbUser.user_metadata || {};
    const appMeta = sbUser.app_metadata || {};
    const email = String(sbUser.email || meta.email || '').trim().toLowerCase();
    if (!sbUser.id || !email) return null;
    const provider: 'email' | 'google' = appMeta.provider === 'google' ? 'google' : 'email';
    const name =
      cleanStr(meta.full_name || meta.name || email.split('@')[0], 80) || 'Cafe Desk Member';
    const phone = cleanStr(meta.phone || sbUser.phone || '', 24);
    const avatar = cleanStr(meta.avatar_url || meta.picture || '', 400);
    const createdAt = sbUser.created_at
      ? new Date(sbUser.created_at).getTime() || Date.now()
      : Date.now();
    return {
      id: sbUser.id,
      email,
      name,
      phone,
      avatar,
      provider,
      emailVerified: Boolean(sbUser.email_confirmed_at || provider === 'google'),
      createdAt,
    };
  } catch {
    return null;
  }
}

async function resolveWorkerUser(
  req: Request,
  env: WorkerEnv
): Promise<{
  session: WorkerSessionPayload;
  bearerToken: string;
} | null> {
  const authHeader = req.headers.get('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (bearerToken) {
    const sbUser = await verifySupabaseJwt(bearerToken, env);
    if (sbUser) {
      return {
        session: {
          sub: sbUser.id,
          email: sbUser.email,
          name: sbUser.name,
          phone: sbUser.phone,
          avatar: sbUser.avatar,
          provider: sbUser.provider,
          emailVerified: sbUser.emailVerified,
          createdAt: sbUser.createdAt,
          exp: Date.now() + 14 * 24 * 60 * 60 * 1000,
        },
        bearerToken,
      };
    }
  }

  const cookies = parseCookies(req.headers.get('cookie'));
  const sessionToken =
    (req.headers.get('x-cafedesk-session') || '').trim() || cookies[USER_SESSION_COOKIE] || '';
  if (!sessionToken) return null;

  const parsed = await verifyJsonToken<WorkerSessionPayload>(getSigningSecret(env), sessionToken);
  if (parsed && parsed.sub && parsed.email && parsed.exp > Date.now()) {
    return { session: parsed, bearerToken: '' };
  }
  return null;
}

let isolatePlansCache: { plans: SubscriptionPlan[]; loadedAt: number } | null = null;
const PLANS_CACHE_TTL_MS = 45 * 1000;

async function fetchPlansFromSupabaseOrDefault(env: WorkerEnv): Promise<SubscriptionPlan[]> {
  const now = Date.now();
  if (isolatePlansCache && now - isolatePlansCache.loadedAt < PLANS_CACHE_TTL_MS) {
    return isolatePlansCache.plans;
  }
  const { url, publishableKey } = getSupabaseConfig(env);
  try {
    const res = await fetchWithTimeout(
      `${url}/rest/v1/subscription_plans?active=eq.true&order=sort_order.asc`,
      {
        headers: {
          apikey: publishableKey,
          Accept: 'application/json',
        },
      },
      2800
    );
    if (!res.ok) return DEFAULT_PLANS;
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(rows) || rows.length === 0) return DEFAULT_PLANS;
    const mapped = rows.map((r, idx) => ({
      id: String(r.id) as PlanTier,
      name: String(r.name || r.id),
      tagline: String(r.tagline || ''),
      price_inr: Number(r.price_inr ?? 0),
      interval_days: Number(r.interval_days ?? 30),
      badge_text: String(r.badge_text || ''),
      is_recommended: Boolean(r.is_recommended),
      features: Array.isArray(r.features) ? (r.features as string[]) : [],
      permissions:
        r.permissions && typeof r.permissions === 'object'
          ? { ...FREE_PERMISSIONS, ...(r.permissions as Partial<PlanPermissions>) }
          : Number(r.price_inr ?? 0) > 0
            ? { ...PAID_PERMISSIONS }
            : { ...FREE_PERMISSIONS },
      cafe_access_scope: (r.cafe_access_scope === 'specific' ? 'specific' : 'all') as 'all' | 'specific',
      sort_order: Number(r.sort_order ?? idx + 1),
      active: Boolean(r.active ?? true),
      updated_at: r.updated_at ? new Date(String(r.updated_at)).getTime() || Date.now() : Date.now(),
    }));
    isolatePlansCache = { plans: mapped, loadedAt: now };
    return mapped;
  } catch {
    return isolatePlansCache?.plans || DEFAULT_PLANS;
  }
}

function buildFreeSubscription(createdAt: number): UserSubscription {
  return {
    id: 0,
    user_id: 0,
    plan_id: 'free',
    plan_name: 'Free Explorer',
    price_inr: 0,
    subscribed_price_inr: 0,
    status: 'active',
    started_at: createdAt,
    expires_at: null,
    auto_renew: false,
    cancelled_at: null,
    expired: false,
    effective_active: false,
    permissions: { ...FREE_PERMISSIONS },
    updated_at: Date.now(),
  };
}

function mapSupabaseSubRow(
  row: Record<string, unknown>,
  plans: SubscriptionPlan[]
): UserSubscription {
  const now = Date.now();
  const planId = String(row.plan_id || 'free') as PlanTier;
  const rawStatus = String(row.status || 'active') as UserSubscription['status'];
  const startedAt = row.started_at ? new Date(String(row.started_at)).getTime() : now;
  const expiresAt = row.expires_at ? new Date(String(row.expires_at)).getTime() : null;
  const cancelledAt = row.cancelled_at ? new Date(String(row.cancelled_at)).getTime() : null;
  const expiredAt = row.expired_at ? new Date(String(row.expired_at)).getTime() : null;
  const suspendedAt = row.suspended_at ? new Date(String(row.suspended_at)).getTime() : null;
  const updatedAt = row.updated_at ? new Date(String(row.updated_at)).getTime() : now;

  const isExpired =
    rawStatus === 'expired' ||
    (planId !== 'free' && expiresAt !== null && expiresAt <= now);
  const isSuspended = rawStatus === 'suspended';
  const effectiveActive =
    planId !== 'free' &&
    !isExpired &&
    !isSuspended &&
    (rawStatus === 'active' || rawStatus === 'cancelled') &&
    (expiresAt === null || expiresAt > now);
  const matchedPlan = plans.find((p) => p.id === planId);
  const priceInr = Number(row.subscribed_price_inr ?? matchedPlan?.price_inr ?? 0);

  return {
    id: Number(row.id ?? 1),
    user_id: 0,
    plan_id: isExpired ? 'free' : planId,
    plan_name: isExpired ? 'Free Explorer' : matchedPlan?.name || planId,
    price_inr: isExpired ? 0 : priceInr,
    subscribed_price_inr: isExpired ? 0 : priceInr,
    status: isExpired ? 'expired' : rawStatus,
    started_at: startedAt,
    expires_at: expiresAt,
    auto_renew: Boolean(row.auto_renew),
    cancelled_at: cancelledAt,
    expired: isExpired,
    expired_from_plan: isExpired ? planId : (row.expired_from_plan ? String(row.expired_from_plan) : null),
    expired_from_plan_name: isExpired ? matchedPlan?.name || planId : null,
    expired_at: isExpired ? expiredAt || expiresAt : null,
    suspended_at: suspendedAt,
    effective_active: effectiveActive,
    permissions: effectiveActive
      ? matchedPlan?.permissions || { ...PAID_PERMISSIONS }
      : { ...FREE_PERMISSIONS },
    updated_at: updatedAt,
  };
}

async function fetchUserSubscriptionFromSupabase(
  env: WorkerEnv,
  session: WorkerSessionPayload,
  bearerToken: string,
  plans: SubscriptionPlan[]
): Promise<{ subscription: UserSubscription; accountSuspended: boolean }> {
  const { url, publishableKey, serviceRoleKey } = getSupabaseConfig(env);
  const authKey = serviceRoleKey || bearerToken;

  if (!authKey) {
    return { subscription: buildFreeSubscription(session.createdAt), accountSuspended: false };
  }

  try {
    const profileRes = await fetchWithTimeout(
      `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(session.sub)}&select=account_status`,
      {
        headers: {
          apikey: serviceRoleKey || publishableKey,
          Authorization: `Bearer ${authKey}`,
          Accept: 'application/json',
        },
      },
      2800
    );
    if (profileRes.ok) {
      const profiles = (await profileRes.json()) as Array<{ account_status?: string }>;
      if (profiles[0]?.account_status === 'suspended') {
        return {
          subscription: {
            ...buildFreeSubscription(session.createdAt),
            status: 'suspended',
          },
          accountSuspended: true,
        };
      }
    }

    const subRes = await fetchWithTimeout(
      `${url}/rest/v1/user_subscriptions?user_id=eq.${encodeURIComponent(session.sub)}&select=*`,
      {
        headers: {
          apikey: serviceRoleKey || publishableKey,
          Authorization: `Bearer ${authKey}`,
          Accept: 'application/json',
        },
      },
      2800
    );
    if (!subRes.ok) {
      return { subscription: buildFreeSubscription(session.createdAt), accountSuspended: false };
    }
    const rows = (await subRes.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(rows) || !rows[0]) {
      return { subscription: buildFreeSubscription(session.createdAt), accountSuspended: false };
    }
    return {
      subscription: mapSupabaseSubRow(rows[0], plans),
      accountSuspended: false,
    };
  } catch {
    return { subscription: buildFreeSubscription(session.createdAt), accountSuspended: false };
  }
}

async function ensureSupabaseProfileExists(
  env: WorkerEnv,
  session: WorkerSessionPayload
): Promise<void> {
  await supabaseServiceRest(env, 'profiles?on_conflict=id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({
      id: session.sub,
      full_name: session.name,
      email: session.email,
      phone: session.phone,
      avatar_url: session.avatar,
      auth_provider: session.provider,
      email_verified: session.emailVerified,
      last_login_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }),
  }).catch(() => {});
}

function buildWorkerUserProfile(session: WorkerSessionPayload): UserProfile {
  return {
    id: 1,
    supabase_id: session.sub,
    name: session.name,
    email: session.email,
    phone: session.phone,
    avatar_url: session.avatar,
    auth_provider: session.provider,
    email_verified: session.emailVerified,
    status: 'active',
    last_login_at: Date.now(),
    created_at: session.createdAt,
  };
}

async function createRazorpayOrderApi(
  keyId: string,
  keySecret: string,
  payload: { amount: number; currency: string; receipt: string; notes: Record<string, string> }
): Promise<
  | { ok: true; id: string; amount: number; currency: string }
  | { ok: false; status: number; message: string }
> {
  const auth = btoa(`${keyId}:${keySecret}`);
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (!res.ok || !data.id) {
    const errObj = data.error as { description?: string } | undefined;
    return {
      ok: false,
      status: res.status || 502,
      message: cleanStr(errObj?.description || 'Razorpay API request failed.', 240),
    };
  }
  return {
    ok: true,
    id: String(data.id),
    amount: Number(data.amount ?? payload.amount),
    currency: String(data.currency || payload.currency),
  };
}

async function verifyRazorpaySignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string
): Promise<boolean> {
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = await hmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
  return timingSafeEqualStr(expected, signature.trim());
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    try {
      return await handleWorkerFetch(request, env);
    } catch {
      let isHttps = false;
      const pathname = (() => {
        try {
          const parsed = new URL(request.url);
          isHttps = parsed.protocol === 'https:';
          return parsed.pathname;
        } catch {
          return '/';
        }
      })();
      if (pathname.startsWith('/api/')) {
        const errHeaders = new Headers({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        applySecurityHeaders(errHeaders, isHttps);
        return new Response(JSON.stringify({ error: 'Internal server error.' }), {
          status: 500,
          headers: errHeaders,
        });
      }
      const errHeaders = new Headers({ 'Content-Type': 'text/plain; charset=utf-8' });
      applySecurityHeaders(errHeaders, isHttps);
      return new Response('Service temporarily unavailable. Please retry in a moment.', {
        status: 503,
        headers: errHeaders,
      });
    }
  },
};

async function handleWorkerFetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const isHttps = url.protocol === 'https:';
    const canonicalBase =
      url.hostname === 'cafedesk.space' || url.hostname === 'www.cafedesk.space'
        ? 'https://cafedesk.space'
        : url.origin;

    if (!pathname.startsWith('/api/')) {
      // 1. Canonical host & HTTPS enforcement (www / http -> https://cafedesk.space)
      if (
        url.hostname === 'www.cafedesk.space' ||
        (url.hostname === 'cafedesk.space' && url.protocol === 'http:')
      ) {
        return Response.redirect(`https://cafedesk.space${pathname}${url.search}`, 301);
      }

      // Block direct access to sensitive config, database, or internal files
      const lowerPath = pathname.toLowerCase();
      if (
        /^\/\.(?!well-known\/)/i.test(lowerPath) ||
        lowerPath.startsWith('/server/') ||
        lowerPath.startsWith('/data/') ||
        lowerPath.startsWith('/supabase/') ||
        lowerPath === '/server.ts' ||
        lowerPath === '/worker.ts' ||
        lowerPath === '/vite.config.ts' ||
        lowerPath === '/walkthrough.md' ||
        lowerPath === '/metadata.json' ||
        lowerPath === '/package.json' ||
        lowerPath === '/package-lock.json' ||
        lowerPath === '/bun.lock' ||
        lowerPath === '/tsconfig.json' ||
        lowerPath === '/wrangler.jsonc' ||
        /\.(?:db|db-wal|db-shm|sqlite|sqlite3|sql|bak)$/i.test(lowerPath)
      ) {
        return new Response('Not found', { status: 404 });
      }

      // 2. Fast pass-through for static Vite assets, images, fonts & metadata files
      const isStaticAssetPath =
        pathname !== '/robots.txt' &&
        pathname !== '/sitemap.xml' &&
        (pathname.startsWith('/assets/') ||
          pathname.startsWith('/src/assets/') ||
          /\.(?:js|mjs|css|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot|json|map|txt|pdf|avif|xml)$/i.test(
            pathname
          ));

      if (isStaticAssetPath) {
        const assetRes = await env.ASSETS.fetch(request);
        const secureRes = new Response(assetRes.body, assetRes);
        if (assetRes.ok) {
          if (!secureRes.headers.has('Cache-Control')) {
            if (pathname.startsWith('/assets/') && !pathname.startsWith('/assets/cafes/')) {
              secureRes.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
            } else {
              secureRes.headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
            }
          }
        }
        applySecurityHeaders(secureRes.headers, isHttps);
        return secureRes;
      }

      // 3. Load SEO & Catalog context (Supabase KV + 45s per-isolate cache + bundled baseline)
      const sbCfg = getSupabaseConfig(env);
      const seoCtx = await loadWorkerSeoDataContext({
        supabaseUrl: sbCfg.url,
        authKey: sbCfg.serviceRoleKey || sbCfg.publishableKey,
        fallbackSettings: buildWorkerFallbackSettings(),
      });

      // 4. Dynamic /robots.txt
      if (pathname === '/robots.txt') {
        const headers = new Headers({
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        });
        applySecurityHeaders(headers, isHttps);
        return new Response(
          generateWorkerRobotsTxt(canonicalBase, seoCtx.settings.seo_allow_indexing),
          { status: 200, headers }
        );
      }

      // 5. Dynamic /sitemap.xml
      if (pathname === '/sitemap.xml') {
        const headers = new Headers({
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=60, must-revalidate',
        });
        applySecurityHeaders(headers, isHttps);
        return new Response(generateWorkerSitemapXml(canonicalBase, seoCtx), {
          status: 200,
          headers,
        });
      }

      // 6. Canonical trailing-slash & legacy 301 redirects (GET/HEAD)
      if (request.method === 'GET' || request.method === 'HEAD') {
        const cleanPath = normalizeWorkerPath(pathname);
        if (pathname.length > 1 && pathname.endsWith('/') && cleanPath.startsWith('/')) {
          return Response.redirect(`${canonicalBase}${cleanPath}${url.search}`, 301);
        }

        if (cleanPath === '/locations') {
          return Response.redirect(`${canonicalBase}/discover${url.search}`, 301);
        }
        if (cleanPath.startsWith('/locations/')) {
          const rest = cleanPath.slice('/locations/'.length);
          if (rest && !rest.includes('/')) {
            return Response.redirect(
              `${canonicalBase}/cafe/${encodeURIComponent(decodeURIComponent(rest))}`,
              301
            );
          }
        }

        const matchedRedirect = seoCtx.redirects.find(
          (r) => r.active && normalizeWorkerPath(r.source_path) === cleanPath
        );
        if (matchedRedirect && matchedRedirect.target_path) {
          const tgt = matchedRedirect.target_path;
          if (!tgt.startsWith('//') && (tgt.startsWith('/') || /^https?:\/\//i.test(tgt))) {
            const absTarget = tgt.startsWith('/') ? `${canonicalBase}${tgt}` : tgt;
            if (normalizeWorkerPath(tgt) !== cleanPath) {
              return Response.redirect(absTarget, matchedRedirect.status_code === 302 ? 302 : 301);
            }
          }
        }

        // 7. Route-specific SSR HTML shell (<head> + JSON-LD + semantic #root content)
        const seoPayload = resolveWorkerRouteSeoHtmlPayload(
          cleanPath,
          url.searchParams,
          canonicalBase,
          seoCtx
        );

        const assetRes = await env.ASSETS.fetch(
          new Request(`${url.origin}/index.html`, { method: 'GET' })
        );
        const baseHtml = assetRes.ok
          ? await assetRes.text()
          : '<!doctype html><html lang="en"><head><meta charset="UTF-8" /></head><body><div id="root"></div></body></html>';

        const renderedHtml = injectWorkerSeoIntoHtml(baseHtml, seoPayload);
        const headers = new Headers({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control':
            seoPayload.status === 404 || seoPayload.robots === 'noindex,nofollow'
              ? 'no-store'
              : 'public, max-age=0, must-revalidate',
        });
        if (seoPayload.robots !== 'index,follow') {
          headers.set('X-Robots-Tag', seoPayload.robots);
        }
        applySecurityHeaders(headers, isHttps);
        return new Response(request.method === 'HEAD' ? null : renderedHtml, {
          status: seoPayload.status,
          headers,
        });
      }

      const assetRes = await env.ASSETS.fetch(request);
      const secureRes = new Response(assetRes.body, assetRes);
      applySecurityHeaders(secureRes.headers, isHttps);
      return secureRes;
    }

    if (request.method === 'OPTIONS') {
      const optHeaders = new Headers(corsHeadersFor(request, env));
      applySecurityHeaders(optHeaders, isHttps);
      return new Response(null, { status: 204, headers: optHeaders });
    }

    const originHeader = request.headers.get('origin');
    const isWebhookRoute = pathname === '/api/billing/webhook/razorpay';
    if (request.method !== 'GET' && request.method !== 'HEAD' && !isWebhookRoute) {
      if (originHeader && !isAllowedCorsOrigin(originHeader, request.url, env)) {
        return jsonResponse(request, env, { error: 'Origin not allowed.' }, 403);
      }
      if (!originHeader) {
        const cookies = parseCookies(request.headers.get('cookie'));
        const hasSessionCookie = Boolean(cookies[USER_SESSION_COOKIE]);
        const hasTokenHeader = Boolean(
          request.headers.get('x-cafedesk-session') || request.headers.get('authorization')
        );
        if (hasSessionCookie && !hasTokenHeader) {
          const secFetchSite = (request.headers.get('sec-fetch-site') || '').toLowerCase();
          if (secFetchSite === 'cross-site') {
            return jsonResponse(request, env, { error: 'Origin not allowed.' }, 403);
          }
          const referer = request.headers.get('referer');
          if (referer) {
            try {
              const refOrigin = new URL(referer).origin;
              if (!isAllowedCorsOrigin(refOrigin, request.url, env)) {
                return jsonResponse(request, env, { error: 'Origin not allowed.' }, 403);
              }
            } catch {
              return jsonResponse(request, env, { error: 'Origin not allowed.' }, 403);
            }
          }
        }
      }
    }

    const secret = getSigningSecret(env);

    // Health check
    if (pathname === '/api/health' && request.method === 'GET') {
      const { enabled: razorpayConfigured } = getRazorpayCredentials(env);
      return jsonResponse(request, env, {
        ok: true,
        runtime: 'cloudflare-worker',
        razorpayConfigured,
      });
    }

    // Analytics visit
    if (pathname === '/api/analytics/visit' && request.method === 'POST') {
      return jsonResponse(request, env, { ok: true });
    }

    // Platform analytics event tracking
    if (pathname === '/api/analytics/event' && request.method === 'POST') {
      const ip = getWorkerClientIp(request);
      const rl = checkWorkerRateLimit(`evt:${ip}`, 120, 60 * 1000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false }, 429);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const allowed = new Set([
        'homepage_visit',
        'search_performed',
        'cafe_card_click',
        'login_page_view',
        'google_login_attempt',
        'registration_success',
        'subscription_upgrade',
        'wishlist_add',
        'cafe_suggestion',
      ]);
      const eventName = cleanStr(body.event, 60);
      if (!allowed.has(eventName)) {
        return jsonResponse(request, env, { error: 'Unsupported analytics event.' }, 400);
      }
      await supabaseServiceRest(env, 'analytics_events', {
        method: 'POST',
        body: JSON.stringify({
          event_name: eventName,
          label: cleanStr(body.label, 200),
          path: cleanStr(body.path, 200),
          meta_json:
            body.meta && typeof body.meta === 'object' ? body.meta : {},
        }),
      }).catch(() => {});
      return jsonResponse(request, env, { ok: true });
    }

    // Cafe suggestions & public submissions
    if (pathname === '/api/submissions' && request.method === 'POST') {
      const ip = getWorkerClientIp(request);
      const rl = checkWorkerRateLimit(`submit:${ip}`, 15, 15 * 60 * 1000);
      if (!rl.allowed) {
        return jsonResponse(
          request,
          env,
          { error: `Too many submissions. Please wait ${rl.retryAfterSec} seconds.` },
          429
        );
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const type = cleanStr(body.type, 40);
      const allowedTypes = new Set([
        'contact_enquiry',
        'cafe_suggest',
        'cafe_update',
        'owner_enquiry',
        'newsletter',
      ]);
      if (!allowedTypes.has(type)) {
        return jsonResponse(request, env, { error: 'Invalid submission type.' }, 400);
      }
      const cafeName = cleanStr(body.cafeName, 140);
      const area = cleanStr(body.area, 80);
      const contactName = cleanStr(body.contactName, 100);
      const contactInfo = cleanStr(body.contactInfo, 180);
      const plan = cleanStr(body.plan, 60);
      const notes = cleanStr(body.notes, 2000);
      const mapOrAddress = cleanStr(body.mapOrAddress, 300);
      const websiteUrlRaw = cleanStr(body.websiteUrl, 400);
      let websiteUrl = '';
      if (websiteUrlRaw) {
        try {
          const parsedUrl = new URL(websiteUrlRaw);
          if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
            websiteUrl = websiteUrlRaw;
          } else {
            return jsonResponse(request, env, { error: 'Website link must start with http:// or https://.' }, 400);
          }
        } catch {
          return jsonResponse(request, env, { error: 'Website link must start with http:// or https://.' }, 400);
        }
      }
      if (type === 'newsletter' && (!contactInfo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactInfo))) {
        return jsonResponse(request, env, { error: 'Please enter a valid email address.' }, 400);
      }
      if (type === 'cafe_suggest' && (!cafeName || (!area && !mapOrAddress))) {
        return jsonResponse(
          request,
          env,
          { error: 'Cafe name and location/area or Google Maps link are required.' },
          400
        );
      }
      const photos = (Array.isArray(body.photos) ? body.photos.slice(0, 6) : [])
        .map((p) => String(p ?? '').trim())
        .filter((s) => /^https?:\/\//i.test(s) || /^data:image\/(?:png|jpeg|webp);base64,/i.test(s))
        .map((s) => s.slice(0, 120000));

      const payload = {
        mapOrAddress,
        websiteUrl,
        photos,
        wifiAndSockets: cleanStr(body.wifiAndSockets, 200),
        email: cleanStr(body.email, 160),
        notes,
      };
      const ins = await supabaseServiceRest(env, 'cafe_submissions', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          type,
          cafe_name: cafeName || null,
          area: area || null,
          contact_name: contactName || null,
          contact_info: contactInfo || null,
          plan: plan || null,
          website_url: websiteUrl,
          photos_json: photos,
          payload_json: payload,
          status: 'new',
        }),
      });
      if (type === 'cafe_suggest') {
        await supabaseServiceRest(env, 'analytics_events', {
          method: 'POST',
          body: JSON.stringify({
            event_name: 'cafe_suggestion',
            label: cafeName || area || 'Cafe suggestion',
            path: '/submit-cafe',
            meta_json: { area, hasWebsite: Boolean(websiteUrl), photos: photos.length },
          }),
        }).catch(() => {});
      }
      const created = ins?.ok ? ((await ins.json().catch(() => [])) as Array<{ id?: number }>) : [];
      return jsonResponse(request, env, { ok: true, id: created[0]?.id ?? Date.now() }, 201);
    }

    // Bookings disabled across platform
    if (pathname === '/api/bookings' && request.method === 'POST') {
      return jsonResponse(
        request,
        env,
        {
          error: 'Table and workspace bookings are not offered on CafeDesk. Explore cafes freely and visit in person.',
          code: 'BOOKINGS_DISABLED',
        },
        403
      );
    }

    // Subscription Plans + Razorpay status (never exposes keySecret)
    if (pathname === '/api/plans' && request.method === 'GET') {
      const plans = await fetchPlansFromSupabaseOrDefault(env);
      const { keyId, enabled } = getRazorpayCredentials(env);
      const res = jsonResponse(request, env, {
        plans,
        razorpayEnabled: enabled,
        razorpayKeyId: enabled ? keyId : '',
      });
      res.headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return res;
    }

    // Auth: Exchange Supabase JWT for Worker session cookie & token
    if (pathname === '/api/auth/supabase-exchange' && request.method === 'POST') {
      const ip = getWorkerClientIp(request);
      const rl = checkWorkerRateLimit(`worker-auth-exchange:${ip}`, 20, 15 * 60 * 1000);
      if (!rl.allowed) {
        return jsonResponse(
          request,
          env,
          { error: `Too many sign-in attempts. Please wait ${rl.retryAfterSec} seconds.` },
          429
        );
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const authHeader = request.headers.get('authorization') || '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const accessToken = cleanStr(body.accessToken || bearer, 8192);
      if (!accessToken) {
        return jsonResponse(request, env, { error: 'Supabase access token is required.' }, 400);
      }

      const sbUser = await verifySupabaseJwt(accessToken, env);
      if (!sbUser) {
        return jsonResponse(
          request,
          env,
          { error: 'Invalid or expired Supabase authentication session.' },
          401
        );
      }

      const requestedName = cleanStr(body.fullName, 80);
      const requestedPhone = cleanStr(body.phone, 24);
      const now = Date.now();
      const sessionPayload: WorkerSessionPayload = {
        sub: sbUser.id,
        email: sbUser.email,
        name: requestedName || sbUser.name,
        phone: requestedPhone || sbUser.phone,
        avatar: sbUser.avatar,
        provider: sbUser.provider,
        emailVerified: sbUser.emailVerified,
        createdAt: sbUser.createdAt,
        exp: now + 14 * 24 * 60 * 60 * 1000,
      };

      const plans = await fetchPlansFromSupabaseOrDefault(env);
      const { subscription, accountSuspended } = await fetchUserSubscriptionFromSupabase(
        env,
        sessionPayload,
        accessToken,
        plans
      );
      if (accountSuspended) {
        return jsonResponse(
          request,
          env,
          { error: 'Your account has been suspended by an administrator. Please contact support.' },
          403
        );
      }

      await ensureSupabaseProfileExists(env, sessionPayload);
      const sessionToken = await signJsonToken(secret, sessionPayload);
      const savedCafes = await fetchWorkerSavedCafes(
        env,
        {
          cleanStr,
          jsonResponse,
          supabaseServiceRest,
          resolveWorkerUser,
          loadCatalogAndSettings: (e) =>
            getWorkerCatalogAndSettings(e, {
              cleanStr,
              getSupabaseConfig,
              getSigningSecret,
              jsonResponse,
              parseCookies,
              buildCookieHeader,
              signJsonToken,
              verifyJsonToken,
              supabaseServiceRest,
              randomHex,
              timingSafeEqualStr,
            }),
          resolveSubscriptionForUser: async (e, s, bt) =>
            (await fetchUserSubscriptionFromSupabase(e, s as WorkerSessionPayload, bt, plans)).subscription,
          requireAdmin: async () => ({ ok: false, response: new Response('Forbidden', { status: 403 }) }),
        },
        sessionPayload.sub
      );

      return jsonResponse(
        request,
        env,
        {
          authenticated: true,
          user: buildWorkerUserProfile(sessionPayload),
          subscription,
          savedCafes,
          collections: [],
          csrfToken: randomHex(16),
          sessionToken,
        },
        200,
        [buildCookieHeader(USER_SESSION_COOKIE, sessionToken, 14 * 24 * 60 * 60, isHttps)]
      );
    }

    // Auth: Me
    if (pathname === '/api/auth/me' && request.method === 'GET') {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(request, env, { authenticated: false });
      }
      const plans = await fetchPlansFromSupabaseOrDefault(env);
      const { subscription, accountSuspended } = await fetchUserSubscriptionFromSupabase(
        env,
        resolved.session,
        resolved.bearerToken,
        plans
      );
      if (accountSuspended) {
        return jsonResponse(
          request,
          env,
          {
            authenticated: false,
            suspended: true,
            error: 'Your account has been suspended. Please contact support.',
          },
          200,
          [buildCookieHeader(USER_SESSION_COOKIE, '', 0, isHttps)]
        );
      }
      const savedCafes = await fetchWorkerSavedCafes(
        env,
        {
          cleanStr,
          jsonResponse,
          supabaseServiceRest,
          resolveWorkerUser,
          loadCatalogAndSettings: (e) =>
            getWorkerCatalogAndSettings(e, {
              cleanStr,
              getSupabaseConfig,
              getSigningSecret,
              jsonResponse,
              parseCookies,
              buildCookieHeader,
              signJsonToken,
              verifyJsonToken,
              supabaseServiceRest,
              randomHex,
              timingSafeEqualStr,
            }),
          resolveSubscriptionForUser: async (e, s, bt) =>
            (await fetchUserSubscriptionFromSupabase(e, s as WorkerSessionPayload, bt, plans)).subscription,
          requireAdmin: async () => ({ ok: false, response: new Response('Forbidden', { status: 403 }) }),
        },
        resolved.session.sub
      );
      return jsonResponse(request, env, {
        authenticated: true,
        user: buildWorkerUserProfile(resolved.session),
        subscription,
        savedCafes,
        collections: [],
        csrfToken: randomHex(16),
      });
    }

    // Auth: Logout
    if (pathname === '/api/auth/logout' && request.method === 'POST') {
      return jsonResponse(
        request,
        env,
        { ok: true },
        200,
        [buildCookieHeader(USER_SESSION_COOKIE, '', 0, isHttps)]
      );
    }

    // Razorpay Standard Endpoint 1: Create Order
    if (pathname === '/api/create-order' && request.method === 'POST') {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(
          request,
          env,
          { error: 'Please sign in to your Cafe Desk account.' },
          401
        );
      }

      const ip = getWorkerClientIp(request);
      const rl = checkWorkerRateLimit(`worker-create-order:${resolved.session.sub}:${ip}`, 15, 15 * 60 * 1000);
      if (!rl.allowed) {
        return jsonResponse(
          request,
          env,
          { error: `Too many order requests. Retry in ${rl.retryAfterSec} seconds.` },
          429
        );
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const amount = Math.round(Number(body.amount));
      if (!Number.isInteger(amount) || amount < 100 || amount > 10_000_000) {
        return jsonResponse(
          request,
          env,
          { error: 'Order amount must be between ₹1.00 and ₹1,00,000.' },
          400
        );
      }

      const currencyRaw = cleanStr(body.currency || 'INR', 8).toUpperCase();
      const currency = /^[A-Z]{3}$/.test(currencyRaw) ? currencyRaw : 'INR';
      const receipt = cleanStr(body.receipt || makeReceiptNumber(), 40) || makeReceiptNumber();

      const { keyId, keySecret } = getRazorpayCredentials(env);
      if (!keyId || !keySecret) {
        return jsonResponse(
          request,
          env,
          { error: 'Payment gateway is temporarily unavailable.' },
          503
        );
      }

      const rzpOrder = await createRazorpayOrderApi(keyId, keySecret, {
        amount,
        currency,
        receipt,
        notes: {
          user_id: resolved.session.sub,
          email: resolved.session.email,
        },
      });
      if (!rzpOrder.ok) {
        return jsonResponse(
          request,
          env,
          {
            error:
              rzpOrder.status === 401
                ? 'Payment gateway authentication failed.'
                : rzpOrder.message,
          },
          rzpOrder.status === 401 ? 401 : 502
        );
      }

      return jsonResponse(request, env, {
        order_id: rzpOrder.id,
        amount: rzpOrder.amount,
        currency: rzpOrder.currency,
        key_id: keyId,
      });
    }

    // Razorpay Standard Endpoint 2: Verify Payment Signature
    if (pathname === '/api/verify-payment' && request.method === 'POST') {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(
          request,
          env,
          { verified: false, error: 'Please sign in to your Cafe Desk account.' },
          401
        );
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const orderId = cleanStr(body.razorpay_order_id || body.order_id, 120);
      const paymentId = cleanStr(body.razorpay_payment_id || body.payment_id, 120);
      const signature = cleanStr(body.razorpay_signature || body.signature, 256);

      if (!orderId || !paymentId || !signature) {
        return jsonResponse(
          request,
          env,
          {
            verified: false,
            error: 'razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.',
          },
          400
        );
      }

      const { keySecret } = getRazorpayCredentials(env);
      if (!keySecret) {
        return jsonResponse(
          request,
          env,
          { verified: false, error: 'RAZORPAY_KEY_SECRET is not configured on the backend.' },
          503
        );
      }

      const valid = await verifyRazorpaySignature(orderId, paymentId, signature, keySecret);
      if (!valid) {
        return jsonResponse(
          request,
          env,
          { verified: false, error: 'Payment signature verification failed.' },
          400
        );
      }

      return jsonResponse(request, env, {
        verified: true,
        order_id: orderId,
        payment_id: paymentId,
      });
    }

    // Subscription Billing 1: Create Razorpay Order
    if (pathname === '/api/billing/checkout/create-order' && request.method === 'POST') {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(
          request,
          env,
          { error: 'Please sign in to your Cafe Desk account.' },
          401
        );
      }

      const ip = getWorkerClientIp(request);
      const rl = checkWorkerRateLimit(`worker-checkout:${resolved.session.sub}:${ip}`, 20, 15 * 60 * 1000);
      if (!rl.allowed) {
        return jsonResponse(
          request,
          env,
          { error: `Too many checkout attempts. Please wait ${rl.retryAfterSec} seconds.` },
          429
        );
      }

      const { keyId, keySecret } = getRazorpayCredentials(env);
      if (!keyId || !keySecret) {
        return jsonResponse(
          request,
          env,
          { error: 'Payment gateway is temporarily unavailable.' },
          503
        );
      }

      const { serviceRoleKey } = getSupabaseConfig(env);
      if (!serviceRoleKey) {
        return jsonResponse(
          request,
          env,
          { error: 'Billing persistence is temporarily unavailable.' },
          503
        );
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const planId = cleanStr(body.planId, 40) as PlanTier;
      const methodRaw = cleanStr(body.method, 20);
      const method =
        methodRaw === 'card' || methodRaw === 'netbanking' || methodRaw === 'upi' ? methodRaw : 'upi';

      const plans = await fetchPlansFromSupabaseOrDefault(env);
      const targetPlan = plans.find((p) => p.id === planId);
      if (!targetPlan || !targetPlan.active || targetPlan.price_inr <= 0 || targetPlan.id === 'free') {
        return jsonResponse(
          request,
          env,
          { error: 'Select an active paid subscription plan to upgrade.' },
          400
        );
      }

      const amountInr = targetPlan.price_inr;
      const amountPaise = Math.round(amountInr * 100);
      if (amountPaise < 100) {
        return jsonResponse(
          request,
          env,
          { error: 'Minimum payable amount is ₹1.00 (100 paise).' },
          400
        );
      }

      const receiptNumber = makeReceiptNumber();
      const rzpOrder = await createRazorpayOrderApi(keyId, keySecret, {
        amount: amountPaise,
        currency: 'INR',
        receipt: receiptNumber,
        notes: {
          user_id: resolved.session.sub,
          plan_id: planId,
          email: resolved.session.email,
        },
      });

      if (!rzpOrder.ok) {
        return jsonResponse(
          request,
          env,
          {
            error:
              rzpOrder.status === 401
                ? 'Payment gateway authentication failed.'
                : rzpOrder.message,
          },
          rzpOrder.status === 401 ? 401 : 502
        );
      }

      await ensureSupabaseProfileExists(env, resolved.session);

      const paymentInsertRes = await supabaseServiceRest(env, 'payments', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          receipt_number: receiptNumber,
          user_id: resolved.session.sub,
          plan_id: planId,
          amount_inr: amountInr,
          currency: 'INR',
          method,
          provider: 'razorpay',
          provider_order_id: rzpOrder.id,
          status: 'created',
        }),
      }).catch(() => null);

      if (!paymentInsertRes?.ok) {
        return jsonResponse(
          request,
          env,
          { error: 'Could not initialize payment order record. Please try again.' },
          503
        );
      }
      const inserted = (await paymentInsertRes.json().catch(() => [])) as Array<{ id?: number }>;
      if (!inserted[0]?.id) {
        return jsonResponse(
          request,
          env,
          { error: 'Could not confirm payment order record. Please try again.' },
          503
        );
      }
      const paymentRowId = Number(inserted[0].id);

      const now = Date.now();
      const durationDays = Math.max(1, targetPlan.interval_days || 30);
      const orderToken = await signJsonToken(secret, {
        orderId: rzpOrder.id,
        paymentId: paymentRowId,
        receiptNumber,
        userId: resolved.session.sub,
        planId,
        planName: targetPlan.name,
        amountInr,
        durationDays,
        createdAt: now,
        exp: now + 60 * 60 * 1000,
      } satisfies WorkerOrderTokenPayload);

      return jsonResponse(request, env, {
        mode: 'razorpay',
        keyId,
        orderId: rzpOrder.id,
        paymentId: paymentRowId,
        receiptNumber,
        amountInr,
        amountPaise,
        currency: 'INR',
        plan: targetPlan,
        orderToken,
      });
    }

    // Subscription Billing 2: Verify Razorpay Signature & Activate Subscription in Supabase
    if (pathname === '/api/billing/checkout/verify' && request.method === 'POST') {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(
          request,
          env,
          { error: 'Please sign in to your Cafe Desk account.' },
          401
        );
      }

      const { keySecret } = getRazorpayCredentials(env);
      const { serviceRoleKey } = getSupabaseConfig(env);
      if (!keySecret || !serviceRoleKey) {
        return jsonResponse(
          request,
          env,
          { error: 'Payment verification credentials are not configured on the backend.' },
          503
        );
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const orderId = cleanStr(body.orderId || body.razorpay_order_id, 120);
      const razorpayPaymentId = cleanStr(
        body.razorpayPaymentId || body.razorpay_payment_id,
        120
      );
      const razorpaySignature = cleanStr(
        body.razorpaySignature || body.razorpay_signature,
        256
      );
      const orderToken = cleanStr(body.orderToken, 4096);
      const methodRaw = cleanStr(body.method, 20);
      const method =
        methodRaw === 'card' || methodRaw === 'netbanking' || methodRaw === 'upi' ? methodRaw : 'upi';

      if (!orderId || !razorpayPaymentId || !razorpaySignature) {
        return jsonResponse(
          request,
          env,
          { error: 'Missing razorpay_order_id, razorpay_payment_id, or razorpay_signature.' },
          400
        );
      }

      // Resolve order record from Supabase `payments` or HMAC-signed orderToken
      let orderMeta: WorkerOrderTokenPayload | null = null;
      if (orderToken) {
        const parsed = await verifyJsonToken<WorkerOrderTokenPayload>(secret, orderToken);
        if (parsed && parsed.orderId === orderId && parsed.userId === resolved.session.sub && parsed.exp >= Date.now()) {
          orderMeta = parsed;
        }
      }

      const paymentLookupRes = await supabaseServiceRest(
        env,
        `payments?provider_order_id=eq.${encodeURIComponent(orderId)}&user_id=eq.${encodeURIComponent(resolved.session.sub)}&select=*`
      ).catch(() => null);

      const dbPaymentRows = paymentLookupRes?.ok
        ? ((await paymentLookupRes.json().catch(() => [])) as Array<Record<string, unknown>>)
        : [];
      const dbPayment = dbPaymentRows[0];

      const plans = await fetchPlansFromSupabaseOrDefault(env);

      if (dbPayment && dbPayment.status === 'paid') {
        const { subscription } = await fetchUserSubscriptionFromSupabase(
          env,
          resolved.session,
          resolved.bearerToken,
          plans
        );
        return jsonResponse(request, env, {
          ok: true,
          authenticated: true,
          user: buildWorkerUserProfile(resolved.session),
          subscription,
          savedCafes: [],
          collections: [],
          csrfToken: randomHex(16),
          payment: {
            id: Number(dbPayment.id),
            receipt_number: String(dbPayment.receipt_number),
            plan_id: String(dbPayment.plan_id),
            amount_inr: Number(dbPayment.amount_inr),
            method: String(dbPayment.method),
            provider_payment_id: String(dbPayment.provider_payment_id),
            status: String(dbPayment.status),
            created_at: new Date(String(dbPayment.created_at)).getTime() || Date.now(),
          },
        });
      }

      if (!dbPayment) {
        return jsonResponse(request, env, { error: 'Payment order not found or expired.' }, 404);
      }
      if (orderToken && orderMeta && orderMeta.orderId !== orderId) {
        return jsonResponse(request, env, { error: 'Payment order mismatch.' }, 400);
      }

      // Cryptographic HMAC-SHA256 verification of Razorpay signature
      const signatureValid = await verifyRazorpaySignature(
        orderId,
        razorpayPaymentId,
        razorpaySignature,
        keySecret
      );
      if (!signatureValid) {
        await supabaseServiceRest(
          env,
          `payments?provider_order_id=eq.${encodeURIComponent(orderId)}&user_id=eq.${encodeURIComponent(resolved.session.sub)}&status=eq.created`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'failed',
              failure_reason: 'Invalid Razorpay signature',
              updated_at: new Date().toISOString(),
            }),
          }
        ).catch(() => {});
        return jsonResponse(
          request,
          env,
          { error: 'Payment signature verification failed.' },
          400
        );
      }

      const planId = String(dbPayment.plan_id) as PlanTier;
      const plan = plans.find((p) => p.id === planId);
      const amountInr = Number(dbPayment.amount_inr);
      const receiptNumber = String(dbPayment.receipt_number);
      const paymentId = Number(dbPayment.id);
      const durationDays = Math.max(1, plan?.interval_days || orderMeta?.durationDays || 30);

      // 1. Atomic single-winner claim on payment record (prevents replay / double extension)
      const claimRes = await supabaseServiceRest(
        env,
        `payments?provider_order_id=eq.${encodeURIComponent(orderId)}&user_id=eq.${encodeURIComponent(resolved.session.sub)}&status=neq.paid`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            status: 'paid',
            method,
            provider_payment_id: razorpayPaymentId,
            failure_reason: '',
            updated_at: new Date().toISOString(),
          }),
        }
      ).catch(() => null);

      const claimedRows = claimRes?.ok
        ? ((await claimRes.json().catch(() => [])) as Array<Record<string, unknown>>)
        : [];
      if (claimedRows.length === 0) {
        const { subscription } = await fetchUserSubscriptionFromSupabase(
          env,
          resolved.session,
          resolved.bearerToken,
          plans
        );
        return jsonResponse(request, env, {
          ok: true,
          authenticated: true,
          user: buildWorkerUserProfile(resolved.session),
          subscription,
          savedCafes: [],
          collections: [],
          csrfToken: randomHex(16),
          payment: {
            id: paymentId,
            receipt_number: receiptNumber,
            plan_id: planId,
            amount_inr: amountInr,
            method: String(dbPayment.method || method),
            provider_payment_id: String(dbPayment.provider_payment_id || razorpayPaymentId),
            status: 'paid',
            created_at: new Date(String(dbPayment.created_at)).getTime() || Date.now(),
          },
        });
      }

      const { subscription: currentSub } = await fetchUserSubscriptionFromSupabase(
        env,
        resolved.session,
        resolved.bearerToken,
        plans
      );

      const now = Date.now();
      const baseTime =
        currentSub.effective_active &&
        currentSub.plan_id === planId &&
        currentSub.expires_at &&
        currentSub.expires_at > now
          ? currentSub.expires_at
          : now;
      const nextExpiresAt = baseTime + durationDays * 24 * 60 * 60 * 1000;

      // 2. Activate subscription ONLY after atomic payment claim
      const subUpsertRes = await supabaseServiceRest(
        env,
        'user_subscriptions?on_conflict=user_id',
        {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify({
            user_id: resolved.session.sub,
            plan_id: planId,
            subscribed_price_inr: amountInr,
            status: 'active',
            started_at: new Date(now).toISOString(),
            expires_at: new Date(nextExpiresAt).toISOString(),
            auto_renew: true,
            cancelled_at: null,
            expired_at: null,
            expired_from_plan: '',
            suspended_at: null,
            updated_at: new Date().toISOString(),
          }),
        }
      );

      if (!subUpsertRes || !subUpsertRes.ok) {
        return jsonResponse(
          request,
          env,
          {
            error: 'Payment verified, but failed to activate subscription. Please contact support.',
          },
          500
        );
      }

      const upsertedRows = (await subUpsertRes.json().catch(() => [])) as Array<
        Record<string, unknown>
      >;
      const activatedSub = upsertedRows[0]
        ? mapSupabaseSubRow(upsertedRows[0], plans)
        : (
            await fetchUserSubscriptionFromSupabase(
              env,
              resolved.session,
              resolved.bearerToken,
              plans
            )
          ).subscription;

      // 3. Record subscription history (if migration 003 table exists)
      const actionLabel = currentSub.plan_id === planId ? 'renewed' : 'upgraded';
      await supabaseServiceRest(env, 'subscription_history', {
        method: 'POST',
        body: JSON.stringify({
          user_id: resolved.session.sub,
          action: actionLabel,
          from_plan: currentSub.plan_id,
          to_plan: planId,
          note: `Verified ₹${amountInr} Razorpay payment (${method.toUpperCase()}) · Receipt ${receiptNumber}`,
        }),
      }).catch(() => {});

      return jsonResponse(request, env, {
        ok: true,
        authenticated: true,
        user: buildWorkerUserProfile(resolved.session),
        subscription: activatedSub,
        savedCafes: [],
        collections: [],
        csrfToken: randomHex(16),
        payment: {
          id: paymentId,
          receipt_number: receiptNumber,
          plan_id: planId,
          amount_inr: amountInr,
          method,
          provider_payment_id: razorpayPaymentId,
          status: 'paid',
          created_at: now,
        },
      });
    }

    // Subscription Billing 3: Record Payment Failure / Cancellation
    if (pathname === '/api/billing/checkout/fail' && request.method === 'POST') {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(
          request,
          env,
          { error: 'Please sign in to your Cafe Desk account.' },
          401
        );
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const paymentId = Number(body.paymentId);
      const orderId = cleanStr(body.orderId, 120);
      const reason = cleanStr(body.reason || 'Payment declined or cancelled by user', 200);

      if (orderId) {
        await supabaseServiceRest(
          env,
          `payments?provider_order_id=eq.${encodeURIComponent(orderId)}&user_id=eq.${encodeURIComponent(resolved.session.sub)}&status=eq.created`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'failed',
              failure_reason: reason,
              updated_at: new Date().toISOString(),
            }),
          }
        ).catch(() => {});
      } else if (Number.isFinite(paymentId)) {
        await supabaseServiceRest(
          env,
          `payments?id=eq.${paymentId}&user_id=eq.${encodeURIComponent(resolved.session.sub)}&status=eq.created`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'failed',
              failure_reason: reason,
              updated_at: new Date().toISOString(),
            }),
          }
        ).catch(() => {});
      }

      return jsonResponse(request, env, { ok: true, message: reason });
    }

    // Subscription Billing 3b: Server-to-Server Razorpay Webhook
    if (pathname === '/api/billing/webhook/razorpay' && request.method === 'POST') {
      const webhookSecret = (env.RAZORPAY_WEBHOOK_SECRET || '').trim();
      if (!webhookSecret) {
        return jsonResponse(request, env, { error: 'Webhook secret not configured.' }, 503);
      }
      const signature = cleanStr(request.headers.get('x-razorpay-signature'), 256);
      const rawBody = await request.text();
      if (!(await verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret))) {
        return jsonResponse(request, env, { error: 'Invalid webhook signature.' }, 400);
      }

      let body: {
        event?: string;
        payload?: {
          payment?: { entity?: Record<string, unknown> };
          order?: { entity?: Record<string, unknown> };
        };
      } = {};
      try {
        body = JSON.parse(rawBody) as typeof body;
      } catch {
        return jsonResponse(request, env, { error: 'Invalid JSON payload.' }, 400);
      }

      const event = cleanStr(body.event, 80);
      if (event !== 'payment.captured' && event !== 'order.paid' && event !== 'payment.failed') {
        return jsonResponse(request, env, { ok: true, ignored: true });
      }

      const paymentEntity = body.payload?.payment?.entity;
      const orderEntity = body.payload?.order?.entity;
      const orderId = cleanStr(paymentEntity?.order_id || orderEntity?.id, 120);
      const razorpayPaymentId = cleanStr(paymentEntity?.id, 120);
      if (!orderId) {
        return jsonResponse(request, env, { error: 'Missing order_id in webhook.' }, 400);
      }

      const lookupRes = await supabaseServiceRest(
        env,
        `payments?provider_order_id=eq.${encodeURIComponent(orderId)}&select=*`
      ).catch(() => null);
      const rows = lookupRes?.ok
        ? ((await lookupRes.json().catch(() => [])) as Array<Record<string, unknown>>)
        : [];
      const dbPayment = rows[0];
      if (!dbPayment) {
        return jsonResponse(request, env, { ok: true, unknownOrder: true });
      }

      if (event === 'payment.failed') {
        await supabaseServiceRest(
          env,
          `payments?id=eq.${encodeURIComponent(String(dbPayment.id))}&status=eq.created`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'failed',
              failure_reason: cleanStr(paymentEntity?.error_description || 'Payment failed', 240),
              updated_at: new Date().toISOString(),
            }),
          }
        ).catch(() => {});
        return jsonResponse(request, env, { ok: true });
      }

      const expectedPaise = Math.round(Number(dbPayment.amount_inr || 0) * 100);
      const actualPaise = Number(paymentEntity?.amount ?? orderEntity?.amount_paid ?? expectedPaise);
      if (expectedPaise > 0 && Number.isFinite(actualPaise) && actualPaise < expectedPaise) {
        return jsonResponse(request, env, { error: 'Paid amount mismatch.' }, 400);
      }

      const methodRaw = cleanStr(paymentEntity?.method || dbPayment.method, 20).toLowerCase();
      const method = methodRaw === 'card' || methodRaw === 'netbanking' || methodRaw === 'upi' ? methodRaw : 'upi';

      const claimRes = await supabaseServiceRest(
        env,
        `payments?id=eq.${encodeURIComponent(String(dbPayment.id))}&status=neq.paid`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            status: 'paid',
            method,
            provider_payment_id: razorpayPaymentId || String(dbPayment.provider_payment_id || ''),
            failure_reason: '',
            updated_at: new Date().toISOString(),
          }),
        }
      ).catch(() => null);

      const claimed = claimRes?.ok
        ? ((await claimRes.json().catch(() => [])) as Array<Record<string, unknown>>)
        : [];
      if (claimed.length === 0) {
        return jsonResponse(request, env, { ok: true, idempotent: true });
      }

      const userId = String(dbPayment.user_id || '');
      const planId = String(dbPayment.plan_id || 'plus') as PlanTier;
      const plans = await fetchPlansFromSupabaseOrDefault(env);
      const plan = plans.find((p) => p.id === planId);
      const durationDays = Math.max(1, plan?.interval_days || 30);

      const existingSubRes = await supabaseServiceRest(
        env,
        `user_subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=*`
      ).catch(() => null);
      const existingSubs = existingSubRes?.ok
        ? ((await existingSubRes.json().catch(() => [])) as Array<Record<string, unknown>>)
        : [];
      const currentSub = existingSubs[0] ? mapSupabaseSubRow(existingSubs[0], plans) : null;

      const now = Date.now();
      const baseTime =
        currentSub?.effective_active &&
        currentSub.plan_id === planId &&
        currentSub.expires_at &&
        currentSub.expires_at > now
          ? currentSub.expires_at
          : now;
      const nextExpiresAt = baseTime + durationDays * 24 * 60 * 60 * 1000;

      await supabaseServiceRest(env, 'user_subscriptions?on_conflict=user_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({
          user_id: userId,
          plan_id: planId,
          subscribed_price_inr: Number(dbPayment.amount_inr),
          status: 'active',
          started_at: new Date(now).toISOString(),
          expires_at: new Date(nextExpiresAt).toISOString(),
          auto_renew: true,
          cancelled_at: null,
          expired_at: null,
          expired_from_plan: '',
          suspended_at: null,
          updated_at: new Date().toISOString(),
        }),
      }).catch(() => {});

      await supabaseServiceRest(env, 'subscription_history', {
        method: 'POST',
        body: JSON.stringify({
          user_id: userId,
          action: currentSub?.plan_id === planId ? 'renewed' : 'upgraded',
          from_plan: currentSub?.plan_id || 'free',
          to_plan: planId,
          note: `Webhook verified ₹${Number(dbPayment.amount_inr)} Razorpay payment (${method.toUpperCase()}) · Receipt ${String(dbPayment.receipt_number)}`,
        }),
      }).catch(() => {});

      return jsonResponse(request, env, { ok: true });
    }

    // Subscription Billing 4: Payment & Subscription History
    if (pathname === '/api/billing/history' && request.method === 'GET') {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(
          request,
          env,
          { error: 'Please sign in to your Cafe Desk account.' },
          401
        );
      }

      const { url: sbUrl, publishableKey, serviceRoleKey } = getSupabaseConfig(env);
      const authKey = serviceRoleKey || resolved.bearerToken;
      let payments: PaymentRecord[] = [];
      let history: SubscriptionHistoryItem[] = [];

      if (authKey) {
        const payRes = await fetch(
          `${sbUrl}/rest/v1/payments?user_id=eq.${encodeURIComponent(resolved.session.sub)}&order=created_at.desc&limit=50`,
          {
            headers: {
              apikey: serviceRoleKey || publishableKey,
              Authorization: `Bearer ${authKey}`,
              Accept: 'application/json',
            },
          }
        ).catch(() => null);
        if (payRes?.ok) {
          const rows = (await payRes.json().catch(() => [])) as Array<Record<string, unknown>>;
          payments = rows.map((r) => ({
            id: Number(r.id),
            receipt_number: String(r.receipt_number || ''),
            user_id: 1,
            plan_id: String(r.plan_id || 'plus') as PlanTier,
            amount_inr: Number(r.amount_inr ?? 0),
            currency: String(r.currency || 'INR'),
            method: (String(r.method || 'upi') as PaymentRecord['method']),
            provider: 'razorpay',
            provider_order_id: String(r.provider_order_id || ''),
            provider_payment_id: String(r.provider_payment_id || ''),
            status: (String(r.status || 'created') as PaymentRecord['status']),
            failure_reason: String(r.failure_reason || ''),
            refunded_at: r.refunded_at ? new Date(String(r.refunded_at)).getTime() : null,
            created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
          }));
        }

        const histRes = await fetch(
          `${sbUrl}/rest/v1/subscription_history?user_id=eq.${encodeURIComponent(resolved.session.sub)}&order=created_at.desc&limit=50`,
          {
            headers: {
              apikey: serviceRoleKey || publishableKey,
              Authorization: `Bearer ${authKey}`,
              Accept: 'application/json',
            },
          }
        ).catch(() => null);
        if (histRes?.ok) {
          const rows = (await histRes.json().catch(() => [])) as Array<Record<string, unknown>>;
          history = rows.map((r) => ({
            id: Number(r.id),
            user_id: 1,
            action: String(r.action || ''),
            from_plan: String(r.from_plan || 'free'),
            to_plan: String(r.to_plan || 'free'),
            note: String(r.note || ''),
            created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
          }));
        }
      }

      return jsonResponse(request, env, { payments, history });
    }

    // Subscription Billing 5: Cancel Auto-Renew
    if (pathname === '/api/billing/cancel' && request.method === 'POST') {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(
          request,
          env,
          { error: 'Please sign in to your Cafe Desk account.' },
          401
        );
      }

      const plans = await fetchPlansFromSupabaseOrDefault(env);
      const { subscription: current } = await fetchUserSubscriptionFromSupabase(
        env,
        resolved.session,
        resolved.bearerToken,
        plans
      );
      if (current.plan_id === 'free') {
        return jsonResponse(
          request,
          env,
          { error: 'You are currently on the Free Explorer plan.' },
          400
        );
      }

      const patchRes = await supabaseServiceRest(
        env,
        `user_subscriptions?user_id=eq.${encodeURIComponent(resolved.session.sub)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            status: 'cancelled',
            auto_renew: false,
            cancelled_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }),
        }
      );
      if (!patchRes || !patchRes.ok) {
        return jsonResponse(
          request,
          env,
          { error: 'Unable to update subscription auto-renewal in Supabase.' },
          500
        );
      }

      await supabaseServiceRest(env, 'subscription_history', {
        method: 'POST',
        body: JSON.stringify({
          user_id: resolved.session.sub,
          action: 'cancelled',
          from_plan: current.plan_id,
          to_plan: current.plan_id,
          note: 'Auto-renewal cancelled by member; access stays active until billing period ends',
        }),
      }).catch(() => {});

      const { subscription } = await fetchUserSubscriptionFromSupabase(
        env,
        resolved.session,
        resolved.bearerToken,
        plans
      );
      return jsonResponse(request, env, {
        authenticated: true,
        user: buildWorkerUserProfile(resolved.session),
        subscription,
        savedCafes: [],
        collections: [],
        csrfToken: randomHex(16),
      });
    }

    // Subscription Billing 6: Resume Auto-Renew (for active non-expired period)
    if (pathname === '/api/billing/renew' && request.method === 'POST') {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(
          request,
          env,
          { error: 'Please sign in to your Cafe Desk account.' },
          401
        );
      }

      const plans = await fetchPlansFromSupabaseOrDefault(env);
      const { subscription: current } = await fetchUserSubscriptionFromSupabase(
        env,
        resolved.session,
        resolved.bearerToken,
        plans
      );
      if (current.plan_id === 'free') {
        return jsonResponse(
          request,
          env,
          { error: 'Choose Plus or Premium from Pricing to subscribe.' },
          400
        );
      }
      if (current.status === 'suspended') {
        return jsonResponse(
          request,
          env,
          { error: 'Your subscription is suspended. Contact support to restore it.' },
          403
        );
      }
      if (current.expired || current.status === 'expired') {
        return jsonResponse(
          request,
          env,
          {
            error: 'Your subscription period has ended. Complete a quick checkout to renew your plan.',
            requiresCheckout: true,
          },
          400
        );
      }

      const patchRes = await supabaseServiceRest(
        env,
        `user_subscriptions?user_id=eq.${encodeURIComponent(resolved.session.sub)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            status: 'active',
            auto_renew: true,
            cancelled_at: null,
            updated_at: new Date().toISOString(),
          }),
        }
      );
      if (!patchRes || !patchRes.ok) {
        return jsonResponse(
          request,
          env,
          { error: 'Unable to resume subscription auto-renewal in Supabase.' },
          500
        );
      }

      const { subscription } = await fetchUserSubscriptionFromSupabase(
        env,
        resolved.session,
        resolved.bearerToken,
        plans
      );
      return jsonResponse(request, env, {
        authenticated: true,
        user: buildWorkerUserProfile(resolved.session),
        subscription,
        savedCafes: [],
        collections: [],
        csrfToken: randomHex(16),
      });
    }

    // Google Places API (New) Worker Proxy Endpoints
    if (pathname.startsWith('/api/places/')) {
      const ip = getWorkerClientIp(request);
      const placesLimit = checkWorkerRateLimit(`worker-places:${ip}`, 45, 60 * 1000);
      if (!placesLimit.allowed) {
        return jsonResponse(
          request,
          env,
          { code: 'RATE_LIMITED', error: 'Too many places requests. Please wait a moment.' },
          429
        );
      }

      const apiKey = (
        env.GOOGLE_PLACES_API_KEY ||
        env.GOOGLE_MAPS_API_KEY ||
        env.VITE_GOOGLE_MAPS_API_KEY ||
        ''
      ).trim();

      if (pathname === '/api/places/photo' && request.method === 'GET') {
        const photoName = (url.searchParams.get('name') || '').trim();
        if (!/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(photoName)) {
          return new Response('Invalid photo reference', { status: 400 });
        }
        if (!apiKey) return new Response('Maps key not configured', { status: 503 });
        const width = Math.min(1200, Math.max(200, Number(url.searchParams.get('w')) || 900));
        const upstream = await fetch(
          `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=${width}&key=${encodeURIComponent(apiKey)}`,
          { redirect: 'follow' }
        );
        if (!upstream.ok) return new Response('Photo unavailable', { status: upstream.status });
        const rawType = (upstream.headers.get('content-type') || 'image/jpeg')
          .split(';')[0]
          .trim()
          .toLowerCase();
        if (!rawType.startsWith('image/') || rawType === 'image/svg+xml') {
          return new Response('Unsupported photo format', { status: 502 });
        }
        const headers = new Headers();
        headers.set('Content-Type', rawType);
        headers.set('Cache-Control', 'public, max-age=86400');
        applySecurityHeaders(headers, isHttps);
        return new Response(upstream.body, { status: 200, headers });
      }

      if (!apiKey) {
        return jsonResponse(
          request,
          env,
          { code: 'MISSING_KEY', error: 'Google Places API key is not configured.' },
          503
        );
      }

      const mask = [
        'places.id',
        'places.displayName',
        'places.formattedAddress',
        'places.location',
        'places.rating',
        'places.userRatingCount',
        'places.websiteUri',
        'places.googleMapsUri',
        'places.nationalPhoneNumber',
        'places.regularOpeningHours.weekdayDescriptions',
        'places.priceLevel',
        'places.types',
        'places.primaryType',
        'places.photos',
        'nextPageToken',
      ].join(',');

      const normalizeWorkerPlace = (raw: Record<string, unknown>, fallbackArea = 'Bengaluru') => {
        const loc = raw.location as { latitude?: number; longitude?: number } | undefined;
        if (typeof loc?.latitude !== 'number' || typeof loc?.longitude !== 'number') return null;
        const pid = String(raw.id || '').trim();
        if (!pid) return null;
        const dn = raw.displayName as { text?: string } | string | undefined;
        const name = typeof dn === 'string' ? dn : String(dn?.text || 'Local Place');
        const address = String(raw.formattedAddress || `${fallbackArea}, India`);
        const photosRaw = Array.isArray(raw.photos) ? raw.photos : [];
        const photos = photosRaw
          .slice(0, 6)
          .map((p) => {
            const n = String((p as { name?: string })?.name || '').trim();
            return /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(n)
              ? `/api/places/photo?name=${encodeURIComponent(n)}&w=900`
              : '';
          })
          .filter(Boolean);
        const opening = (raw.regularOpeningHours as { weekdayDescriptions?: string[] } | undefined)?.weekdayDescriptions ?? [];
        const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${name}, ${address}`)}&destination_place_id=${encodeURIComponent(pid)}`;
        return {
          id: `google:${pid}`,
          placeId: pid,
          name,
          areaLabel: fallbackArea,
          address,
          lat: loc.latitude,
          lng: loc.longitude,
          rating: typeof raw.rating === 'number' ? Math.round(raw.rating * 10) / 10 : null,
          ratingCount: typeof raw.userRatingCount === 'number' ? raw.userRatingCount : null,
          websiteUrl: sanitizeSafeHttpUrl(raw.websiteUri),
          mapLink: directionsUrl,
          viewMapUrl: sanitizeSafeHttpUrl(raw.googleMapsUri),
          phone: cleanStr(raw.nationalPhoneNumber, 40),
          photos,
          openingHours: Array.isArray(opening) ? opening : [],
          priceLevelLabel: '',
          primaryType: String(raw.primaryType || ''),
          types: Array.isArray(raw.types) ? raw.types : [],
          categoryLabel: 'Cafe',
          distanceKm: null,
          sourceType: 'google_places',
          cachedAt: Date.now(),
        };
      };

      if (pathname === '/api/places/search' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const textQuery = String(body.query || body.locality || 'cafes in Bengaluru').trim();
        const gRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': mask,
          },
          body: JSON.stringify({
            textQuery,
            pageSize: 15,
            regionCode: 'IN',
            languageCode: 'en',
            ...(body.pageToken ? { pageToken: String(body.pageToken) } : {}),
          }),
        });
        const gJson = (await gRes.json().catch(() => ({}))) as Record<string, unknown>;
        if (!gRes.ok) {
          return jsonResponse(request, env, { code: gRes.status === 429 ? 'RESOURCE_EXHAUSTED' : 'PLACES_API_ERROR', error: 'Google Places request failed.' }, gRes.status === 429 ? 429 : 502);
        }
        const places = (Array.isArray(gJson.places) ? gJson.places : [])
          .map((p) => normalizeWorkerPlace(p as Record<string, unknown>, String(body.locality || body.city || 'Bengaluru')))
          .filter(Boolean);
        return jsonResponse(request, env, { places, nextPageToken: gJson.nextPageToken || null });
      }

      if (pathname === '/api/places/nearby' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const lat = Number(body.lat);
        const lng = Number(body.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return jsonResponse(request, env, { error: 'Valid lat/lng required.' }, 400);
        }
        const radius = Math.min(50000, Math.max(500, Number(body.radiusMeters) || 3500));
        const gRes = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': mask.replace(',nextPageToken', ''),
          },
          body: JSON.stringify({
            includedPrimaryTypes: ['cafe', 'coffee_shop', 'bakery', 'tea_house'],
            maxResultCount: 15,
            rankPreference: 'DISTANCE',
            languageCode: 'en',
            regionCode: 'IN',
            locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } },
          }),
        });
        const gJson = (await gRes.json().catch(() => ({}))) as Record<string, unknown>;
        if (!gRes.ok) {
          return jsonResponse(request, env, { code: gRes.status === 429 ? 'RESOURCE_EXHAUSTED' : 'PLACES_API_ERROR', error: 'Nearby Places request failed.' }, gRes.status === 429 ? 429 : 502);
        }
        const places = (Array.isArray(gJson.places) ? gJson.places : [])
          .map((p) => normalizeWorkerPlace(p as Record<string, unknown>, 'Nearby'))
          .filter(Boolean);
        return jsonResponse(request, env, { places, nextPageToken: null });
      }

      if (pathname === '/api/places/details' && request.method === 'GET') {
        const resolved = await resolveWorkerUser(request, env);
        if (!resolved) {
          return jsonResponse(
            request,
            env,
            {
              error: 'Login to Explore More! Sign in to view live place details.',
              authRequired: true,
            },
            401
          );
        }
        const placeId = (url.searchParams.get('placeId') || '').replace(/^google:/, '').trim();
        if (!placeId || !/^[A-Za-z0-9_-]{8,128}$/.test(placeId)) {
          return jsonResponse(request, env, { error: 'Valid placeId required.' }, 400);
        }
        const gRes = await fetch(
          `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=en`,
          {
            method: 'GET',
            headers: {
              'X-Goog-Api-Key': apiKey,
              'X-Goog-FieldMask': mask.replace(/places\./g, '').replace(',nextPageToken', ''),
            },
          }
        );
        const gJson = (await gRes.json().catch(() => ({}))) as Record<string, unknown>;
        if (!gRes.ok) return jsonResponse(request, env, { error: 'Place details failed.' }, 502);
        const place = normalizeWorkerPlace(gJson, 'Bengaluru');
        return jsonResponse(request, env, { place });
      }

      if (pathname === '/api/places/autocomplete' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const input = String(body.input || '').trim();
        if (input.length < 2) return jsonResponse(request, env, { suggestions: [] });
        const gRes = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey },
          body: JSON.stringify({
            input,
            includedRegionCodes: ['in'],
            includedPrimaryTypes: ['cafe', 'coffee_shop', 'bakery', 'tea_house', 'restaurant'],
          }),
        });
        const gJson = (await gRes.json().catch(() => ({}))) as Record<string, unknown>;
        const rawSuggestions = Array.isArray(gJson.suggestions) ? gJson.suggestions : [];
        const suggestions = rawSuggestions
          .map((s) => {
            const pred = (s as { placePrediction?: Record<string, unknown> }).placePrediction;
            if (!pred) return null;
            const sf = pred.structuredFormat as { mainText?: { text?: string }; secondaryText?: { text?: string } } | undefined;
            return {
              placeId: String(pred.placeId || ''),
              mainText: String(sf?.mainText?.text || ''),
              secondaryText: String(sf?.secondaryText?.text || ''),
              fullText: `${sf?.mainText?.text || ''} ${sf?.secondaryText?.text || ''}`.trim(),
            };
          })
          .filter(Boolean);
        return jsonResponse(request, env, { suggestions });
      }
    }

    if (pathname === '/api/corrections' && request.method === 'POST') {
      const ip = getWorkerClientIp(request);
      const rl = checkWorkerRateLimit(`worker-corr:${ip}`, 10, 15 * 60 * 1000);
      if (!rl.allowed) {
        return jsonResponse(
          request,
          env,
          { error: `Too many reports right now. Please try again in ${rl.retryAfterSec} seconds.` },
          429
        );
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const cafeKey = cleanStr(body.cafeKey, 140);
      const cafeName = cleanStr(body.cafeName, 140);
      const allowedIssueTypes = new Set([
        'wrong_address',
        'changed_hours',
        'closed_business',
        'incorrect_phone',
        'incorrect_category',
        'wifi_or_sockets',
        'other',
      ]);
      const rawIssue = cleanStr(body.issueType, 40);
      const issueType = allowedIssueTypes.has(rawIssue) ? rawIssue : 'wrong_address';
      const details = cleanStr(body.details, 1500);
      const suggestedValue = cleanStr(body.suggestedValue, 300);

      if (!cafeKey || !cafeName || details.length < 5) {
        return jsonResponse(
          request,
          env,
          { error: 'Cafe name, identifier, and details (min 5 characters) are required.' },
          400
        );
      }

      const resolved = await resolveWorkerUser(request, env);
      const res = await supabaseServiceRest(env, 'community_corrections', {
        method: 'POST',
        body: JSON.stringify({
          cafe_key: cafeKey,
          cafe_name: cafeName,
          issue_type: issueType,
          details,
          suggested_value: suggestedValue,
          reporter_name: cleanStr(body.reporterName || resolved?.session.name || 'Community Member', 80),
          reporter_email: cleanStr(body.reporterEmail || resolved?.session.email || '', 160),
          user_id: resolved?.session.sub || null,
        }),
      });
      if (!res || !res.ok) {
        return jsonResponse(request, env, { error: 'Could not store correction report.' }, 500);
      }
      return jsonResponse(request, env, { ok: true, message: 'Correction report submitted.' }, 201);
    }

    // Dynamic SEO landing page resolver API
    if (pathname === '/api/seo/page' && request.method === 'GET') {
      const requestedPath = cleanStr(url.searchParams.get('path'), 220);
      if (!requestedPath) {
        return jsonResponse(request, env, { error: 'Query parameter "path" is required.' }, 400);
      }
      const sbCfg = getSupabaseConfig(env);
      const seoCtx = await loadWorkerSeoDataContext({
        supabaseUrl: sbCfg.url,
        authKey: sbCfg.serviceRoleKey || sbCfg.publishableKey,
        fallbackSettings: buildWorkerFallbackSettings(),
      });
      const resolved = resolveWorkerDynamicSeoPagePayload(requestedPath, seoCtx);
      if (!resolved) {
        return jsonResponse(request, env, { error: 'SEO landing page not found.' }, 404);
      }
      const res = jsonResponse(request, env, resolved);
      res.headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return res;
    }

    // Bengaluru Master Localities directory API
    if (pathname === '/api/localities' && request.method === 'GET') {
      const regionFilter = cleanStr(url.searchParams.get('region'), 60);
      const sbCfg = getSupabaseConfig(env);
      const seoCtx = await loadWorkerSeoDataContext({
        supabaseUrl: sbCfg.url,
        authKey: sbCfg.serviceRoleKey || sbCfg.publishableKey,
        fallbackSettings: buildWorkerFallbackSettings(),
      });
      const localities = regionFilter
        ? seoCtx.localities.filter((l) => l.region === regionFilter)
        : seoCtx.localities;
      const grouped: Record<string, typeof localities> = {};
      for (const r of BENGALURU_REGIONS) {
        grouped[r] = localities.filter((l) => l.region === r);
      }
      const res = jsonResponse(request, env, {
        localities,
        grouped,
        regions: BENGALURU_REGIONS,
        total: localities.length,
      });
      res.headers.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
      return res;
    }

    // Suggest a missing Bengaluru locality
    if (pathname === '/api/localities/suggest' && request.method === 'POST') {
      const ip = getWorkerClientIp(request);
      const rl = checkWorkerRateLimit(`worker-loc-suggest:${ip}`, 8, 60 * 60 * 1000);
      if (!rl.allowed) {
        return jsonResponse(
          request,
          env,
          { error: `Too many locality suggestions. Try again in ${rl.retryAfterSec} seconds.` },
          429
        );
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const name = cleanStr(body.name, 80);
      if (!name || name.length < 2) {
        return jsonResponse(request, env, { error: 'Locality name is required (at least 2 characters).' }, 400);
      }
      return jsonResponse(
        request,
        env,
        {
          ok: true,
          message: `${name} has been queued for locality review.`,
        },
        201
      );
    }

    // Locality-wise places API (/api/localities/:slug/places)
    if (
      pathname.startsWith('/api/localities/') &&
      pathname.endsWith('/places') &&
      request.method === 'GET'
    ) {
      const slug = decodeURIComponent(
        pathname.slice('/api/localities/'.length, -'/places'.length)
      ).trim();
      const categoryFilter = cleanStr(url.searchParams.get('category'), 60);
      const warm = url.searchParams.get('warm') === '1' || url.searchParams.get('warm') === 'true';

      const sbCfg = getSupabaseConfig(env);
      const seoCtx = await loadWorkerSeoDataContext({
        supabaseUrl: sbCfg.url,
        authKey: sbCfg.serviceRoleKey || sbCfg.publishableKey,
        fallbackSettings: buildWorkerFallbackSettings(),
      });
      const locality = seoCtx.localities.find(
        (l) => l.slug.toLowerCase() === slug.toLowerCase() || String(l.id) === slug
      );
      if (!locality) {
        return jsonResponse(request, env, { error: 'Bengaluru locality not found.' }, 404);
      }

      const curated = matchWorkerPlacesForLocality(locality, seoCtx.locations);
      let discoveryItems: LocationItem[] = [];

      const apiKey = (
        env.GOOGLE_PLACES_API_KEY ||
        env.GOOGLE_MAPS_API_KEY ||
        env.VITE_GOOGLE_MAPS_API_KEY ||
        ''
      ).trim();

      if (curated.length === 0 && warm && apiKey) {
        try {
          const gRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Goog-Api-Key': apiKey,
              'X-Goog-FieldMask':
                'places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.websiteUri,places.googleMapsUri,places.nationalPhoneNumber,places.regularOpeningHours.weekdayDescriptions,places.types,places.primaryType,places.photos',
            },
            body: JSON.stringify({
              textQuery: `cafes, coffee shops, tea shops and bakeries in ${locality.name}, Bengaluru`,
              pageSize: 15,
              regionCode: 'IN',
              languageCode: 'en',
              locationBias: {
                circle: {
                  center: { latitude: locality.lat, longitude: locality.lng },
                  radius: Math.min(8000, Math.max(1500, locality.radius_meters)),
                },
              },
            }),
          });
          if (gRes.ok) {
            const gJson = (await gRes.json().catch(() => ({}))) as { places?: Array<Record<string, unknown>> };
            discoveryItems = (Array.isArray(gJson.places) ? gJson.places : [])
              .map((raw, idx): LocationItem | null => {
                const pid = String(raw.id || '').trim();
                const loc = raw.location as { latitude?: number; longitude?: number } | undefined;
                if (!pid || typeof loc?.latitude !== 'number' || typeof loc?.longitude !== 'number') return null;
                const dn = raw.displayName as { text?: string } | string | undefined;
                const name = typeof dn === 'string' ? dn : String(dn?.text || 'Local Place');
                const address = String(raw.formattedAddress || `${locality.name}, Bengaluru`);
                const primaryType = String(raw.primaryType || '');
                const types = Array.isArray(raw.types) ? raw.types.map(String) : [];
                const category = classifyGooglePlaceCategory(primaryType, types, name);
                const photosRaw = Array.isArray(raw.photos) ? raw.photos : [];
                const photos = photosRaw
                  .slice(0, 4)
                  .map((p) => {
                    const n = String((p as { name?: string })?.name || '').trim();
                    return /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(n)
                      ? `/api/places/photo?name=${encodeURIComponent(n)}&w=900`
                      : '';
                  })
                  .filter(Boolean);
                const opening = (raw.regularOpeningHours as { weekdayDescriptions?: string[] } | undefined)?.weekdayDescriptions ?? [];
                return {
                  id: `google:${pid}`,
                  slug: `google-${pid}`,
                  name,
                  category,
                  city: 'Bengaluru',
                  area: locality.name,
                  address,
                  phone: cleanStr(raw.nationalPhoneNumber, 40),
                  map_link: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${name}, ${address}`)}&destination_place_id=${encodeURIComponent(pid)}`,
                  website_url: sanitizeSafeHttpUrl(raw.websiteUri),
                  menu_url: '',
                  instagram_url: '',
                  place_id: pid,
                  lat: loc.latitude,
                  lng: loc.longitude,
                  timings: Array.isArray(opening) && opening[0] ? opening[0] : 'Hours via Google Maps',
                  description: `${category} in ${locality.name}, Bengaluru`,
                  photos,
                  photos_approved: photos.length > 0,
                  wifi_available: 'unknown',
                  wifi_mbps: null,
                  charging_sockets: 'unknown',
                  sockets_count: null,
                  sockets_claimed: false,
                  comfortable_seating: 'unknown',
                  suitable_for_studying: 'unknown',
                  suitable_for_working: 'unknown',
                  noise_level: null,
                  avg_cost_per_person: null,
                  price_range: '',
                  coffee_price: null,
                  tea_price: null,
                  snacks_price: null,
                  meals_price: null,
                  popular_items: [],
                  rating: typeof raw.rating === 'number' ? Math.round(raw.rating * 10) / 10 : null,
                  rating_count: typeof raw.userRatingCount === 'number' ? raw.userRatingCount : null,
                  min_spend: null,
                  laptop_friendly: false,
                  time_limit: null,
                  modes: ['plan'] as CafeMode[],
                  facilities: [],
                  offers: [],
                  menu_services: [],
                  best_for: [category],
                  verdict: `Live local ${category.toLowerCase()} listing in ${locality.name}, Bengaluru.`,
                  avoid_if: null,
                  student_discount: null,
                  verified: false,
                  featured: false,
                  published: true,
                  display_order: 1000 + idx,
                  last_verified_date: null,
                  claims: [],
                  source_name: 'Google Places',
                  source_url: String(raw.googleMapsUri || ''),
                  source_type: 'google_places',
                  isLiveGooglePlace: true,
                  opening_hours_list: Array.isArray(opening) ? opening : [],
                  sample: false,
                };
              })
              .filter((x): x is LocationItem => Boolean(x));
          }
        } catch {
          // Non-fatal fallback
        }
      }

      let combined = [...curated, ...discoveryItems];
      if (categoryFilter && categoryFilter !== 'all') {
        combined = combined.filter(
          (p) => (p.category || '').toLowerCase() === categoryFilter.toLowerCase()
        );
      }

      return jsonResponse(request, env, {
        locality,
        places: combined,
        curated_count: curated.length,
        discovered_count: discoveryItems.length,
        total: combined.length,
        attribution: 'Includes live business listings sourced from Google Places API (New).',
      });
    }

    // Auth-gated Individual Cafe Details & Community Feed in Worker mode
    if (
      pathname.startsWith('/api/cafes/') &&
      request.method === 'GET' &&
      !(env.BACKEND_ORIGIN || env.API_ORIGIN)
    ) {
      const resolved = await resolveWorkerUser(request, env);
      if (!resolved) {
        return jsonResponse(
          request,
          env,
          {
            error: 'Login to Explore More! Please sign in to view full cafe details.',
            authRequired: true,
          },
          401
        );
      }

      const plans = await fetchPlansFromSupabaseOrDefault(env);
      const { subscription, accountSuspended } = await fetchUserSubscriptionFromSupabase(
        env,
        resolved.session,
        resolved.bearerToken,
        plans
      );
      if (accountSuspended) {
        return jsonResponse(
          request,
          env,
          { error: 'Your account has been suspended by an administrator.' },
          403
        );
      }

      const sbCfg = getSupabaseConfig(env);
      const seoCtx = await loadWorkerSeoDataContext({
        supabaseUrl: sbCfg.url,
        authKey: sbCfg.serviceRoleKey || sbCfg.publishableKey,
        fallbackSettings: buildWorkerFallbackSettings(),
      });

      const subPerms = subscription.permissions || FREE_PERMISSIONS;
      const rawRest = pathname.slice('/api/cafes/'.length);
      if (rawRest.endsWith('/community')) {
        const lookup = cleanStr(decodeURIComponent(rawRest.slice(0, -'/community'.length)), 120);
        const cafe = seoCtx.locations.find(
          (l) => (l.slug || '').toLowerCase() === lookup.toLowerCase() || l.id === lookup
        );
        const cafeKey = (cafe?.slug || cafe?.id || lookup).toLowerCase();
        const authKey = sbCfg.serviceRoleKey || resolved.bearerToken;
        const pricingUnlocked = Boolean(
          subPerms.menu_pricing ||
            seoCtx.settings.access_control?.sections?.menu_pricing === 'public'
        );

        let approvedReviews: Array<Record<string, unknown>> = [];
        let approvedContributions: Array<Record<string, unknown>> = [];
        if (authKey && cafeKey) {
          const headers = {
            apikey: sbCfg.serviceRoleKey || sbCfg.publishableKey,
            Authorization: `Bearer ${authKey}`,
            Accept: 'application/json',
          };
          const [revRes, contribRes] = await Promise.all([
            fetch(
              `${sbCfg.url}/rest/v1/cafe_reviews?cafe_key=eq.${encodeURIComponent(cafeKey)}&moderation_status=eq.approved&order=helpful_count.desc,created_at.desc&limit=50`,
              { headers }
            ).catch(() => null),
            fetch(
              `${sbCfg.url}/rest/v1/community_contributions?cafe_key=eq.${encodeURIComponent(cafeKey)}&moderation_status=eq.approved&order=created_at.desc&limit=50`,
              { headers }
            ).catch(() => null),
          ]);
          if (revRes?.ok) {
            approvedReviews = ((await revRes.json().catch(() => [])) as Array<Record<string, unknown>>);
          }
          if (contribRes?.ok) {
            approvedContributions = ((await contribRes.json().catch(() => [])) as Array<Record<string, unknown>>);
          }
        }

        const ratingSum = approvedReviews.reduce((acc, r) => acc + Number(r.rating || 0), 0);
        const noiseRows = approvedReviews.filter((r) => r.noise_observed !== null && r.noise_observed !== undefined);
        const noiseSum = noiseRows.reduce((acc, r) => acc + Number(r.noise_observed || 0), 0);

        return jsonResponse(request, env, {
          reviewsEnabled: seoCtx.settings.feature_flags?.community_reviews !== false,
          photosEnabled: seoCtx.settings.feature_flags?.community_photos !== false,
          pricingUnlocked,
          summary: {
            count: approvedReviews.length,
            avgRating:
              approvedReviews.length > 0
                ? Number((ratingSum / approvedReviews.length).toFixed(1))
                : null,
            wifiYes: approvedReviews.filter((r) => r.wifi_confirmed === 'yes').length,
            wifiNo: approvedReviews.filter((r) => r.wifi_confirmed === 'no').length,
            socketsYes: approvedReviews.filter((r) => r.sockets_confirmed === 'yes').length,
            socketsNo: approvedReviews.filter((r) => r.sockets_confirmed === 'no').length,
            avgNoise:
              noiseRows.length > 0 ? Number((noiseSum / noiseRows.length).toFixed(1)) : null,
          },
          reviews: approvedReviews,
          myPendingReviews: [],
          contributions: approvedContributions,
          myPendingContributions: [],
        });
      }

      const lookup = cleanStr(decodeURIComponent(rawRest), 120);
      const cafe = seoCtx.locations.find(
        (l) =>
          l.published !== false &&
          ((l.slug || '').toLowerCase() === lookup.toLowerCase() || l.id === lookup)
      );
      if (!cafe) {
        return jsonResponse(request, env, { error: 'Cafe not found.' }, 404);
      }

      const accessRule = cafe.access_rule || 'inherit';
      const globalAccess = seoCtx.settings.access_control;
      const unlockedSections = {
        wifi_details: false,
        power_sockets: false,
        workspace_details: false,
        food_menu: false,
        menu_pricing: false,
        amenities: false,
        subscriber_benefits: false,
        booking: false,
      };
      const allowedPlans = Array.isArray(cafe.allowed_plan_ids) ? cafe.allowed_plan_ids : [];
      const planAllowed =
        accessRule !== 'specific_plans' ||
        allowedPlans.length === 0 ||
        allowedPlans.includes(subscription.plan_id);

      (Object.keys(unlockedSections) as Array<keyof typeof unlockedSections>).forEach((sec) => {
        if (sec === 'booking') {
          unlockedSections.booking = false;
          return;
        }
        const override = cafe.locked_sections_override?.[sec];
        let requiresSub: boolean;
        if (override === 'public') requiresSub = false;
        else if (override === 'subscription') requiresSub = true;
        else if (accessRule === 'free_public') requiresSub = false;
        else if (accessRule === 'subscription_required' || accessRule === 'specific_plans') requiresSub = true;
        else {
          requiresSub =
            globalAccess?.default_rule === 'subscription_required'
              ? globalAccess?.sections?.[sec] !== 'public'
              : globalAccess?.sections?.[sec] === 'subscription';
        }
        unlockedSections[sec] = Boolean(
          !requiresSub || (subscription.effective_active && planAllowed && Boolean(subPerms[sec]))
        );
      });

      const lockedSections = (Object.keys(unlockedSections) as Array<keyof typeof unlockedSections>).filter(
        (k) => k !== 'booking' && !unlockedSections[k]
      );
      const hasAccess = Boolean(
        accessRule === 'free_public' ||
          (subscription.effective_active &&
            planAllowed &&
            (Object.keys(unlockedSections) as Array<keyof typeof unlockedSections>)
              .filter((k) => k !== 'booking')
              .some((k) => unlockedSections[k]))
      );

      const access = {
        hasAccess,
        viewerState: subscription.effective_active ? ('subscribed' as const) : ('free' as const),
        cafeRule: accessRule,
        allowedPlanIds: allowedPlans,
        unlockedSections,
        lockedSections,
        lockReason:
          lockedSections.length === 0
            ? ('none' as const)
            : subscription.effective_active
            ? ('plan_restricted' as const)
            : ('no_subscription' as const),
      };

      const sanitized: LocationItem = { ...cafe, access };
      delete sanitized.access_rule;
      delete sanitized.allowed_plan_ids;
      delete sanitized.locked_sections_override;

      if (!unlockedSections.wifi_details) {
        sanitized.wifi_mbps = null;
        sanitized.wifi_password = '';
      }
      if (!unlockedSections.power_sockets) {
        sanitized.sockets_count = null;
      }
      if (!unlockedSections.workspace_details) {
        sanitized.seating_info = '';
        sanitized.ambience = '';
        sanitized.min_spend = null;
        sanitized.time_limit = null;
        sanitized.avoid_if = null;
        sanitized.claims = [];
      }
      if (!unlockedSections.food_menu) {
        sanitized.popular_items = [];
        sanitized.menu_services = [];
        sanitized.menu_items = [];
        sanitized.menu_url = '';
      }
      if (!unlockedSections.menu_pricing) {
        sanitized.coffee_price = null;
        sanitized.tea_price = null;
        sanitized.snacks_price = null;
        sanitized.desserts_price = null;
        sanitized.meals_price = null;
        const stripItemPrice = (txt: string): string =>
          String(txt || '')
            .replace(/\s*\([^)]*(?:₹|Rs\.?)[^)]*\)/gi, '')
            .replace(/\s*(?:from|under|at|approx\.?)?\s*₹\s*\d+(?:\s*[–-]\s*₹?\s*\d+)?/gi, '')
            .replace(/\s{2,}/g, ' ')
            .trim();
        sanitized.popular_items = (sanitized.popular_items || []).map(stripItemPrice).filter(Boolean);
        sanitized.menu_services = (sanitized.menu_services || []).map((m) => ({
          ...m,
          price: 'Cafe Desk Plus',
        }));
        sanitized.menu_items = (sanitized.menu_items || []).map((m) => ({
          ...m,
          name: stripItemPrice(m.name),
          price_inr: 0,
          discount_price_inr: null,
        }));
      }
      if (!unlockedSections.amenities) {
        sanitized.facilities = [];
        sanitized.website_url = '';
        sanitized.instagram_url = '';
        sanitized.other_social_links = '';
        sanitized.phone = '';
      }
      if (!unlockedSections.subscriber_benefits) {
        sanitized.offers = [];
        sanitized.student_discount = null;
        sanitized.subscriber_benefits = [];
      }

      return jsonResponse(request, env, { cafe: sanitized, access });
    }

    const adminBridge = {
      cleanStr,
      getSupabaseConfig,
      getSigningSecret,
      jsonResponse,
      parseCookies,
      buildCookieHeader,
      signJsonToken,
      verifyJsonToken,
      supabaseServiceRest,
      randomHex,
      timingSafeEqualStr,
    };

    const upgradeResponse = await handleWorkerUpgradeRoutes(request, env, {
      cleanStr,
      jsonResponse,
      supabaseServiceRest,
      resolveWorkerUser,
      loadCatalogAndSettings: (e) => getWorkerCatalogAndSettings(e, adminBridge),
      resolveSubscriptionForUser: async (e, s, bt) => {
        const plans = await fetchPlansFromSupabaseOrDefault(e);
        const { subscription } = await fetchUserSubscriptionFromSupabase(
          e,
          s as WorkerSessionPayload,
          bt,
          plans
        );
        return subscription;
      },
      requireAdmin: async (req, e) => {
        const res = await requireWorkerAdmin(req, e, adminBridge);
        if (!res.ok) return { ok: false, response: res.response };
        return { ok: true, username: res.admin.username };
      },
    });
    if (upgradeResponse) {
      return upgradeResponse;
    }

    const adminOrBootstrapResponse = await handleWorkerAdminAndBootstrapRoutes(
      request,
      env,
      adminBridge
    );
    if (adminOrBootstrapResponse) {
      return adminOrBootstrapResponse;
    }

    return jsonResponse(request, env, { error: 'API route not found.' }, 404);
}
