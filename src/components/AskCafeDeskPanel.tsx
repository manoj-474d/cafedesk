import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
} from 'lucide-react';
import { getUserAuthHeaders, resolveApiUrl } from '../context/AuthContext';
import type { AskCafeDeskResponse, LocationItem } from '../types/cms';
import { LocationCard } from './LocationCard';

const STARTER_PROMPTS = [
  'Find a quiet cafe near Jalahalli',
  'Suggest affordable cafes under ₹200',
  'Find cafes with Wi-Fi and charging sockets',
  'Where can I study with my laptop?',
  'Find cafes serving sandwiches and coffee',
  'Suggest cafes for a small team meeting',
];

interface AskCafeDeskPanelProps {
  initialQuestion?: string;
  compact?: boolean;
}

export function AskCafeDeskPanel({
  initialQuestion = '',
  compact = false,
}: AskCafeDeskPanelProps) {
  const [question, setQuestion] = useState(initialQuestion);
  const [activeQuery, setActiveQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState<AskCafeDeskResponse | null>(null);
  const autoRanRef = useRef(false);

  const runAsk = useCallback(async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (trimmed.length < 3) {
      setErrorMsg('Please enter at least 3 characters about the cafe you are looking for.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    setActiveQuery(trimmed);

    try {
      const headers = await getUserAuthHeaders();
      const res = await fetch(resolveApiUrl('/api/ask-cafedesk'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        credentials: 'include',
        body: JSON.stringify({ question: trimmed }),
      });

      const ct = res.headers.get('content-type') || '';
      const payload = ct.includes('application/json')
        ? ((await res.json()) as Partial<AskCafeDeskResponse> & { error?: string })
        : {};

      if (!res.ok) {
        setResult(null);
        setErrorMsg(
          payload.error ||
            'Ask CafeDesk is temporarily unavailable. You can still filter real Bengaluru cafes in Explore.'
        );
        return;
      }

      setResult({
        answer: typeof payload.answer === 'string' ? payload.answer : '',
        followUpTips: Array.isArray(payload.followUpTips) ? payload.followUpTips : [],
        cafes: Array.isArray(payload.cafes) ? (payload.cafes as LocationItem[]) : [],
        groundedCount: Number(payload.groundedCount || 0),
      });
    } catch {
      setResult(null);
      setErrorMsg('Network error while contacting Ask CafeDesk. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!autoRanRef.current && initialQuestion.trim().length >= 3) {
      autoRanRef.current = true;
      setQuestion(initialQuestion.trim());
      void runAsk(initialQuestion.trim());
    }
  }, [initialQuestion, runAsk]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runAsk(question);
  };

  const handlePromptClick = (promptText: string) => {
    setQuestion(promptText);
    void runAsk(promptText);
  };

  const exploreLink = activeQuery
    ? `/discover?q=${encodeURIComponent(activeQuery)}`
    : '/discover';

  return (
    <div className="space-y-6">
      {/* Search / Prompt Composer */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl bg-white border border-[#e6ddd0] p-4 sm:p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#b45309]">Ask CafeDesk</p>
            <h2 className="font-serif-display text-xl sm:text-2xl font-bold text-[#1c1613]">
              {compact
                ? 'Tell us what kind of Bengaluru cafe you need'
                : 'Describe your ideal coffee, study, or work spot'}
            </h2>
          </div>
          <MessageSquare className="w-5 h-5 text-[#1b4d3e] shrink-0 mt-1" aria-hidden="true" />
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <label htmlFor="ask-cafedesk-input" className="sr-only">
            Ask CafeDesk about Bengaluru cafes
          </label>
          <input
            id="ask-cafedesk-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={320}
            placeholder="e.g., Quiet cafe near Jalahalli under ₹200 with Wi-Fi"
            className="flex-1 min-w-0 h-12 px-4 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613] placeholder:text-[#8c7a6b] focus:border-[#b45309] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b45309]/30"
          />
          <button
            type="submit"
            disabled={loading}
            className="min-h-[48px] px-5 rounded-xl bg-[#b45309] hover:bg-[#92400e] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Searching</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>Ask CafeDesk</span>
              </>
            )}
          </button>
        </div>

        {/* Starter Prompt Buttons */}
        <div className="pt-3 border-t border-[#e6ddd0] space-y-2">
          <p className="text-xs font-medium text-[#5c4e45]">Try asking:</p>
          <div className="flex flex-wrap gap-2">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={loading}
                onClick={() => handlePromptClick(prompt)}
                className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-xl bg-[#faf7f2] hover:bg-[#fef3c7] border border-[#e6ddd0] hover:border-[#b45309]/40 text-left text-xs font-medium text-[#1c1613] transition-colors disabled:opacity-60"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        <p className="text-xs text-[#5c4e45]">
          Answers use only real Bengaluru cafes stored in CafeDesk. Protected speeds, socket counts,
          and menu prices follow your membership access.
        </p>
      </form>

      {/* Honest Error State */}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl bg-[#fef2f2] border border-[#fecaca] p-4 sm:p-5 flex items-start gap-3 text-sm text-[#991b1b]"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-2 min-w-0">
            <p className="font-medium leading-relaxed">{errorMsg}</p>
            <Link
              to={exploreLink}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-white border border-[#fecaca] text-xs font-semibold text-[#1c1613] hover:border-[#b45309]"
            >
              <span>Browse Explore Cafes</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl bg-white border border-[#e6ddd0] p-6 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-medium text-[#1b4d3e]">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>Matching verified Bengaluru cafes for &ldquo;{activeQuery}&rdquo;…</span>
          </div>
          <div className="h-3.5 w-3/4 rounded bg-[#f3ede3]" />
          <div className="h-3.5 w-1/2 rounded bg-[#f3ede3]" />
        </div>
      )}

      {/* Grounded Response & Real Cafe Cards */}
      {!loading && result && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-[#f3ede3] border border-[#e6ddd0] p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5c4e45]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#1b4d3e]">
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                <span>Grounded recommendation</span>
              </span>
              <span className="font-mono-data tabular-nums">
                {result.groundedCount} matching {result.groundedCount === 1 ? 'cafe' : 'cafes'} checked
              </span>
            </div>

            <p className="text-sm sm:text-base text-[#1c1613] leading-relaxed whitespace-pre-line">
              {result.answer}
            </p>

            {result.followUpTips.length > 0 && (
              <div className="pt-3 border-t border-[#e6ddd0] flex flex-wrap gap-2">
                {result.followUpTips.map((tip) => (
                  <button
                    key={tip}
                    type="button"
                    onClick={() => handlePromptClick(tip)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-[#d6cbba] hover:border-[#b45309] text-xs font-medium text-[#1c1613] transition-colors text-left"
                  >
                    {tip}
                  </button>
                ))}
              </div>
            )}

            <div className="pt-1 flex flex-wrap items-center gap-3">
              <Link
                to={exploreLink}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#1c1613] hover:bg-[#b45309] text-white text-sm font-semibold transition-colors"
              >
                <span>Explore Recommended Cafes</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/finder"
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-xl bg-white border border-[#d6cbba] hover:border-[#b45309] text-sm font-medium text-[#1c1613] transition-colors"
              >
                <span>Try Smart Match Quiz</span>
              </Link>
            </div>
          </div>

          {result.cafes.length > 0 && (
            <div className="space-y-4">
              <h3 className="font-serif-display text-xl sm:text-2xl font-bold text-[#1c1613]">
                Recommended Bengaluru Cafes
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {result.cafes.map((cafe) => (
                  <LocationCard key={cafe.id} location={cafe} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
