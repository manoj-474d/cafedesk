import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Compass, SlidersHorizontal, Users } from 'lucide-react';
import { useDocumentMeta } from '../utils/cafeHelpers';
import { AskCafeDeskPanel } from '../components/AskCafeDeskPanel';

export function AskCafeDeskPage() {
  const [searchParams] = useSearchParams();
  const initialQuestion = searchParams.get('q') || '';

  useDocumentMeta(
    'Ask CafeDesk – Smart Bengaluru Cafe Assistant',
    'Ask conversational questions about quiet study cafes, affordable coffee under ₹200, Wi-Fi speeds, and charging sockets around Bengaluru.',
    { canonicalPath: '/ask' }
  );

  return (
    <div className="bg-[#faf7f2] min-h-screen">
      <section className="bg-[#1c1613] text-[#faf7f2] border-b border-[#312722]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-3">
          <p className="text-xs font-semibold text-[#f59e0b]">
            Bengaluru Cafe Assistant
          </p>
          <h1 className="font-serif-display text-3xl sm:text-5xl font-bold text-white leading-tight text-balance">
            Ask CafeDesk
          </h1>
          <p className="text-sm sm:text-base text-[#d6cbba] max-w-2xl leading-relaxed">
            Ask naturally for study corners, work-friendly tables, food pairings, or budget spots
            across Bengaluru. Every recommendation is pulled from real CafeDesk listings.
          </p>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-8">
        <AskCafeDeskPanel initialQuestion={initialQuestion} />

        {/* Helpful Next Ways to Discover */}
        <section
          aria-labelledby="ask-next-ways"
          className="pt-6 border-t border-[#e6ddd0] space-y-4"
        >
          <h2
            id="ask-next-ways"
            className="font-serif-display text-xl sm:text-2xl font-bold text-[#1c1613]"
          >
            Other ways to find your cafe
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Link
              to="/finder"
              className="p-5 rounded-2xl bg-white border border-[#e6ddd0] hover:border-[#b45309] flex flex-col justify-between gap-3 transition-colors"
            >
              <div className="space-y-1.5">
                <SlidersHorizontal className="w-5 h-5 text-[#b45309]" aria-hidden="true" />
                <h3 className="font-serif-display text-lg font-bold text-[#1c1613]">
                  Find My Perfect Cafe
                </h3>
                <p className="text-xs sm:text-sm text-[#5c4e45] leading-relaxed">
                  Answer five quick questions on purpose, budget, area, Wi-Fi, and power sockets.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#b45309]">
                <span>Open Smart Match</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </Link>

            <Link
              to="/discover?view=map"
              className="p-5 rounded-2xl bg-white border border-[#e6ddd0] hover:border-[#1b4d3e] flex flex-col justify-between gap-3 transition-colors"
            >
              <div className="space-y-1.5">
                <Compass className="w-5 h-5 text-[#1b4d3e]" aria-hidden="true" />
                <h3 className="font-serif-display text-lg font-bold text-[#1c1613]">
                  Explore Interactive Map
                </h3>
                <p className="text-xs sm:text-sm text-[#5c4e45] leading-relaxed">
                  Filter Bengaluru neighbourhoods visually and sort by distance from your location.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1b4d3e]">
                <span>Open Cafe Map</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </Link>

            <Link
              to="/community"
              className="p-5 rounded-2xl bg-white border border-[#e6ddd0] hover:border-[#b45309] flex flex-col justify-between gap-3 transition-colors"
            >
              <div className="space-y-1.5">
                <Users className="w-5 h-5 text-[#b45309]" aria-hidden="true" />
                <h3 className="font-serif-display text-lg font-bold text-[#1c1613]">
                  Study Community
                </h3>
                <p className="text-xs sm:text-sm text-[#5c4e45] leading-relaxed">
                  Read peer tips on quiet tables, socket seating, and budget bites from locals.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#b45309]">
                <span>Visit Community</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
