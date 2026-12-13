import type { LocalGuideArticle } from '../config/guides';
import type { SeoPageFaq } from '../config/seoPages';
import type { LocationItem, SiteSettings } from '../types/cms';

export const OFFICIAL_BRAND_IMAGE_PATH = '/cafedesk-bengaluru-cafe-discovery.webp';
export const OFFICIAL_BRAND_IMAGE_ALT =
  'CafeDesk – Discover affordable and laptop-friendly cafes in Bengaluru.';

export function toAbsoluteSeoUrl(baseUrl: string, pathOrUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  if (!pathOrUrl) return `${cleanBase}/`;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${cleanBase}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

export function buildImageObjectSchema(
  baseUrl: string,
  imagePathOrUrl = OFFICIAL_BRAND_IMAGE_PATH,
  caption = OFFICIAL_BRAND_IMAGE_ALT,
  name = 'CafeDesk Official Logo – Bengaluru Cafe Discovery'
) {
  const absUrl = toAbsoluteSeoUrl(baseUrl, imagePathOrUrl);
  const isOfficialBrandWebp = absUrl.endsWith(OFFICIAL_BRAND_IMAGE_PATH);
  return {
    '@context': 'https://schema.org',
    '@type': 'ImageObject',
    '@id': `${baseUrl.replace(/\/+$/, '')}/#brand-image`,
    name,
    url: absUrl,
    contentUrl: absUrl,
    ...(isOfficialBrandWebp
      ? {
          width: 1200,
          height: 1200,
          encodingFormat: 'image/webp',
          representativeOfPage: true,
        }
      : {}),
    caption,
  };
}

export function buildOrganizationSchema(
  baseUrl: string,
  settings: Pick<
    SiteSettings,
    | 'brand_name'
    | 'seo_home_description'
    | 'instagram_url'
    | 'twitter_url'
    | 'linkedin_url'
    | 'contact_email'
    | 'seo_og_image'
  >
) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const sameAs = [settings.instagram_url, settings.twitter_url, settings.linkedin_url]
    .map((u) => (u || '').trim())
    .filter((u) => /^https?:\/\//i.test(u));
  const rawImg = settings.seo_og_image;
  const effectiveImg =
    !rawImg || rawImg.includes('hero_cafedesk_interior') ? OFFICIAL_BRAND_IMAGE_PATH : rawImg;
  const logoObj = buildImageObjectSchema(baseUrl, effectiveImg);

  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${cleanBase}/#organization`,
    name: settings.brand_name || 'CafeDesk',
    url: toAbsoluteSeoUrl(baseUrl, '/'),
    description:
      settings.seo_home_description ||
      'Discover the best affordable cafes in Bengaluru with CafeDesk. Find cafes with Wi-Fi, charging sockets, laptop-friendly spaces, food, beverages and directions.',
    logo: {
      '@type': 'ImageObject',
      url: logoObj.url,
      contentUrl: logoObj.contentUrl,
      ...(logoObj.width ? { width: logoObj.width, height: logoObj.height } : {}),
      ...(logoObj.encodingFormat ? { encodingFormat: logoObj.encodingFormat } : {}),
      caption: logoObj.caption,
    },
    image: logoObj.url,
    ...(settings.contact_email ? { email: settings.contact_email } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
}

export function buildWebSiteSchema(baseUrl: string, brandName = 'CafeDesk') {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${cleanBase}/#website`,
    name: brandName || 'CafeDesk',
    url: `${cleanBase}/`,
    publisher: {
      '@id': `${cleanBase}/#organization`,
    },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${cleanBase}/discover?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

export function buildWebPageSchema(
  baseUrl: string,
  opts: {
    path?: string;
    title: string;
    description: string;
    imageUrl?: string;
    imageAlt?: string;
  }
) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const pageUrl = toAbsoluteSeoUrl(baseUrl, opts.path || '/');
  const rawImg = opts.imageUrl;
  const effectiveImg =
    !rawImg || rawImg.includes('hero_cafedesk_interior') ? OFFICIAL_BRAND_IMAGE_PATH : rawImg;
  const imgUrl = toAbsoluteSeoUrl(baseUrl, effectiveImg);
  const isOfficialBrandWebp = imgUrl.endsWith(OFFICIAL_BRAND_IMAGE_PATH);

  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${pageUrl}#webpage`,
    url: pageUrl,
    name: opts.title,
    description: opts.description,
    isPartOf: {
      '@id': `${cleanBase}/#website`,
    },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: imgUrl,
      contentUrl: imgUrl,
      ...(isOfficialBrandWebp
        ? { width: 1200, height: 1200, encodingFormat: 'image/webp' }
        : {}),
      caption: opts.imageAlt || OFFICIAL_BRAND_IMAGE_ALT,
    },
    inLanguage: 'en-IN',
  };
}

export function buildBreadcrumbSchema(
  baseUrl: string,
  items: Array<{ name: string; path: string }>
) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: toAbsoluteSeoUrl(baseUrl, item.path),
    })),
  };
}

export function buildFaqSchema(faqs: SeoPageFaq[]) {
  if (!faqs || faqs.length === 0) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  };
}

export function buildItemListSchema(
  baseUrl: string,
  name: string,
  description: string,
  cafes: LocationItem[]
) {
  if (!cafes || cafes.length === 0) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    description,
    numberOfItems: cafes.length,
    itemListElement: cafes.slice(0, 20).map((cafe, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: `${cafe.name} (${cafe.area})`,
      url: toAbsoluteSeoUrl(baseUrl, `/cafe/${encodeURIComponent(cafe.slug || cafe.id)}`),
    })),
  };
}

export function buildCollectionPageSchema(
  baseUrl: string,
  path: string,
  name: string,
  description: string,
  cafes: LocationItem[]
) {
  const canonicalUrl = toAbsoluteSeoUrl(baseUrl, path);
  const mainEntity = buildItemListSchema(baseUrl, name, description, cafes);
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${canonicalUrl}#collection`,
    url: canonicalUrl,
    name,
    description,
    isPartOf: {
      '@type': 'WebSite',
      url: `${baseUrl.replace(/\/+$/, '')}/`,
    },
    ...(mainEntity ? { mainEntity } : {}),
  };
}

export function buildCafeSchema(baseUrl: string, cafe: LocationItem) {
  // Never emit curated LocalBusiness/CafeOrCoffeeShop schema for ephemeral Google-only routes
  if (cafe.isLiveGooglePlace || !cafe.name || !cafe.address) return null;

  const canonicalUrl = toAbsoluteSeoUrl(baseUrl, `/cafe/${encodeURIComponent(cafe.slug || cafe.id)}`);
  const schema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'CafeOrCoffeeShop',
    '@id': `${canonicalUrl}#cafe`,
    name: cafe.name,
    url: canonicalUrl,
    description:
      cafe.verdict ||
      cafe.description ||
      `${cafe.name} in ${cafe.area}, ${cafe.city || 'Bengaluru'}.`,
    servesCuisine: ['Coffee', 'Tea', 'Cafe Snacks'],
    address: {
      '@type': 'PostalAddress',
      streetAddress: cafe.address,
      addressLocality: cafe.area || cafe.city || 'Bengaluru',
      addressRegion: 'Karnataka',
      addressCountry: 'IN',
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonicalUrl,
    },
  };

  if (cafe.photos_approved && cafe.photos.length > 0) {
    schema.image = toAbsoluteSeoUrl(baseUrl, cafe.photos[0]);
  }
  if (cafe.lat !== null && cafe.lng !== null) {
    schema.geo = {
      '@type': 'GeoCoordinates',
      latitude: cafe.lat,
      longitude: cafe.lng,
    };
  }
  if (cafe.phone) {
    schema.telephone = cafe.phone;
  }
  if (cafe.website_url && /^https?:\/\//i.test(cafe.website_url)) {
    schema.sameAs = [cafe.website_url, cafe.instagram_url]
      .map((u) => (u || '').trim())
      .filter((u) => /^https?:\/\//i.test(u));
  }
  if (cafe.price_range) {
    schema.priceRange = cafe.price_range;
  }
  // Only emit aggregateRating if real verified rating + count exist (never invent ratings!)
  if (cafe.rating !== null && cafe.rating_count !== null && cafe.rating_count > 0) {
    schema.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(cafe.rating.toFixed(1)),
      reviewCount: cafe.rating_count,
      bestRating: 5,
      worstRating: 1,
    };
  }

  return schema;
}

export function buildArticleSchema(
  baseUrl: string,
  guide: LocalGuideArticle,
  brandName = 'Cafe Desk'
) {
  const url = toAbsoluteSeoUrl(baseUrl, `/guides/${guide.slug}`);
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: guide.title,
    description: guide.metaDescription,
    image: toAbsoluteSeoUrl(baseUrl, guide.coverImage),
    datePublished: guide.publishedDate,
    dateModified: guide.updatedDate,
    author: {
      '@type': 'Organization',
      name: guide.authorName,
      url: toAbsoluteSeoUrl(baseUrl, '/about'),
    },
    publisher: {
      '@type': 'Organization',
      name: brandName,
      url: toAbsoluteSeoUrl(baseUrl, '/'),
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': url,
    },
  };
}
