/**
 * Lightweight index of Bengaluru SEO categories & editorial guide count for HomePage,
 * avoiding importing full 1,800-line seoPages.ts & 650-line guides.ts into the initial bundle.
 */
export const HOME_SEO_CATEGORY_LINKS: ReadonlyArray<{
  slug: string;
  path: string;
  kicker: string;
}> = [
  { slug: 'cafes-in-bengaluru', path: '/cafes-in-bengaluru', kicker: 'Bengaluru Citywide Directory' },
  { slug: 'best-cafes-in-bengaluru', path: '/best-cafes-in-bengaluru', kicker: 'Bengaluru Curated Directory' },
  { slug: 'affordable-cafes-in-bengaluru', path: '/affordable-cafes-in-bengaluru', kicker: 'Budget Bengaluru Cafes' },
  { slug: 'budget-cafes-in-bengaluru', path: '/budget-cafes-in-bengaluru', kicker: 'Daily Value Picks' },
  { slug: 'cafes-under-100-in-bengaluru', path: '/cafes-under-100-in-bengaluru', kicker: 'Pocket-Friendly Under ₹100' },
  { slug: 'cafes-under-200-in-bengaluru', path: '/cafes-under-200-in-bengaluru', kicker: 'Everyday Value Picks' },
  { slug: 'budget-coffee-shops-in-bengaluru', path: '/budget-coffee-shops-in-bengaluru', kicker: 'Value Coffee Discovery' },
  { slug: 'coffee-shops-in-bengaluru', path: '/coffee-shops-in-bengaluru', kicker: 'Bengaluru Coffee Guide' },
  { slug: 'tea-shops-in-bengaluru', path: '/tea-shops-in-bengaluru', kicker: 'Chai & Tea Spots' },
  { slug: 'bakeries-in-bengaluru', path: '/bakeries-in-bengaluru', kicker: 'Bakeries & Quick Bites' },
  { slug: 'juice-shops-in-bengaluru', path: '/juice-shops-in-bengaluru', kicker: 'Cold Beverages & Refreshers' },
  { slug: 'study-friendly-cafes-in-bengaluru', path: '/study-friendly-cafes-in-bengaluru', kicker: 'Study & Focus Cafes' },
  { slug: 'laptop-friendly-cafes-in-bengaluru', path: '/laptop-friendly-cafes-in-bengaluru', kicker: 'Laptop & Remote Work' },
  { slug: 'cafes-with-wifi-in-bengaluru', path: '/cafes-with-wifi-in-bengaluru', kicker: 'Wi-Fi Verified Discovery' },
  { slug: 'cafes-with-charging-points-in-bengaluru', path: '/cafes-with-charging-points-in-bengaluru', kicker: 'Power Sockets & Laptop Desks' },
  { slug: 'family-friendly-cafes-in-bengaluru', path: '/family-friendly-cafes-in-bengaluru', kicker: 'Families, Brunch & Desserts' },
  { slug: 'budget-breakfast-cafes-in-bengaluru', path: '/budget-breakfast-cafes-in-bengaluru', kicker: 'Morning Brews & Bites' },
];

export const TOTAL_LOCAL_GUIDES_COUNT = 15;
