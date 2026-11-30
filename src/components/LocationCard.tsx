import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  GitCompareArrows,
  Globe,
  Heart,
  Images,
  Instagram,
  Laptop,
  Lock,
  MapPin,
  Navigation,
  Plug,
  Share2,
  Star,
  Utensils,
  Volume2,
  Wifi,
} from 'lucide-react';
import { getNoiseSummary } from '../config/constants';
import { locationToLibrarySnapshot, useAuth } from '../context/AuthContext';
import { useCms } from '../context/CmsContext';
import { useDiscovery } from '../context/DiscoveryContext';
import type { LocationItem } from '../types/cms';
import {
  buildGoogleMapsDirectionsUrl,
  formatDistanceKm,
  getCafeDetailRoute,
  getCafeOpenStatus,
  getCafeSourceMeta,
  getStartingPriceLabel,
  getWorkspaceTypesForCafe,
  stripInlineRupeePrice,
} from '../utils/cafeHelpers';
import { isFamilyFriendlyCafe, isOutdoorFriendly } from '../utils/cafeRecommendations';
import {
  computeInformationConfidenceScore,
  computeWorkReadyScore,
} from '../utils/cafeScoring';
import { getCafeLowestVerifiedMenuPrice, type ParsedMenuEntry } from '../utils/smartFoodSearch';
import { ResilientPhoto } from './ResilientPhoto';

interface LocationCardProps {
  location: LocationItem & { distanceKm?: number | null };
  matchScore?: number;
  matchReasons?: string[];
  matchedMenuItems?: ParsedMenuEntry[];
}

export function LocationCard({
  location,
  matchScore,
  matchReasons,
  matchedMenuItems,
}: LocationCardProps) {
  const { getEffectiveLocation } = useDiscovery();
  const { settings, isFeatureEnabled } = useCms();
  const {
    authenticated,
    isSubscribed,
    isExpired,
    hasPermission,
    openUpgradeModal,
    isCafeSaved,
    isCafeFavourite,
    toggleSaveCafe,
    compareList,
    toggleCompareCafe,
  } = useAuth();
  const [copiedShare, setCopiedShare] = useState(false);

  const loc = location.distanceKm !== undefined ? location : getEffectiveLocation(location);
  const showQualityScores = isFeatureEnabled('quality_scores');
  const workReadyResult = showQualityScores
    ? computeWorkReadyScore(loc, settings.scoring_config)
    : null;
  const confidenceResult = showQualityScores
    ? computeInformationConfidenceScore(loc, settings.scoring_config)
    : null;
  const familyFriendly = isFamilyFriendlyCafe(loc);

  const unlocked = loc.access?.unlockedSections;
  const wifiUnlocked = unlocked ? unlocked.wifi_details : isSubscribed;
  const socketsUnlocked = unlocked ? unlocked.power_sockets : isSubscribed;
  const workspaceUnlocked = unlocked ? unlocked.workspace_details : isSubscribed;
  const menuPricingUnlocked = unlocked ? unlocked.menu_pricing : hasPermission('menu_pricing');
  const amenitiesUnlocked = unlocked ? unlocked.amenities : isSubscribed;
  const compareAllowed = hasPermission('compare');

  const detailRoute = getCafeDetailRoute(loc.slug, authenticated);
  const directionsUrl = buildGoogleMapsDirectionsUrl(loc);
  const sourceMeta = getCafeSourceMeta(loc);
  const startingPrice = menuPricingUnlocked ? getStartingPriceLabel(loc) : 'Plus ₹79';
  const lowestMenuPrice = getCafeLowestVerifiedMenuPrice(loc);
  const workspaceTypes = getWorkspaceTypesForCafe(loc);
  const openStatus = getCafeOpenStatus(loc.timings);
  const approvedPhoto =
    loc.photos_approved && loc.photos.length > 0 ? loc.photos[0] : undefined;
  const distText = formatDistanceKm(loc.distanceKm);
  const noiseSummary = getNoiseSummary(loc.noise_level);
  const outdoorFriendly = isOutdoorFriendly(loc);
  const cafeKey = loc.slug || loc.id;
  const saved = isCafeSaved(cafeKey);
  const favourited = isCafeFavourite(cafeKey);
  const inCompare = compareList.some((c) => c.id === loc.id);
  const snapshot = locationToLibrarySnapshot(loc);

  const wifiDisplay =
    loc.wifi_mbps !== null
      ? `${loc.wifi_mbps} Mbps`
      : loc.wifi_available === 'yes'
      ? 'Wi-Fi Ready'
      : loc.wifi_available === 'no'
      ? 'No Wi-Fi'
      : 'Not verified';

  const socketsDisplay =
    loc.sockets_count !== null
      ? `${loc.sockets_count} plugs`
      : loc.charging_sockets === 'yes' || loc.sockets_claimed
      ? 'Plugs available'
      : loc.charging_sockets === 'no'
      ? 'No plugs'
      : 'Not verified';

  const noiseDisplay = noiseSummary ?? 'Not verified';

  const costDisplay =
    lowestMenuPrice !== null && loc.avg_cost_per_person !== null
      ? `From ₹${lowestMenuPrice} · Avg ₹${loc.avg_cost_per_person}`
      : lowestMenuPrice !== null
      ? `From ₹${lowestMenuPrice}`
      : loc.avg_cost_per_person !== null
      ? `Avg ₹${loc.avg_cost_per_person}`
      : 'Price not available';

  const promptSubscription = (featureName: string, description: string) => {
    openUpgradeModal({
      featureName,
      requiredPlan: 'plus',
      description: isExpired
        ? `Your subscription has expired. Renew your Cafe Desk plan to unlock ${featureName.toLowerCase()}.`
        : description,
    });
  };

  const handleSaveToggle = async (asFavourite: boolean) => {
    await toggleSaveCafe(snapshot, asFavourite);
  };

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/cafe/${encodeURIComponent(loc.slug || loc.id)}`;
    const shareData = {
      title: `${loc.name} · Cafe Desk`,
      text: `Check out ${loc.name} in ${loc.area}, Bengaluru on Cafe Desk.`,
      url: shareUrl,
    };
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share(shareData);
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      // Ignore cancelled share sheet
    }
  };

  const summaryHighlights = [
    ...workspaceTypes,
    ...(workspaceUnlocked && outdoorFriendly ? ['Outdoor Seating'] : []),
    ...loc.popular_items
      .slice(0, 2)
      .map((item) => (menuPricingUnlocked ? item : stripInlineRupeePrice(item)))
      .filter(Boolean),
  ];

  return (
    <article className="group bg-white rounded-2xl border border-[#e6ddd0] hover:border-[#b45309]/40 shadow-xs hover:shadow-md transition-all overflow-hidden flex flex-col">
      {/* Header Photo */}
      <div className="relative">
        <Link
          to={detailRoute}
          className="block relative aspect-[16/10] overflow-hidden bg-[#f3ede3]"
        >
          {approvedPhoto ? (
            <ResilientPhoto
              key={approvedPhoto}
              src={approvedPhoto}
              alt={`${loc.name} cafe in ${loc.area}, ${loc.city || 'Bengaluru'} – coffee and seating`}
              width={800}
              height={500}
              className="w-full h-full"
              imgClassName="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
            />
          ) : (
            <div className="w-full h-full bg-[#f3ede3] p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-mono-data uppercase tracking-wider font-medium text-[#5c4e45]">
                  {loc.city}
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-[#1c1613]">
                  <MapPin className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                  {loc.area}
                </span>
              </div>
              <div>
                <p className="font-serif-display text-lg font-bold text-[#1c1613] line-clamp-1">
                  {loc.name}
                </p>
                <p className="text-xs text-[#5c4e45] mt-0.5">Official cafe snapshot</p>
              </div>
            </div>
          )}

          {/* Subtle Top-Left Badges */}
          <div className="absolute top-3 left-3 right-14 flex flex-wrap items-center gap-1.5 pointer-events-none">
            {wifiUnlocked && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/95 backdrop-blur-xs text-[#1c1613] border border-[#e6ddd0] font-mono-data text-[11px] font-semibold shadow-xs">
                <Wifi className="w-3 h-3 text-[#1b4d3e]" aria-hidden="true" />
                <span>{wifiDisplay}</span>
              </span>
            )}
            {menuPricingUnlocked && startingPrice && startingPrice !== 'Price not available' && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/95 backdrop-blur-xs text-[#1c1613] border border-[#e6ddd0] font-mono-data text-[11px] font-semibold shadow-xs">
                <span>{startingPrice}</span>
              </span>
            )}
          </div>

          {/* Photo Counter */}
          {loc.photos.length > 1 && (
            <div className="absolute bottom-3 left-3 pointer-events-none">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1c1613]/80 text-white font-mono-data text-[11px] font-medium">
                <Images className="w-3 h-3 text-[#f59e0b]" aria-hidden="true" />
                <span>{loc.photos.length}</span>
              </span>
            </div>
          )}
        </Link>

        {/* Top-Right Floating Heart Button */}
        <button
          type="button"
          onClick={() => void handleSaveToggle(true)}
          aria-label={favourited ? `Remove ${loc.name} from favourites` : `Favourite ${loc.name}`}
          className={`absolute top-3 right-3 z-10 inline-flex items-center justify-center w-10 h-10 rounded-full border shadow-xs transition-colors ${
            favourited
              ? 'bg-[#fef2f2] border-[#fecaca] text-[#b91c1c]'
              : 'bg-white/95 border-[#e6ddd0] text-[#5c4e45] hover:text-[#b45309]'
          }`}
        >
          <Heart className={`w-4 h-4 ${favourited ? 'fill-[#b91c1c]' : ''}`} aria-hidden="true" />
        </button>
      </div>

      {/* Card Body */}
      <div className="p-4 sm:p-5 flex-1 flex flex-col">
        {/* Locality & Distance */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5c4e45] mb-1.5">
          <span className="truncate font-medium">
            {loc.area} · {loc.city}
          </span>
          {distText && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#ecfdf5] text-[#1b4d3e] font-mono-data text-[11px] font-semibold">
              <Navigation className="w-2.5 h-2.5" aria-hidden="true" />
              {distText}
            </span>
          )}
        </div>

        <h3 className="font-serif-display text-lg sm:text-xl font-bold text-[#1c1613] leading-snug mb-1">
          <Link to={detailRoute} className="hover:text-[#b45309] transition-colors">
            {loc.name}
          </Link>
        </h3>

        <p className="text-xs text-[#5c4e45] truncate mb-2.5">
          {loc.address || `${loc.area}, ${loc.city}`}
        </p>

        {/* Source, Category, Rating & Featured */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#5c4e45] mb-3">
          {loc.rating !== null ? (
            <span className="inline-flex items-center gap-1 font-semibold text-[#1c1613]">
              <Star className="w-3.5 h-3.5 text-[#d97706] fill-[#d97706]" aria-hidden="true" />
              <span className="font-mono-data">{loc.rating.toFixed(1)}</span>
              {loc.rating_count !== null && (
                <span className="text-[#5c4e45] font-normal font-mono-data">
                  ({loc.rating_count})
                </span>
              )}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Star className="w-3.5 h-3.5 opacity-40" aria-hidden="true" />
              <span>Unrated</span>
            </span>
          )}

          <span
            title={sourceMeta.description}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${sourceMeta.badgeClass}`}
          >
            {sourceMeta.type === 'cafedesk_verified' ? (
              <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Clock className="w-3 h-3" aria-hidden="true" />
            )}
            <span>{sourceMeta.label}</span>
          </span>

          {loc.category && (
            <span className="px-2 py-0.5 rounded-full bg-[#faf7f2] border border-[#e6ddd0] text-[10px] font-medium text-[#5c4e45]">
              {loc.category}
            </span>
          )}

          {loc.featured && (
            <span className="px-2 py-0.5 rounded-full bg-[#fef3c7] text-[#92400e] text-[10px] font-semibold">
              Featured
            </span>
          )}
          {familyFriendly && loc.family_friendly === 'yes' && (
            <span className="text-[11px] font-medium text-[#1b4d3e]">· Family-friendly</span>
          )}
        </div>

        {showQualityScores && confidenceResult && (
          <div className="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#5c4e45] font-mono-data tabular-nums">
            <span className="font-semibold text-[#1c1613]">
              Work-Ready:{' '}
              {workReadyResult && !workReadyResult.insufficientData && workReadyResult.score !== null ? (
                <span className="text-[#1b4d3e]">{workReadyResult.score}/100</span>
              ) : (
                <span className="text-[#5c4e45] font-normal font-sans">Not verified</span>
              )}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-[#1c1613]">
              Confidence:{' '}
              <span
                className={
                  confidenceResult.tier === 'High'
                    ? 'text-[#1b4d3e]'
                    : confidenceResult.tier === 'Moderate'
                    ? 'text-[#b45309]'
                    : 'text-[#5c4e45]'
                }
              >
                {confidenceResult.score}/100 ({confidenceResult.tier})
              </span>
            </span>
          </div>
        )}

        <p className="text-sm text-[#5c4e45] leading-relaxed line-clamp-2 mb-3">
          {loc.verdict || loc.claims[0] || loc.description}
        </p>

        {typeof matchScore === 'number' && (
          <p className="mb-2.5 text-xs text-[#1b4d3e] font-semibold">
            <span className="font-mono-data">{matchScore}% match</span>
            {matchReasons && matchReasons.length > 0 && (
              <span className="text-[#5c4e45] font-normal">
                {' · '}
                {matchReasons.slice(0, 2).join(' · ')}
              </span>
            )}
          </p>
        )}

        {matchedMenuItems && matchedMenuItems.length > 0 && (
          <div className="mb-3 px-3 py-2 rounded-xl bg-[#faf7f2] border border-[#e6ddd0] text-xs text-[#1c1613] leading-snug flex flex-wrap items-center justify-between gap-1.5">
            <div>
              <span className="font-semibold text-[#b45309]">Popular items: </span>
              {matchedMenuItems.slice(0, 3).map((item, idx) => (
                <React.Fragment key={`${item.name}-${idx}`}>
                  {idx > 0 && <span className="text-[#8c7a6b]"> · </span>}
                  <span className="font-medium">{stripInlineRupeePrice(item.name)}</span>
                  {menuPricingUnlocked && (
                    <>
                      {' '}
                      <span className="font-mono-data text-[#1b4d3e] font-semibold">
                        ({item.priceInr !== null ? `₹${item.priceInr}` : 'Price not available'})
                      </span>
                    </>
                  )}
                </React.Fragment>
              ))}
            </div>
            {!menuPricingUnlocked && (
              <button
                type="button"
                onClick={() =>
                  promptSubscription(
                    'Menu & Item Prices',
                    'Unlock verified INR prices for specific menu items like Cafe Latte, Cappuccino, Tea, and Snacks starting with Cafe Desk Plus (₹79/month).'
                  )
                }
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#b45309] hover:underline shrink-0"
              >
                <Lock className="w-3 h-3" aria-hidden="true" />
                <span>Price · Plus ₹79</span>
              </button>
            )}
          </div>
        )}

        {summaryHighlights.length > 0 && (
          <p className="text-xs text-[#5c4e45] mb-3 line-clamp-1">
            {summaryHighlights.join(' · ')}
          </p>
        )}

        {/* Work Spec Grid (Strictly Gated) */}
        <dl className="grid grid-cols-2 gap-y-2 gap-x-3 pt-3 border-t border-[#e6ddd0] text-xs mt-auto">
          <div className="flex items-center gap-1.5 min-w-0">
            <Wifi className="w-3.5 h-3.5 text-[#1b4d3e] shrink-0" aria-hidden="true" />
            {wifiUnlocked ? (
              <dd className="font-mono-data font-medium text-[#1c1613] truncate">{wifiDisplay}</dd>
            ) : (
              <button
                type="button"
                onClick={() =>
                  promptSubscription(
                    'Wi-Fi Availability & Speeds',
                    'Unlock verified Wi-Fi availability, measured Mbps speeds, and Wi-Fi credentials with a Cafe Desk subscription.'
                  )
                }
                className="inline-flex items-center gap-1 text-[#b45309] font-medium hover:underline truncate text-left"
              >
                <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{isExpired ? 'Expired' : 'Wi-Fi · Plus'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 min-w-0">
            <Plug className="w-3.5 h-3.5 text-[#1b4d3e] shrink-0" aria-hidden="true" />
            {socketsUnlocked ? (
              <dd className="font-mono-data font-medium text-[#1c1613] truncate">
                {socketsDisplay}
              </dd>
            ) : (
              <button
                type="button"
                onClick={() =>
                  promptSubscription(
                    'Power Socket Availability',
                    'Unlock charging socket counts and plug desk locations with a Cafe Desk subscription.'
                  )
                }
                className="inline-flex items-center gap-1 text-[#b45309] font-medium hover:underline truncate text-left"
              >
                <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{isExpired ? 'Expired' : 'Plugs · Plus'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 min-w-0">
            {loc.laptop_friendly ? (
              <Laptop className="w-3.5 h-3.5 text-[#5c4e45] shrink-0" aria-hidden="true" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 text-[#5c4e45] shrink-0" aria-hidden="true" />
            )}
            {workspaceUnlocked ? (
              <dd className="font-medium text-[#1c1613] truncate">
                {noiseDisplay}
                {loc.laptop_friendly ? ' · Laptop' : ''}
              </dd>
            ) : (
              <button
                type="button"
                onClick={() =>
                  promptSubscription(
                    'Workspace & Acoustic Details',
                    'Unlock noise ratings, seating details, and laptop work suitability with a Cafe Desk subscription.'
                  )
                }
                className="inline-flex items-center gap-1 text-[#b45309] font-medium hover:underline truncate text-left"
              >
                <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Noise · Plus</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 min-w-0">
            {menuPricingUnlocked ? (
              <dd className="font-mono-data font-medium text-[#1c1613] truncate">{costDisplay}</dd>
            ) : (
              <button
                type="button"
                onClick={() =>
                  promptSubscription(
                    'Menu & Item Prices',
                    'Unlock verified INR prices for coffee, tea, snacks, and menu items starting with Cafe Desk Plus (₹79/month).'
                  )
                }
                className="inline-flex items-center gap-1 text-[#b45309] font-medium hover:underline truncate text-left"
              >
                <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{isExpired ? 'Expired' : 'Prices · Plus ₹79'}</span>
              </button>
            )}
          </div>
        </dl>

        {/* Actions Row */}
        <div className="mt-3 pt-3 border-t border-[#e6ddd0] flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleSaveToggle(false)}
              className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border font-medium transition-colors ${
                saved
                  ? 'bg-[#fef3c7] border-[#f59e0b]/50 text-[#92400e]'
                  : 'bg-[#faf7f2] border-[#e6ddd0] text-[#5c4e45] hover:text-[#1c1613]'
              }`}
            >
              <Bookmark className={`w-3.5 h-3.5 ${saved ? 'fill-[#92400e]' : ''}`} aria-hidden="true" />
              <span>{saved ? 'Saved' : 'Save'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleShare()}
              aria-label={`Share ${loc.name}`}
              className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] px-2.5 rounded-xl border border-[#e6ddd0] bg-[#faf7f2] text-[#5c4e45] hover:text-[#1c1613] transition-colors"
            >
              {copiedShare ? (
                <Check className="w-3.5 h-3.5 text-[#1b4d3e]" aria-hidden="true" />
              ) : (
                <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => toggleCompareCafe(loc)}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border font-medium transition-colors ${
              inCompare
                ? 'bg-[#1b4d3e] border-[#1b4d3e] text-white'
                : 'bg-[#faf7f2] border-[#e6ddd0] text-[#5c4e45] hover:text-[#1c1613]'
            }`}
          >
            {!compareAllowed ? (
              <Lock className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
            ) : (
              <GitCompareArrows className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{inCompare ? 'Comparing' : 'Compare'}</span>
          </button>
        </div>

        {/* Footer CTA & Exact Directions */}
        <div className="mt-3 pt-3 border-t border-[#e6ddd0] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-[#5c4e45]">
            {openStatus !== 'unknown' && (
              <span
                className={`font-semibold ${
                  openStatus === 'open' ? 'text-[#1b4d3e]' : 'text-[#b91c1c]'
                }`}
              >
                {openStatus === 'open' ? 'Open now' : 'Closed'}
              </span>
            )}
            {amenitiesUnlocked && loc.website_url && (
              <a
                href={loc.website_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#1c1613]"
              >
                <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Web</span>
              </a>
            )}
            {amenitiesUnlocked && loc.menu_url && loc.menu_url !== loc.website_url && (
              <a
                href={loc.menu_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#1c1613]"
              >
                <Utensils className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Menu</span>
              </a>
            )}
            {amenitiesUnlocked && loc.instagram_url && (
              <a
                href={loc.instagram_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#1c1613]"
                aria-label={`${loc.name} Instagram`}
              >
                <Instagram className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )}
            {!amenitiesUnlocked && (
              <span className="text-[#5c4e45] inline-flex items-center gap-1">
                <Lock className="w-3 h-3 text-[#b45309]" aria-hidden="true" />
                <span>Specs locked</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {directionsUrl ? (
              <a
                href={directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1 min-h-[42px] px-3 rounded-xl border border-[#e6ddd0] bg-[#faf7f2] hover:border-[#b45309] text-[#1c1613] text-xs font-semibold transition-colors"
              >
                <MapPin className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                <span>Directions</span>
              </a>
            ) : (
              <span
                title="Directions unavailable for this listing"
                className="inline-flex items-center justify-center min-h-[42px] px-3 rounded-xl border border-[#e6ddd0] bg-[#faf7f2] text-[#8c7a6b] text-xs font-medium cursor-not-allowed"
              >
                No Directions
              </span>
            )}

            <Link
              to={detailRoute}
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-[#1c1613] hover:bg-[#b45309] text-white text-xs font-semibold transition-colors"
            >
              <span>Explore</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}
