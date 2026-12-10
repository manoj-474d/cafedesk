import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, GitCompareArrows, Lock, Navigation, Star, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useDiscovery } from '../context/DiscoveryContext';
import { trackPlatformEvent } from '../utils/analytics';
import {
  buildGoogleMapsDirectionsUrl,
  formatDistanceKm,
  getCafeDetailRoute,
  getCafeSourceMeta,
  getPublicBudgetLabel,
  stripInlineRupeePrice,
} from '../utils/cafeHelpers';

export function CompareCafesDrawer() {
  const { pathname } = useLocation();
  const { getEffectiveLocation } = useDiscovery();
  const {
    authenticated,
    isSubscribed,
    openUpgradeModal,
    compareList,
    compareModalOpen,
    setCompareModalOpen,
    removeCompareCafe,
    clearCompare,
  } = useAuth();

  if (compareList.length === 0) return null;

  const isDetailRoute = /^\/(?:locations|cafe|discover)\/[^/]+/.test(pathname);
  const enrichedList = compareList.map((item) => getEffectiveLocation(item));

  const handleUnlockPrompt = () => {
    openUpgradeModal({
      featureName: 'Unlock More Cafe Details',
      requiredPlan: 'plus',
      description:
        'Find the perfect workspace with CafeDesk Premium. Unlock Wi-Fi speeds, charging socket counts, and itemized food & beverage prices from ₹79/month.',
    });
  };

  return (
    <>
      {/* Sticky Bottom Tray */}
      <div
        className={`fixed left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-2xl rounded-2xl bg-[#1c1613] text-[#faf7f2] border border-[#3d312a] shadow-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 ${
          isDetailRoute
            ? 'bottom-[calc(76px+env(safe-area-inset-bottom))] md:bottom-4'
            : 'bottom-[calc(72px+env(safe-area-inset-bottom))] md:bottom-4'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <GitCompareArrows className="w-4 h-4 text-[#f59e0b] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">
              Compare Cafes ({enrichedList.length}/3 selected)
            </p>
            <p className="text-[11px] text-[#d6cbba] truncate">
              {enrichedList.map((c) => c.name).join(' vs ')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setCompareModalOpen(true)}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-xs font-semibold transition-colors"
          >
            Compare ({enrichedList.length})
          </button>
          <button
            type="button"
            onClick={clearCompare}
            aria-label="Clear comparison tray"
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Side-by-Side Comparison Modal */}
      {compareModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Compare cafes side-by-side"
          className="fixed inset-0 z-50 bg-[#1c1613]/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCompareModalOpen(false)}
        >
          <div
            className="w-full max-w-5xl max-h-[90vh] overflow-auto rounded-t-3xl sm:rounded-2xl bg-[#faf7f2] border border-[#e6ddd0] shadow-2xl text-[#1c1613] animate-sheet-up pb-[env(safe-area-inset-bottom)] sm:pb-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 p-4 sm:p-5 bg-[#1c1613] text-white flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#f59e0b]">
                  Cafe Comparison · Side-by-Side (Up to 3 Cafes)
                </p>
                <h2 className="font-serif-display text-xl sm:text-2xl font-bold">
                  Location, Distance, Price Range, Laptop Fit, Wi-Fi &amp; Sockets
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCompareModalOpen(false)}
                aria-label="Close comparison"
                className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mobile Stacked Comparison Cards */}
            <div className="md:hidden p-4 space-y-3">
              {enrichedList.map((c) => {
                const wifiOk = c.access?.unlockedSections?.wifi_details ?? isSubscribed;
                const socketsOk = c.access?.unlockedSections?.power_sockets ?? isSubscribed;
                const priceOk = c.access?.unlockedSections?.menu_pricing ?? isSubscribed;
                const sourceMeta = getCafeSourceMeta(c);
                const dirUrl = buildGoogleMapsDirectionsUrl(c);
                const distLabel = formatDistanceKm(c.distanceKm);
                const cafeRoute = getCafeDetailRoute(c.slug, true);

                return (
                  <article
                    key={c.id}
                    className="rounded-2xl bg-white border border-[#e6ddd0] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] text-[#5c4e45] font-medium mb-0.5">
                          <span className="text-[#1b4d3e] font-semibold">{sourceMeta.label}</span>
                          {c.category ? ` · ${c.category}` : ''}
                        </p>
                        <Link
                          to={getCafeDetailRoute(c.slug, authenticated)}
                          onClick={() => {
                            trackPlatformEvent('cafe_card_click', c.name, cafeRoute);
                            setCompareModalOpen(false);
                          }}
                          className="font-serif-display text-lg font-bold text-[#1c1613] hover:text-[#b45309]"
                        >
                          {c.name}
                        </Link>
                        <p className="text-xs text-[#5c4e45]">
                          {c.area}
                          {distLabel ? ` · ${distLabel}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeCompareCafe(c.id)}
                        aria-label={`Remove ${c.name}`}
                        className="w-9 h-9 rounded-lg border border-[#e6ddd0] bg-[#faf7f2] text-[#5c4e45] hover:text-[#b91c1c] flex items-center justify-center shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0]">
                        <p className="text-[11px] font-semibold text-[#5c4e45]">Price Range</p>
                        <p className="font-mono-data tabular-nums font-bold mt-0.5">
                          {getPublicBudgetLabel(c)}
                        </p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0]">
                        <p className="text-[11px] font-semibold text-[#5c4e45]">Laptop Fit</p>
                        <p className="font-semibold mt-0.5">
                          {c.laptop_friendly
                            ? 'Laptop-friendly'
                            : c.suitable_for_studying === 'yes'
                            ? 'Study-friendly'
                            : 'Not verified'}
                        </p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0]">
                        <p className="text-[11px] font-semibold text-[#5c4e45]">Wi-Fi Speeds</p>
                        {wifiOk ? (
                          <p className="font-semibold mt-0.5">
                            {c.wifi_mbps !== null
                              ? `${c.wifi_mbps} Mbps`
                              : c.wifi_available === 'yes'
                              ? 'Available'
                              : 'Not verified'}
                          </p>
                        ) : (
                          <button
                            type="button"
                            onClick={handleUnlockPrompt}
                            className="mt-0.5 inline-flex items-center gap-1 text-[#b45309] font-semibold hover:underline text-left"
                          >
                            <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>Unlock More Cafe Details</span>
                          </button>
                        )}
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0]">
                        <p className="text-[11px] font-semibold text-[#5c4e45]">Charging Sockets</p>
                        {socketsOk ? (
                          <p className="font-semibold mt-0.5">
                            {c.sockets_count !== null
                              ? `${c.sockets_count} sockets`
                              : c.charging_sockets === 'yes' || c.sockets_claimed
                              ? 'Available'
                              : 'Not verified'}
                          </p>
                        ) : (
                          <button
                            type="button"
                            onClick={handleUnlockPrompt}
                            className="mt-0.5 inline-flex items-center gap-1 text-[#b45309] font-semibold hover:underline text-left"
                          >
                            <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>Unlock More Cafe Details</span>
                          </button>
                        )}
                      </div>
                      <div className="col-span-2 p-2.5 rounded-xl bg-[#faf7f2] border border-[#e6ddd0]">
                        <p className="text-[11px] font-semibold text-[#5c4e45]">Food &amp; Beverages</p>
                        {c.popular_items.length > 0 && (
                          <p className="text-xs text-[#1c1613] mt-0.5">
                            {c.popular_items.slice(0, 3).map(stripInlineRupeePrice).join(', ')}
                          </p>
                        )}
                        {!priceOk ? (
                          <button
                            type="button"
                            onClick={handleUnlockPrompt}
                            className="mt-1 inline-flex items-center gap-1 text-[#b45309] font-semibold hover:underline"
                          >
                            <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>Unlock itemized menu prices</span>
                          </button>
                        ) : (
                          <div className="mt-1 text-xs text-[#1b4d3e] font-mono-data">
                            {[
                              c.coffee_price ? `Coffee: ${c.coffee_price}` : '',
                              c.tea_price ? `Tea: ${c.tea_price}` : '',
                              c.snacks_price ? `Snacks: ${c.snacks_price}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'No itemized prices listed'}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                      <span className="text-[#5c4e45] truncate">{c.timings || 'Hours not available'}</span>
                      {dirUrl ? (
                        <a
                          href={dirUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 min-h-[40px] px-3 rounded-xl bg-[#b45309] text-white font-semibold shrink-0"
                        >
                          <span>Directions</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </a>
                      ) : (
                        <span className="text-[11px] text-[#8c7a6b]">Directions unavailable</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Desktop Comparison Table */}
            <div className="hidden md:block p-5 overflow-x-auto bg-white">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-[#e6ddd0]">
                    <th className="py-3 pr-4 font-semibold text-[#5c4e45] w-44">Compare Field</th>
                    {enrichedList.map((cafe) => {
                      const sourceMeta = getCafeSourceMeta(cafe);
                      const cafeRoute = getCafeDetailRoute(cafe.slug, true);
                      return (
                        <th key={cafe.id} className="py-3 px-3 min-w-[200px] align-top">
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-0.5">
                              <p className="text-[11px] font-medium text-[#5c4e45]">
                                <span className="text-[#1b4d3e] font-semibold">{sourceMeta.label}</span>
                                {cafe.category ? ` · ${cafe.category}` : ''}
                              </p>
                              <div>
                                <Link
                                  to={getCafeDetailRoute(cafe.slug, authenticated)}
                                  onClick={() => {
                                    trackPlatformEvent('cafe_card_click', cafe.name, cafeRoute);
                                    setCompareModalOpen(false);
                                  }}
                                  className="font-serif-display text-base font-bold text-[#1c1613] hover:text-[#b45309]"
                                >
                                  {cafe.name}
                                </Link>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeCompareCafe(cafe.id)}
                              aria-label={`Remove ${cafe.name}`}
                              className="p-1.5 rounded-lg text-[#5c4e45] hover:text-[#b91c1c]"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e6ddd0] text-[#1c1613]">
                  <tr>
                    <td className="py-3 pr-4 font-medium text-[#5c4e45]">Location &amp; Distance</td>
                    {enrichedList.map((c) => {
                      const distLabel = formatDistanceKm(c.distanceKm);
                      return (
                        <td key={c.id} className="py-3 px-3 font-medium">
                          <div className="space-y-0.5">
                            <p>{c.area}</p>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#5c4e45]">
                              {distLabel && (
                                <span className="inline-flex items-center gap-1 text-[#1b4d3e] font-mono-data tabular-nums font-semibold">
                                  <Navigation className="w-3 h-3" aria-hidden="true" />
                                  {distLabel}
                                </span>
                              )}
                              {c.rating !== null && (
                                <span className="inline-flex items-center gap-1 font-mono-data tabular-nums">
                                  <Star className="w-3 h-3 text-[#d97706] fill-[#d97706]" aria-hidden="true" />
                                  {c.rating.toFixed(1)}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-medium text-[#5c4e45]">Price Range</td>
                    {enrichedList.map((c) => (
                      <td key={c.id} className="py-3 px-3 font-mono-data tabular-nums font-semibold">
                        {getPublicBudgetLabel(c)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-medium text-[#5c4e45]">Laptop Friendliness</td>
                    {enrichedList.map((c) => (
                      <td key={c.id} className="py-3 px-3">
                        {c.laptop_friendly
                          ? 'Laptop-friendly'
                          : c.suitable_for_studying === 'yes'
                          ? 'Study-friendly'
                          : 'Not verified'}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-medium text-[#5c4e45]">Wi-Fi Speeds</td>
                    {enrichedList.map((c) => {
                      const wifiOk = c.access?.unlockedSections?.wifi_details ?? isSubscribed;
                      return (
                        <td key={c.id} className="py-3 px-3 font-medium">
                          {wifiOk ? (
                            c.wifi_mbps !== null ? (
                              `${c.wifi_mbps} Mbps`
                            ) : c.wifi_available === 'yes' ? (
                              'Wi-Fi available'
                            ) : (
                              'Not verified'
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={handleUnlockPrompt}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#b45309] hover:underline"
                            >
                              <Lock className="w-3 h-3" aria-hidden="true" />
                              <span>Unlock More Cafe Details</span>
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-medium text-[#5c4e45]">Charging Sockets</td>
                    {enrichedList.map((c) => {
                      const sockOk = c.access?.unlockedSections?.power_sockets ?? isSubscribed;
                      return (
                        <td key={c.id} className="py-3 px-3 font-medium">
                          {sockOk ? (
                            c.sockets_count !== null ? (
                              `${c.sockets_count} sockets`
                            ) : c.charging_sockets === 'yes' || c.sockets_claimed ? (
                              'Charging sockets available'
                            ) : (
                              'Not verified'
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={handleUnlockPrompt}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#b45309] hover:underline"
                            >
                              <Lock className="w-3 h-3" aria-hidden="true" />
                              <span>Unlock More Cafe Details</span>
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-medium text-[#5c4e45]">Food &amp; Beverages</td>
                    {enrichedList.map((c) => {
                      const ok = c.access?.unlockedSections?.menu_pricing ?? isSubscribed;
                      return (
                        <td key={c.id} className="py-3 px-3 space-y-1 text-xs">
                          {c.popular_items.length > 0 && (
                            <p className="text-[#1c1613]">
                              {c.popular_items.slice(0, 3).map(stripInlineRupeePrice).join(', ')}
                            </p>
                          )}
                          {!ok ? (
                            <button
                              type="button"
                              onClick={handleUnlockPrompt}
                              className="inline-flex items-center gap-1 font-semibold text-[#b45309] hover:underline"
                            >
                              <Lock className="w-3 h-3" aria-hidden="true" />
                              <span>Unlock More Cafe Details</span>
                            </button>
                          ) : (
                            <div className="space-y-0.5 font-mono-data text-[#1b4d3e]">
                              {c.coffee_price && <div>Coffee: {c.coffee_price}</div>}
                              {c.tea_price && <div>Tea: {c.tea_price}</div>}
                              {c.snacks_price && <div>Snacks: {c.snacks_price}</div>}
                              {!c.coffee_price && !c.tea_price && !c.snacks_price && (
                                <div className="text-[#5c4e45] font-sans">No itemized prices listed</div>
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-medium text-[#5c4e45]">Opening Hours &amp; Maps</td>
                    {enrichedList.map((c) => {
                      const dirUrl = buildGoogleMapsDirectionsUrl(c);
                      return (
                        <td key={c.id} className="py-3 px-3 space-y-1">
                          <p className="text-xs text-[#5c4e45]">{c.timings || 'Hours not available'}</p>
                          {dirUrl ? (
                            <a
                              href={dirUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#b45309] hover:underline"
                            >
                              <span>Directions</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-xs text-[#8c7a6b]">Directions unavailable</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
