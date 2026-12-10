declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export const ANALYTICS_CONSENT_KEY = 'cafedesk_analytics_consent_v1';

export type PlatformAnalyticsEvent =
  | 'homepage_visit'
  | 'search_performed'
  | 'cafe_card_click'
  | 'login_page_view'
  | 'google_login_attempt'
  | 'registration_success'
  | 'subscription_upgrade'
  | 'wishlist_add'
  | 'cafe_suggestion';

let initializedGaId = '';

export function getAnalyticsConsent(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(ANALYTICS_CONSENT_KEY);
    if (raw === 'declined' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function setAnalyticsConsent(allowed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, allowed ? 'granted' : 'declined');
    window.dispatchEvent(new CustomEvent('cafedesk:analytics-consent', { detail: { allowed } }));
  } catch {
    // Ignore storage errors
  }
}

export function isValidGa4Id(id: string | undefined | null): boolean {
  if (!id) return false;
  return /^(G|AW|GT)-[A-Z0-9]{4,20}$/i.test(id.trim());
}

export function initAnalyticsIfConfigured(measurementId: string | undefined | null): boolean {
  if (typeof window === 'undefined' || !getAnalyticsConsent() || !isValidGa4Id(measurementId)) {
    return false;
  }
  const cleanId = measurementId!.trim();
  if (initializedGaId === cleanId && typeof window.gtag === 'function') {
    return true;
  }

  initializedGaId = cleanId;
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag(...args: unknown[]) {
      window.dataLayer!.push(args);
    };
  }
  window.gtag('js', new Date());
  window.gtag('config', cleanId, {
    send_page_view: false,
    anonymize_ip: true,
  });

  if (!document.querySelector(`script[data-ga-id="${cleanId}"]`)) {
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(cleanId)}`;
    script.setAttribute('data-ga-id', cleanId);
    document.head.appendChild(script);
  }

  return true;
}

export function trackPageView(path: string, title?: string): void {
  if (
    typeof window === 'undefined' ||
    !getAnalyticsConsent() ||
    typeof window.gtag !== 'function' ||
    !initializedGaId
  ) {
    return;
  }
  window.gtag('event', 'page_view', {
    page_path: path,
    page_title: title || document.title,
    page_location: window.location.href,
  });
}

export function trackAnalyticsEvent(
  eventName:
    | 'cafe_view'
    | 'directions_click'
    | 'search_query'
    | 'membership_cta'
    | 'landing_page_view'
    | 'guide_view',
  params?: Record<string, string | number | boolean>
): void {
  if (
    typeof window === 'undefined' ||
    !getAnalyticsConsent() ||
    typeof window.gtag !== 'function' ||
    !initializedGaId
  ) {
    return;
  }
  window.gtag('event', eventName, params || {});
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function trackPlatformEvent(
  event: PlatformAnalyticsEvent,
  label = '',
  path?: string,
  meta?: Record<string, unknown>
): void {
  if (typeof window === 'undefined' || !getAnalyticsConsent()) return;

  const cleanLabel = String(label || '').trim().slice(0, 140);
  const targetPath = path || window.location.pathname;

  if (typeof window.gtag === 'function' && initializedGaId) {
    window.gtag('event', event, {
      event_label: cleanLabel || undefined,
      page_path: targetPath,
      ...(meta || {}),
    });
  }

  const endpoint = API_BASE_URL ? `${API_BASE_URL}/api/analytics/event` : '/api/analytics/event';
  try {
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      keepalive: true,
      body: JSON.stringify({
        event,
        label: cleanLabel,
        path: targetPath,
        meta: meta || {},
      }),
    }).catch(() => {});
  } catch {
    // Ignore telemetry network errors
  }
}
