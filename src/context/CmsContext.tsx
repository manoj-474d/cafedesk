import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type {
  CafePromotionRecord,
  FeatureFlagKey,
  LocationItem,
  MediaAsset,
  NavigationItem,
  PublicBootstrapResponse,
  SiteSettings,
  TestimonialItem,
} from '../types/cms';
import { CAFES } from '../data/cafes';
import {
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_SCORING_CONFIG,
  SITE_CONFIG,
} from '../config/constants';
import { initAnalyticsIfConfigured } from '../utils/analytics';
import { fetchWithTimeout, getUserSessionHeaders, resolveApiUrl } from './AuthContext';

const FALLBACK_SETTINGS: SiteSettings = {
  brand_name: 'CafeDesk',
  brand_tagline: 'Bengaluru Cafe Discovery Platform',
  logo_url: '/cafedesk-logo-192.webp',
  favicon_url: '/favicon-32x32.png',
  accent_color: '#EA580C',
  business_legal_name: 'CafeDesk · Bengaluru Cafe Discovery',
  business_city: 'Bengaluru',
  business_address: 'Bengaluru, Karnataka',
  footer_copyright: '© 2026 CafeDesk. Bengaluru cafe discovery for coffee, study, and work.',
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
  banner_text: 'Discover Bengaluru cafes by budget (Under ₹100–₹500), Wi-Fi, sockets, food & live distance.',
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
  editorial_gallery: [
    {
      url: '/src/assets/images/editorial_coffee_pour_1794976060659.jpg',
      alt: 'Rosetta latte art beside a freshly baked flaky croissant on an oak table',
      caption: 'Single-origin espresso & morning viennoiserie',
    },
    {
      url: '/src/assets/images/editorial_workspace_lounge_1794976060874.jpg',
      alt: 'Remote worker at a sunlit oak window desk with wall sockets and cold brew',
      caption: 'Sunlit window desks with reachable wall power',
    },
    {
      url: '/src/assets/images/editorial_food_brunch_1794976061253.jpg',
      alt: 'Sourdough avocado tartine, pastries, and iced pour-over coffee on stone tabletop',
      caption: 'All-day sourdough plates & iced pour-overs',
    },
  ],
  seo_home_title: 'CafeDesk – Find Affordable & Laptop-Friendly Cafes in Bengaluru',
  seo_home_description:
    'Discover the best affordable cafes in Bengaluru with CafeDesk. Find cafes with Wi-Fi, charging sockets, laptop-friendly spaces, food, beverages and directions.',
  seo_locations_title: 'Explore Bengaluru Cafes & Interactive Map | CafeDesk',
  seo_locations_description:
    'Find cafes near you across Indiranagar, Koramangala, Jayanagar, Banashankari, Malleshwaram, Yelahanka & more. Filter by budget, food, Wi-Fi, sockets, and quietness.',
  seo_about_title: 'About CafeDesk & Discovery Standards',
  seo_about_description:
    'Learn how CafeDesk helps Bengaluru students and remote workers find reliable cafes with honest workspace and pricing info.',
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
  booking_policy_note: '',
  notify_new_booking: false,
  notify_new_customer: true,
  notify_new_payment: true,
  notify_new_suggestion: true,
  notification_email: '',
  feature_flags: { ...DEFAULT_FEATURE_FLAGS },
  scoring_config: {
    work_ready_weights: { ...DEFAULT_SCORING_CONFIG.work_ready_weights },
    confidence_weights: { ...DEFAULT_SCORING_CONFIG.confidence_weights },
  },
  cafe_of_the_week: {
    enabled: true,
    cafe_id: 'third-wave-indiranagar',
    cafe_slug: 'third-wave-indiranagar',
    headline_reason:
      'Consistent high-speed Wi-Fi, reachable charging sockets, and reliable seating across sunlit tables.',
    highlights: ['Fast Wi-Fi', 'Charging Sockets', 'Study & Work Friendly'],
  },
  referral_policy: {
    enabled: true,
    referrer_points: 25,
    referee_points: 15,
    headline: 'Invite Friends to Cafe Desk',
    description:
      'Earn +25 Explorer Points when a friend creates an account with your referral link.',
  },
};

const FALLBACK_NAV: NavigationItem[] = [
  { id: 1, location: 'header', label: 'Explore Cafes', url: '/discover', sort_order: 1, visible: true, is_external: false },
  { id: 2, location: 'header', label: 'Find My Cafe', url: '/finder', sort_order: 2, visible: true, is_external: false },
  { id: 3, location: 'header', label: 'Cafe Map', url: '/discover?view=map', sort_order: 3, visible: true, is_external: false },
  { id: 4, location: 'header', label: 'Pricing', url: '/pricing', sort_order: 4, visible: true, is_external: false },
  { id: 5, location: 'header', label: 'About', url: '/about', sort_order: 5, visible: true, is_external: false },
];

const FALLBACK_LOCATIONS: LocationItem[] = CAFES.map((c, idx) => {
  const coverPhoto = c.photos.length > 0 ? [c.photos[0]] : [];
  const shortVerdict = c.claims[0] ?? 'Bengaluru cafe listed from official website & public sources.';

  return {
    ...c,
    slug: c.id,
    city: 'Bengaluru',
    address: `${c.area}, Bengaluru`,
    phone: '',
    map_link: '',
    website_url: '',
    menu_url: '',
    instagram_url: '',
    place_id: '',
    lat: null,
    lng: null,
    timings: c.timings || '',
    verdict: shortVerdict,
    description: shortVerdict,
    photos: coverPhoto,
    photos_approved: coverPhoto.length > 0,
    wifi_available: 'unknown',
    wifi_mbps: null,
    wifi_password: '',
    wifi_verified: false,
    charging_sockets: 'unknown',
    sockets_count: null,
    sockets_claimed: false,
    sockets_verified: false,
    comfortable_seating: 'unknown',
    suitable_for_studying: 'unknown',
    suitable_for_working: 'unknown',
    noise_level: null,
    avg_cost_per_person: c.avg_cost_per_person ?? null,
    price_range: '',
    coffee_price: null,
    tea_price: null,
    snacks_price: null,
    meals_price: null,
    popular_items: (c.popular_items ?? [])
      .map((item) =>
        item
          .replace(/\s*\([^)]*(?:₹|Rs\.?)[^)]*\)/gi, '')
          .replace(/\s*(?:from|under|at|approx\.?)?\s*₹\s*\d+(?:\s*[–-]\s*₹?\s*\d+)?/gi, '')
          .trim()
      )
      .filter(Boolean),
    rating: null,
    rating_count: null,
    min_spend: null,
    laptop_friendly: c.laptop_friendly,
    time_limit: null,
    facilities: [],
    offers: [],
    subscriber_benefits: [],
    menu_services: (c.menu_services ?? []).map((m) => ({ ...m, price: '' })),
    menu_items: [],
    best_for: c.best_for ?? [],
    avoid_if: c.avoid_if,
    student_discount: c.student_discount,
    claims: c.claims ?? [],
    source_name: c.source_name || '',
    source_url: c.source_url || '',
    published: true,
    display_order: idx + 1,
    sample: false,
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
        menu_pricing: false,
        amenities: false,
        subscriber_benefits: false,
        booking: false,
      },
      lockedSections: [
        'wifi_details',
        'power_sockets',
        'workspace_details',
        'menu_pricing',
        'amenities',
        'subscriber_benefits',
        'booking',
      ],
      lockReason: 'guest',
    },
  };
});

interface CmsContextValue {
  locations: LocationItem[];
  settings: SiteSettings;
  navigation: NavigationItem[];
  testimonials: TestimonialItem[];
  media: MediaAsset[];
  activePromotions: CafePromotionRecord[];
  loading: boolean;
  isFeatureEnabled: (key: FeatureFlagKey) => boolean;
  refreshCms: () => Promise<void>;
}

const CmsContext = createContext<CmsContextValue>({
  locations: FALLBACK_LOCATIONS,
  settings: FALLBACK_SETTINGS,
  navigation: FALLBACK_NAV,
  testimonials: [],
  media: [],
  activePromotions: [],
  loading: true,
  isFeatureEnabled: () => true,
  refreshCms: async () => {},
});

export function CmsProvider({ children }: { children: React.ReactNode }) {
  const [locations, setLocations] = useState<LocationItem[]>(FALLBACK_LOCATIONS);
  const [settings, setSettings] = useState<SiteSettings>(FALLBACK_SETTINGS);
  const [navigation, setNavigation] = useState<NavigationItem[]>(FALLBACK_NAV);
  const [testimonials, setTestimonials] = useState<TestimonialItem[]>([]);
  const [media, setMedia] = useState<MediaAsset[]>([]);
  const [activePromotions, setActivePromotions] = useState<CafePromotionRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const refreshCms = useCallback(async () => {
    try {
      const res = await fetchWithTimeout(
        resolveApiUrl('/api/public/bootstrap'),
        {
          credentials: 'include',
          headers: getUserSessionHeaders(),
        },
        5500
      );
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) return;
      const data = (await res.json()) as PublicBootstrapResponse;
      if (Array.isArray(data.locations)) setLocations(data.locations);
      if (data.settings) {
        const legacyTaglines = new Set([
          'Find Your Perfect Workspace.',
          'Find Your Perfect Cafe. Work, Study & Relax.',
        ]);
        const legacySubtitles = new Set([
          'Discover cafes to work, study, meet and relax.',
          'Discover affordable, laptop-friendly cafes around Bengaluru.',
        ]);
        const legacyHomeTitles = new Set([
          'Cafe Desk – Find Your Perfect Cafe in Bengaluru',
          'CafeDesk – Find your desk, find your cafe in Bengaluru',
          'CafeDesk – Discover Best Cafes in Bengaluru | Affordable Cafes Near You',
          'CafeDesk – Best Cafes in Bengaluru | Affordable Cafes Near You',
          'CafeDesk – Best Cafes, Study Places & Wi-Fi Cafes in Bengaluru',
        ]);
        const legacyHomeDescs = new Set([
          'Discover nearby Bengaluru cafes for coffee, tea, studying, casual meetings, and remote working.',
          'Verified work and study-friendly cafes in Bengaluru with real WiFi speeds, plug points, noise levels, and cost details.',
          'Discover cafes in Bengaluru with CafeDesk. Explore affordable cafes, coffee shops, tea spots, menus, laptop-friendly spaces, Wi-Fi facilities and nearby places.',
          'Discover the best cafes in Bengaluru with CafeDesk. Find affordable cafes, coffee shops, budget-friendly places, Wi-Fi cafes, laptop-friendly spaces and great places to hang out near you.',
          'Find affordable cafes, study places, laptop-friendly cafes and Wi-Fi cafes in Bengaluru. Explore cafe facilities, charging sockets, menus and nearby locations with CafeDesk.',
        ]);
        const cleanTagline = legacyTaglines.has(data.settings.hero_tagline)
          ? FALLBACK_SETTINGS.hero_tagline
          : data.settings.hero_tagline;
        const cleanSubtitle = legacySubtitles.has(data.settings.hero_subtitle)
          ? FALLBACK_SETTINGS.hero_subtitle
          : data.settings.hero_subtitle;
        const cleanSeoHomeTitle =
          !data.settings.seo_home_title || legacyHomeTitles.has(data.settings.seo_home_title)
            ? FALLBACK_SETTINGS.seo_home_title
            : data.settings.seo_home_title;
        const cleanSeoHomeDesc =
          !data.settings.seo_home_description || legacyHomeDescs.has(data.settings.seo_home_description)
            ? FALLBACK_SETTINGS.seo_home_description
            : data.settings.seo_home_description;
        const cleanOgImg =
          !data.settings.seo_og_image ||
          data.settings.seo_og_image.includes('hero_cafedesk_interior')
            ? FALLBACK_SETTINGS.seo_og_image
            : data.settings.seo_og_image;
        setSettings({
          ...FALLBACK_SETTINGS,
          ...data.settings,
          brand_name:
            !data.settings.brand_name || data.settings.brand_name === 'Cafe Desk'
              ? FALLBACK_SETTINGS.brand_name
              : data.settings.brand_name,
          logo_url: data.settings.logo_url || FALLBACK_SETTINGS.logo_url,
          favicon_url: data.settings.favicon_url || FALLBACK_SETTINGS.favicon_url,
          seo_home_title: cleanSeoHomeTitle,
          seo_home_description: cleanSeoHomeDesc,
          seo_og_image: cleanOgImg,
          hero_tagline: cleanTagline || FALLBACK_SETTINGS.hero_tagline,
          hero_subtitle: cleanSubtitle || FALLBACK_SETTINGS.hero_subtitle,
          cafe_of_the_week: data.settings.cafe_of_the_week
            ? { ...FALLBACK_SETTINGS.cafe_of_the_week!, ...data.settings.cafe_of_the_week }
            : FALLBACK_SETTINGS.cafe_of_the_week,
          referral_policy: data.settings.referral_policy
            ? { ...FALLBACK_SETTINGS.referral_policy!, ...data.settings.referral_policy }
            : FALLBACK_SETTINGS.referral_policy,
          bookings_enabled: false,
          notify_new_booking: false,
          feature_flags: {
            ...DEFAULT_FEATURE_FLAGS,
            ...(data.settings.feature_flags || {}),
            bookings: false,
          },
          scoring_config: {
            work_ready_weights: {
              ...DEFAULT_SCORING_CONFIG.work_ready_weights,
              ...(data.settings.scoring_config?.work_ready_weights || {}),
            },
            confidence_weights: {
              ...DEFAULT_SCORING_CONFIG.confidence_weights,
              ...(data.settings.scoring_config?.confidence_weights || {}),
            },
          },
        });
      }
      if (Array.isArray(data.navigation)) setNavigation(data.navigation);
      if (Array.isArray(data.testimonials)) setTestimonials(data.testimonials);
      if (Array.isArray(data.media)) setMedia(data.media);
      if (Array.isArray(data.active_promotions)) setActivePromotions(data.active_promotions);
    } catch {
      // Keep fallback data on transient network errors
    } finally {
      setLoading(false);
    }
  }, []);

  const isFeatureEnabled = useCallback(
    (key: FeatureFlagKey) => {
      const flags = settings.feature_flags;
      if (!flags || typeof flags[key] !== 'boolean') {
        return DEFAULT_FEATURE_FLAGS[key];
      }
      return flags[key];
    },
    [settings.feature_flags]
  );

  useEffect(() => {
    void refreshCms();
    void fetch(resolveApiUrl('/api/analytics/visit'), {
      method: 'POST',
      credentials: 'include',
    }).catch(() => {});
    const onAuthChanged = () => {
      void refreshCms();
    };
    window.addEventListener('cafedesk:auth-changed', onAuthChanged);
    return () => window.removeEventListener('cafedesk:auth-changed', onAuthChanged);
  }, [refreshCms]);

  useEffect(() => {
    if (settings.accent_color) {
      document.documentElement.style.setProperty('--brand-accent', settings.accent_color);
    }
    if (settings.favicon_url) {
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.appendChild(link);
      }
      link.href = settings.favicon_url;
    }
    if (settings.analytics_id) {
      initAnalyticsIfConfigured(settings.analytics_id);
    }
  }, [settings.accent_color, settings.favicon_url, settings.analytics_id]);

  return (
    <CmsContext.Provider
      value={{
        locations,
        settings,
        navigation,
        testimonials,
        media,
        activePromotions,
        loading,
        isFeatureEnabled,
        refreshCms,
      }}
    >
      {children}
    </CmsContext.Provider>
  );
}

export function useCms() {
  return useContext(CmsContext);
}
