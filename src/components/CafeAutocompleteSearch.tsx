/// <reference types="google.maps" />
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  Search,
  Sparkles,
  Star,
  TrendingUp,
  X,
} from 'lucide-react';
import { BENGALURU_CENTER } from '../config/constants';
import { resolveApiUrl, useAuth } from '../context/AuthContext';
import { useCms } from '../context/CmsContext';
import {
  checkGmpQuotaError,
  GMP_ATTRIBUTION_ID,
  useDiscovery,
} from '../context/DiscoveryContext';
import type { LocationItem } from '../types/cms';
import {
  clearRecentSearches,
  formatDistanceKm,
  getCafeDetailRoute,
  getStartingPriceLabel,
  readRecentSearches,
  stripInlineRupeePrice,
  writeRecentSearch,
} from '../utils/cafeHelpers';
import { trackPlatformEvent } from '../utils/analytics';
import {
  compareCafesBudgetFirst,
  matchCafeToFoodSearch,
  parseSmartFoodQuery,
  type ParsedMenuEntry,
  type SmartSearchMatchResult,
} from '../utils/smartFoodSearch';

const POPULAR_SEARCHES = [
  'Wi-Fi cafes in Indiranagar',
  'Laptop-friendly cafes in Koramangala',
  'Tea under ₹30 near me',
  'Charging sockets in HSR Layout',
  'Study cafes in Jayanagar',
  'Coffee in Jalahalli',
];

interface UnifiedSuggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
  distanceMeters?: number | null;
  sdkSuggestion?: google.maps.places.AutocompleteSuggestion;
}

const FACILITY_SHORTCUTS = [
  { label: 'Cafes with Wi-Fi', desc: 'Filter cafes offering customer Wi-Fi', to: '/discover?wifi=1', match: /wi-?fi|internet|speed|mbps/i },
  { label: 'Cafes with Charging Sockets', desc: 'Filter spots with power plugs at desks', to: '/discover?sockets=1', match: /socket|plug|power|charging|outlet/i },
  { label: 'Laptop-Friendly Work Cafes', desc: 'Comfortable laptop desks for remote work', to: '/discover?workFriendly=1', match: /laptop|work|remote|cowork|desk/i },
  { label: 'Quiet Study Cafes', desc: 'Calm corners for students and exam prep', to: '/discover?quiet=1', match: /study|quiet|student|exam|read|calm/i },
];

interface CafeAutocompleteSearchProps {
  id?: string;
  value: string;
  onChange: (nextVal: string) => void;
  onSubmitQuery?: (queryText: string) => void;
  placeholder?: string;
  inputClassName?: string;
}

export function CafeAutocompleteSearch({
  id = 'cafe-autocomplete-input',
  value,
  onChange,
  onSubmitQuery,
  placeholder = 'Search cafes, locations, coffee, food or facilities...',
  inputClassName = 'w-full h-12 pl-10 pr-10 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613] placeholder:text-[#8c7a6b] focus:border-[#b45309]',
}: CafeAutocompleteSearchProps) {
  const navigate = useNavigate();
  const placesLib = useMapsLibrary('places');
  const { authenticated, hasPermission } = useAuth();
  const menuPricingUnlocked = hasPermission('menu_pricing');
  const { locations } = useCms();
  const { userLocation, getEffectiveLocation, resolvePredictionToPlace, localities } = useDiscovery();

  const [open, setOpen] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readRecentSearches());
  const [liveSuggestions, setLiveSuggestions] = useState<UnifiedSuggestion[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);

  useEffect(() => {
    const handleDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleDocClick);
    return () => document.removeEventListener('mousedown', handleDocClick);
  }, []);

  const saveTerm = (term: string) => {
    setRecentSearches(writeRecentSearch(term));
    trackPlatformEvent('search_performed', term, '/discover');
  };

  const effectiveLocations = useMemo(
    () => locations.map((l) => getEffectiveLocation(l)),
    [locations, getEffectiveLocation]
  );

  const parsedQuery = useMemo(() => parseSmartFoodQuery(value), [value]);

  const matchingFacilities = useMemo(() => {
    const q = value.trim();
    if (q.length < 2) return [];
    return FACILITY_SHORTCUTS.filter((f) => f.match.test(q));
  }, [value]);

  const matchingLocalities = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (q.length < 2) return [];
    const tokens = q.split(/\s+/).filter((t) => t.length >= 2 && !['in', 'at', 'near', 'cafes', 'cafe', 'tea', 'coffee', 'bakery', 'shops'].includes(t));
    return localities
      .filter((loc) => {
        const hay = [loc.name, ...loc.alt_spellings, ...loc.local_names, loc.region].join(' ').toLowerCase();
        if (hay.includes(q)) return true;
        if (parsedQuery.detectedLocality && loc.name.toLowerCase() === parsedQuery.detectedLocality.toLowerCase()) return true;
        return tokens.some((tok) => tok.length >= 3 && hay.includes(tok));
      })
      .slice(0, 4);
  }, [value, localities, parsedQuery.detectedLocality]);

  const { menuItemMatches, curatedMatches, hasSmartIntent } = useMemo(() => {
    const q = value.trim();
    if (q.length < 2) {
      return {
        menuItemMatches: [] as Array<{ loc: LocationItem & { distanceKm?: number | null }; item: ParsedMenuEntry }>,
        curatedMatches: [] as Array<{ loc: LocationItem & { distanceKm?: number | null }; match: SmartSearchMatchResult }>,
        hasSmartIntent: false,
      };
    }

    const matchMap = new Map<string, SmartSearchMatchResult>();
    const pool = effectiveLocations.filter((loc) => {
      if (parsedQuery.detectedLocality) {
        const hayArea = `${loc.area} ${loc.address}`.toLowerCase();
        if (!hayArea.includes(parsedQuery.detectedLocality.toLowerCase())) return false;
      }
      const res = matchCafeToFoodSearch(loc, parsedQuery);
      matchMap.set(loc.id, res);
      if (!res.matched) return false;
      if (menuPricingUnlocked && parsedQuery.maxBudgetInr !== null) {
        if (parsedQuery.isFoodQuery && res.matchedItems.length > 0) {
          return res.matchedItems.some(
            (m) => m.priceInr !== null && m.priceInr <= parsedQuery.maxBudgetInr!
          );
        }
        const low = res.lowestMatchedPriceInr ?? loc.avg_cost_per_person;
        return low !== null && low <= parsedQuery.maxBudgetInr;
      }
      return true;
    });

    const sorted = [...pool].sort((a, b) => compareCafesBudgetFirst(a, b, matchMap));

    const itemRows: Array<{ loc: LocationItem & { distanceKm?: number | null }; item: ParsedMenuEntry }> = [];
    for (const loc of sorted) {
      const res = matchMap.get(loc.id);
      if (!res) continue;
      const items =
        menuPricingUnlocked && parsedQuery.maxBudgetInr !== null
          ? res.matchedItems.filter(
              (m) => m.priceInr !== null && m.priceInr <= parsedQuery.maxBudgetInr!
            )
          : res.matchedItems;
      for (const item of items.slice(0, 2)) {
        itemRows.push({ loc, item });
        if (itemRows.length >= 6) break;
      }
      if (itemRows.length >= 6) break;
    }

    const intentActive = Boolean(
      (menuPricingUnlocked && parsedQuery.maxBudgetInr !== null) ||
        parsedQuery.detectedLocality ||
        parsedQuery.nearMe ||
        parsedQuery.openNow ||
        parsedQuery.intentTags.length > 0
    );

    return {
      menuItemMatches: itemRows,
      curatedMatches: sorted.slice(0, 4).map((loc) => ({ loc, match: matchMap.get(loc.id)! })),
      hasSmartIntent: intentActive,
    };
  }, [value, effectiveLocations, parsedQuery, menuPricingUnlocked]);

  useEffect(() => {
    const trimmed = value.trim();
    if (trimmed.length < 2) {
      setLiveSuggestions([]);
      setLoadingSuggestions(false);
      return;
    }

    let cancelled = false;
    setLoadingSuggestions(true);

    const timer = window.setTimeout(async () => {
      try {
        // Primary path: Backend Google Places Autocomplete proxy
        const res = await fetch(resolveApiUrl('/api/places/autocomplete'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: trimmed,
            lat: userLocation?.lat ?? null,
            lng: userLocation?.lng ?? null,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            suggestions?: Array<{
              placeId: string;
              mainText: string;
              secondaryText: string;
              distanceMeters?: number | null;
            }>;
          };
          if (!cancelled && Array.isArray(data.suggestions) && data.suggestions.length > 0) {
            setLiveSuggestions(data.suggestions.slice(0, 6));
            setLoadingSuggestions(false);
            return;
          }
        }
      } catch {
        // Fallback to JS SDK below
      }

      if (!placesLib) {
        if (!cancelled) {
          setLiveSuggestions([]);
          setLoadingSuggestions(false);
        }
        return;
      }

      try {
        const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new AutocompleteSessionToken();
        }

        const request: google.maps.places.AutocompleteRequest = {
          input: trimmed,
          sessionToken: sessionTokenRef.current,
          includedRegionCodes: ['in'],
          locationBias: {
            center: userLocation ?? BENGALURU_CENTER,
            radius: 35000,
          },
          origin: userLocation ?? BENGALURU_CENTER,
          internalUsageAttributionIds: [GMP_ATTRIBUTION_ID],
        };

        const res = await AutocompleteSuggestion.fetchAutocompleteSuggestions(request);
        if (!cancelled) {
          const mapped: UnifiedSuggestion[] = (res.suggestions ?? [])
            .map((s) => ({
              placeId: s.placePrediction?.placeId || '',
              mainText: s.placePrediction?.mainText?.text || s.placePrediction?.text?.text || '',
              secondaryText: s.placePrediction?.secondaryText?.text || '',
              distanceMeters: s.placePrediction?.distanceMeters ?? null,
              sdkSuggestion: s,
            }))
            .filter((s) => Boolean(s.placeId && s.mainText));
          setLiveSuggestions(mapped.slice(0, 6));
        }
      } catch (err) {
        checkGmpQuotaError(err);
        if (!cancelled) setLiveSuggestions([]);
      } finally {
        if (!cancelled) setLoadingSuggestions(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placesLib, value, userLocation]);

  const handleSelectCurated = (loc: LocationItem) => {
    saveTerm(loc.name);
    setOpen(false);
    sessionTokenRef.current = null;
    navigate(getCafeDetailRoute(loc.slug, authenticated));
  };

  const handleSelectPrediction = async (suggestion: UnifiedSuggestion) => {
    const predId = suggestion.placeId;
    const label = suggestion.mainText || value;
    saveTerm(label);
    setResolvingId(predId);

    if (suggestion.sdkSuggestion) {
      const resolved = await resolvePredictionToPlace(suggestion.sdkSuggestion);
      sessionTokenRef.current = null;
      setResolvingId(null);
      setOpen(false);
      if (resolved) {
        navigate(getCafeDetailRoute(`google:${encodeURIComponent(resolved.placeId)}`, authenticated));
        return;
      }
    }

    sessionTokenRef.current = null;
    setResolvingId(null);
    setOpen(false);
    if (predId) {
      navigate(getCafeDetailRoute(`google:${encodeURIComponent(predId)}`, authenticated));
    } else if (onSubmitQuery) {
      onSubmitQuery(label);
    }
  };

  const handleSelectQuickTerm = (term: string) => {
    saveTerm(term);
    onChange(term);
    setOpen(false);
    if (onSubmitQuery) {
      onSubmitQuery(term);
    } else {
      navigate(`/discover?q=${encodeURIComponent(term)}&live=1`);
    }
  };

  const trimmedLen = value.trim().length;
  const showQuickHistory = open && trimmedLen < 2;
  const showLiveResults =
    open &&
    trimmedLen >= 2 &&
    (matchingFacilities.length > 0 ||
      matchingLocalities.length > 0 ||
      menuItemMatches.length > 0 ||
      curatedMatches.length > 0 ||
      liveSuggestions.length > 0 ||
      loadingSuggestions ||
      hasSmartIntent);
  const showDropdown = showQuickHistory || showLiveResults;

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative">
        <Search
          className="w-4 h-4 text-[#8c7a6b] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-autocomplete="list"
          autoComplete="off"
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className={inputClassName}
        />
        {value && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setLiveSuggestions([]);
              sessionTokenRef.current = null;
            }}
            aria-label="Clear search"
            className="absolute right-0 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-xl text-[#8c7a6b] hover:text-[#1c1613]"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {showQuickHistory && (
        <div
          role="listbox"
          className="absolute left-0 right-0 mt-2 z-50 rounded-2xl bg-white border border-[#e6ddd0] shadow-xl overflow-hidden max-h-[60vh] sm:max-h-[420px] overflow-y-auto"
        >
          {recentSearches.length > 0 && (
            <div className="border-b border-[#e6ddd0]">
              <div className="px-3.5 py-2 bg-[#faf7f2] flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#5c4e45]">
                  Recent Searches
                </span>
                <button
                  type="button"
                  onClick={() => {
                    clearRecentSearches();
                    setRecentSearches([]);
                  }}
                  className="text-[11px] font-medium text-[#b45309] hover:underline py-1"
                >
                  Clear
                </button>
              </div>
              {recentSearches.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => handleSelectQuickTerm(term)}
                  className="w-full text-left px-3.5 min-h-[44px] py-2 hover:bg-[#faf7f2] flex items-center gap-2.5 text-xs sm:text-sm font-medium text-[#1c1613] border-t border-[#f3ede3] first:border-t-0"
                >
                  <Clock className="w-3.5 h-3.5 text-[#8c7a6b] shrink-0" aria-hidden="true" />
                  <span className="truncate">{term}</span>
                </button>
              ))}
            </div>
          )}

          <div>
            <p className="px-3.5 py-2 bg-[#faf7f2] text-[11px] font-semibold text-[#b45309]">
              Popular Searches in Bengaluru
            </p>
            <div className="p-2.5 flex flex-wrap gap-1.5">
              {POPULAR_SEARCHES.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => handleSelectQuickTerm(term)}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#faf7f2] hover:bg-[#fef3c7] border border-[#e6ddd0] text-xs font-medium text-[#1c1613] transition-colors"
                >
                  <TrendingUp className="w-3 h-3 text-[#b45309]" aria-hidden="true" />
                  <span>{term}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {showLiveResults && (
        <div
          role="listbox"
          className="absolute left-0 right-0 mt-2 z-50 rounded-2xl bg-white border border-[#e6ddd0] shadow-xl overflow-hidden max-h-[60vh] sm:max-h-[420px] overflow-y-auto"
        >
          {/* Smart NL Query Intent Banner */}
          {hasSmartIntent && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                saveTerm(value.trim());
                if (onSubmitQuery) {
                  onSubmitQuery(value.trim());
                } else {
                  navigate(`/discover?q=${encodeURIComponent(value.trim())}&live=1`);
                }
              }}
              className="w-full text-left px-3.5 py-2.5 bg-[#fef3c7]/70 hover:bg-[#fef3c7] border-b border-[#e6ddd0] flex items-center justify-between gap-2 text-xs text-[#1c1613]"
            >
              <span className="flex flex-wrap items-center gap-1.5 font-medium">
                <Sparkles className="w-3.5 h-3.5 text-[#b45309] shrink-0" aria-hidden="true" />
                <span>
                  Smart search:{' '}
                  {[
                    parsedQuery.cleanFoodQuery ? `"${parsedQuery.cleanFoodQuery}"` : '',
                    menuPricingUnlocked && parsedQuery.maxBudgetInr !== null
                      ? `Under ₹${parsedQuery.maxBudgetInr}`
                      : '',
                    parsedQuery.detectedLocality ? parsedQuery.detectedLocality : '',
                    parsedQuery.nearMe ? 'Near me' : '',
                    parsedQuery.openNow ? 'Open now' : '',
                    parsedQuery.intentTags.includes('student') ? 'Student-friendly' : '',
                    parsedQuery.intentTags.includes('budget') ? 'Budget' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <span className="font-semibold text-[#b45309] shrink-0">Apply &rarr;</span>
            </button>
          )}

          {/* Matching Facilities */}
          {matchingFacilities.length > 0 && (
            <div className="border-b border-[#e6ddd0]">
              <p className="px-3.5 py-2 bg-[#faf7f2] text-[11px] font-semibold text-[#1b4d3e]">
                Facility Filters
              </p>
              {matchingFacilities.map((fac) => (
                <button
                  key={fac.label}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    saveTerm(fac.label);
                    navigate(fac.to);
                  }}
                  className="w-full text-left px-3.5 py-2.5 min-h-[46px] hover:bg-[#faf7f2] flex items-center justify-between gap-3 transition-colors border-t border-[#f3ede3] first:border-t-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#1c1613] truncate">{fac.label}</p>
                    <p className="text-[11px] text-[#5c4e45] truncate">{fac.desc}</p>
                  </div>
                  <span className="text-xs font-semibold text-[#1b4d3e] shrink-0">Filter &rarr;</span>
                </button>
              ))}
            </div>
          )}

          {/* Matching Bengaluru Neighbourhoods */}
          {matchingLocalities.length > 0 && (
            <div className="border-b border-[#e6ddd0]">
              <p className="px-3.5 py-2 bg-[#faf7f2] text-[11px] font-semibold text-[#b45309]">
                Bengaluru Neighbourhoods
              </p>
              {matchingLocalities.map((loc) => (
                <button
                  key={loc.slug}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    saveTerm(loc.name);
                    navigate(`/discover?area=${encodeURIComponent(loc.name)}&live=1`);
                  }}
                  className="w-full text-left px-3.5 py-2.5 min-h-[46px] hover:bg-[#faf7f2] flex items-center justify-between gap-3 transition-colors border-t border-[#f3ede3] first:border-t-0"
                >
                  <div className="min-w-0 flex-1 flex items-center gap-2.5">
                    <MapPin className="w-4 h-4 text-[#b45309] shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#1c1613] truncate">{loc.name}</p>
                      <p className="text-[11px] text-[#5c4e45] truncate">
                        {loc.region}
                        {loc.unique_place_count > 0 ? ` · ${loc.unique_place_count} places indexed` : ''}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-[#b45309] shrink-0">Explore &rarr;</span>
                </button>
              ))}
            </div>
          )}

          {/* Menu & Food Item Matches (Prioritized) */}
          {menuItemMatches.length > 0 && (
            <div className="border-b border-[#e6ddd0]">
              <p className="px-3.5 py-2 bg-[#faf7f2] text-[10px] font-semibold uppercase tracking-wider text-[#b45309]">
                Menu &amp; Food Matches
              </p>
              {menuItemMatches.map(({ loc, item }, idx) => (
                <button
                  key={`${loc.id}-${item.name}-${idx}`}
                  type="button"
                  onClick={() => handleSelectCurated(loc)}
                  className="w-full text-left px-3.5 py-2.5 min-h-[48px] hover:bg-[#faf7f2] flex items-center justify-between gap-3 transition-colors border-t border-[#f3ede3] first:border-t-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#1c1613] truncate">
                      {stripInlineRupeePrice(item.name)}
                    </p>
                    <p className="text-xs text-[#5c4e45] truncate">
                      {loc.name} · {loc.area}
                    </p>
                  </div>
                  {menuPricingUnlocked ? (
                    <span className="font-mono-data text-xs font-semibold text-[#1b4d3e] shrink-0">
                      {item.priceInr !== null ? `₹${item.priceInr}` : 'Price not available'}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#b45309] shrink-0">
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      <span>Plus ₹79</span>
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Curated Matches */}
          {curatedMatches.length > 0 && (
            <div className="border-b border-[#e6ddd0]">
              <p className="px-3.5 py-2 bg-[#faf7f2] text-[10px] font-semibold uppercase tracking-wider text-[#b45309]">
                {menuPricingUnlocked ? 'Budget-First Cafe Matches' : 'Cafe Matches'}
              </p>
              {curatedMatches.map(({ loc, match }) => {
                const thumb = loc.photos_approved && loc.photos.length > 0 ? loc.photos[0] : '';
                const dist = formatDistanceKm(loc.distanceKm);
                const priceBadge = menuPricingUnlocked
                  ? match.lowestMatchedPriceInr !== null
                    ? `₹${match.lowestMatchedPriceInr}`
                    : getStartingPriceLabel(loc)
                  : 'Menu items · Price Plus ₹79';
                return (
                  <button
                    key={loc.id}
                    type="button"
                    onClick={() => handleSelectCurated(loc)}
                    className="w-full text-left px-3.5 py-2.5 min-h-[52px] hover:bg-[#faf7f2] flex items-center gap-3 transition-colors border-t border-[#f3ede3] first:border-t-0"
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt=""
                        width={40}
                        height={40}
                        loading="lazy"
                        decoding="async"
                        className="w-10 h-10 rounded-lg object-cover border border-[#e6ddd0] shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-[#fef3c7] border border-[#e6ddd0] flex items-center justify-center shrink-0">
                        <MapPin className="w-4 h-4 text-[#b45309]" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-semibold text-[#1c1613] truncate">
                          {loc.name}
                        </span>
                        {loc.verified && (
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-[#1b4d3e] shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <p className="text-xs text-[#5c4e45] truncate">
                        {loc.area} · {priceBadge}
                      </p>
                    </div>
                    <div className="text-right shrink-0 space-y-0.5">
                      {loc.rating !== null && (
                        <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#1c1613]">
                          <Star className="w-3 h-3 text-[#d97706] fill-[#d97706]" />
                          {loc.rating.toFixed(1)}
                        </span>
                      )}
                      {dist && (
                        <p className="text-[11px] font-mono-data text-[#1b4d3e] font-semibold">
                          {dist}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Live Google Places Suggestions */}
          <div>
            <div className="px-3.5 py-2 bg-[#faf7f2] flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#1b4d3e]">
                Live Places (Google Maps)
              </span>
              {loadingSuggestions && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1b4d3e]" />
              )}
            </div>

            {liveSuggestions.map((suggestion, idx) => {
              const distKm =
                typeof suggestion.distanceMeters === 'number'
                  ? formatDistanceKm(suggestion.distanceMeters / 1000)
                  : '';
              const isResolving = resolvingId === suggestion.placeId;

              return (
                <button
                  key={`${suggestion.placeId}-${idx}`}
                  type="button"
                  disabled={Boolean(resolvingId)}
                  onClick={() => void handleSelectPrediction(suggestion)}
                  className="w-full text-left px-3.5 py-2.5 min-h-[52px] hover:bg-[#faf7f2] flex items-center gap-3 transition-colors border-t border-[#f3ede3]"
                >
                  <div className="w-9 h-9 rounded-lg bg-[#ecfdf5] border border-[#a7f3d0] flex items-center justify-center shrink-0">
                    {isResolving ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#1b4d3e]" />
                    ) : (
                      <MapPin className="w-4 h-4 text-[#1b4d3e]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#1c1613] truncate">
                      {suggestion.mainText}
                    </p>
                    <p className="text-xs text-[#5c4e45] truncate">
                      {suggestion.secondaryText || 'India'}
                    </p>
                  </div>
                  {distKm && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono-data font-semibold text-[#1b4d3e] shrink-0">
                      <Navigation className="w-3 h-3" aria-hidden="true" />
                      {distKm}
                    </span>
                  )}
                </button>
              );
            })}

            {!loadingSuggestions && liveSuggestions.length === 0 && (
              <p className="px-3.5 py-2.5 text-xs text-[#5c4e45]">
                No instant suggestions — press Search to discover local places.
              </p>
            )}
          </div>

          {onSubmitQuery && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                saveTerm(value.trim());
                onSubmitQuery(value.trim());
              }}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#faf7f2] hover:bg-[#fef3c7] text-[#b45309] border-t border-[#e6ddd0] text-xs font-semibold flex items-center justify-between transition-colors"
            >
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Search local places for &ldquo;{value.trim()}&rdquo;</span>
              </span>
              <span>&rarr;</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
