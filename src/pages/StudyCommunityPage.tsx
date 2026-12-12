import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Flag,
  Loader2,
  MapPin,
  Plus,
  Search,
  Send,
  X,
} from 'lucide-react';
import { BENGALURU_AREAS } from '../config/constants';
import { getUserAuthHeaders, resolveApiUrl, useAuth } from '../context/AuthContext';
import { useCms } from '../context/CmsContext';
import type { StudyCommunityPost } from '../types/cms';
import { useDocumentMeta } from '../utils/cafeHelpers';

const COMMUNITY_TAGS = [
  'All',
  'Study Spot',
  'Remote Work',
  'Budget Find',
  'Wi-Fi Check',
  'Group Meetup',
];

function formatRelativeTime(ts: number): string {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function StudyCommunityPage() {
  const { authenticated } = useAuth();
  const { locations } = useCms();

  useDocumentMeta(
    'Study Community – Cafe Tips & Peer Notes | CafeDesk Bengaluru',
    'Share and browse practical study spots, Wi-Fi checks, socket updates, and budget cafe tips from students and remote workers in Bengaluru.',
    { canonicalPath: '/community' }
  );

  const [posts, setPosts] = useState<StudyCommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedArea, setSelectedArea] = useState('All');
  const [selectedTag, setSelectedTag] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');

  const [composerOpen, setComposerOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [area, setArea] = useState('Indiranagar');
  const [tag, setTag] = useState('Study Spot');
  const [cafeKey, setCafeKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState('');
  const [formError, setFormError] = useState('');

  const [reportingPost, setReportingPost] = useState<StudyCommunityPost | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportNotice, setReportNotice] = useState('');

  const fetchPosts = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const params = new URLSearchParams();
      if (selectedArea !== 'All') params.set('area', selectedArea);
      if (selectedTag !== 'All') params.set('tag', selectedTag);
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      const qs = params.toString();
      const res = await fetch(resolveApiUrl(`/api/study-community${qs ? `?${qs}` : ''}`), {
        credentials: 'include',
      });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        setErrorMsg('Could not load community posts right now. Please try again.');
        setPosts([]);
        return;
      }
      const data = (await res.json()) as { posts?: StudyCommunityPost[] };
      setPosts(Array.isArray(data.posts) ? data.posts : []);
    } catch {
      setErrorMsg('Network error while loading community tips.');
      setPosts([]);
    } finally {
      setLoading(false);
    }
  }, [selectedArea, selectedTag, searchQuery]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchPosts();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [fetchPosts]);

  const handleSubmitPost = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFormMsg('');

    if (!title.trim() || title.trim().length < 5) {
      setFormError('Please enter a short headline (at least 5 characters).');
      return;
    }
    if (!body.trim() || body.trim().length < 15) {
      setFormError('Please share a helpful tip (at least 15 characters).');
      return;
    }

    const matchedCafe = locations.find((l) => l.slug === cafeKey || l.id === cafeKey);
    setSubmitting(true);
    try {
      const headers = await getUserAuthHeaders();
      const res = await fetch(resolveApiUrl('/api/study-community'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        credentials: 'include',
        body: JSON.stringify({
          title: title.trim(),
          body: body.trim(),
          area,
          tag,
          cafe_key: matchedCafe?.slug || '',
          cafe_name: matchedCafe?.name || '',
        }),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json')
        ? ((await res.json()) as { error?: string; post?: StudyCommunityPost })
        : {};
      if (!res.ok) {
        setFormError(data.error || 'Could not publish your tip. Please try again.');
        return;
      }

      setTitle('');
      setBody('');
      setCafeKey('');
      setComposerOpen(false);
      setFormMsg('Your study tip is now live in the Bengaluru community.');
      await fetchPosts();
    } catch {
      setFormError('Network error while publishing your tip.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingPost) return;
    setReportSubmitting(true);
    setReportNotice('');
    try {
      const headers = await getUserAuthHeaders();
      const res = await fetch(
        resolveApiUrl(`/api/study-community/${reportingPost.id}/report`),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          credentials: 'include',
          body: JSON.stringify({ reason: reportReason.trim() || 'Inaccurate or spam' }),
        }
      );
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json')
        ? ((await res.json()) as { error?: string; message?: string })
        : {};
      if (!res.ok) {
        setReportNotice(data.error || 'Could not submit report. Please sign in and try again.');
        return;
      }
      setReportNotice(data.message || 'Report submitted for moderator review.');
      setReportReason('');
      window.setTimeout(() => {
        setReportingPost(null);
        setReportNotice('');
      }, 1400);
      await fetchPosts();
    } catch {
      setReportNotice('Network error while reporting this post.');
    } finally {
      setReportSubmitting(false);
    }
  };

  return (
    <div className="bg-[#faf7f2] min-h-screen">
      {/* Header */}
      <section className="bg-[#1c1613] text-[#faf7f2] border-b border-[#312722]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2.5 max-w-2xl">
            <p className="text-xs font-semibold text-[#f59e0b]">
              Bengaluru Students &amp; Remote Workers
            </p>
            <h1 className="font-serif-display text-3xl sm:text-5xl font-bold text-white leading-tight text-balance">
              Study Community
            </h1>
            <p className="text-sm sm:text-base text-[#d6cbba] leading-relaxed">
              Practical seating notes, quiet hours, Wi-Fi reliability, and budget finds shared by
              fellow visitors across Bengaluru.
            </p>
          </div>

          {authenticated ? (
            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{composerOpen ? 'Close Composer' : 'Share a Tip'}</span>
            </button>
          ) : (
            <Link
              to="/login?next=%2Fcommunity"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Sign In to Share a Tip</span>
            </Link>
          )}
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
        {formMsg && (
          <div
            role="status"
            className="rounded-2xl bg-[#ecfdf5] border border-[#a7f3d0] px-4 py-3 text-sm font-medium text-[#1b4d3e] flex items-center justify-between gap-2"
          >
            <span>{formMsg}</span>
            <button
              type="button"
              onClick={() => setFormMsg('')}
              aria-label="Dismiss notice"
              className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[#d1fae5]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Composer Form */}
        {composerOpen && authenticated && (
          <form
            onSubmit={handleSubmitPost}
            className="rounded-2xl bg-white border border-[#e6ddd0] p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
                Share a Study or Cafe Tip
              </h2>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                aria-label="Close form"
                className="w-10 h-10 rounded-xl border border-[#e6ddd0] flex items-center justify-center text-[#5c4e45]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <p role="alert" className="text-xs font-medium text-[#b91c1c]">
                {formError}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="community-title" className="block text-xs font-medium text-[#5c4e45] mb-1.5">
                  Headline
                </label>
                <input
                  id="community-title"
                  type="text"
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Quiet morning window desks near Jalahalli Cross"
                  className="w-full h-12 px-4 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613]"
                />
              </div>

              <div>
                <label htmlFor="community-area" className="block text-xs font-medium text-[#5c4e45] mb-1.5">
                  Bengaluru Area
                </label>
                <select
                  id="community-area"
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="w-full h-12 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613]"
                >
                  {BENGALURU_AREAS.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="community-tag" className="block text-xs font-medium text-[#5c4e45] mb-1.5">
                  Topic
                </label>
                <select
                  id="community-tag"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  className="w-full h-12 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613]"
                >
                  {COMMUNITY_TAGS.filter((t) => t !== 'All').map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="community-cafe" className="block text-xs font-medium text-[#5c4e45] mb-1.5">
                  Link a Cafe (Optional)
                </label>
                <select
                  id="community-cafe"
                  value={cafeKey}
                  onChange={(e) => setCafeKey(e.target.value)}
                  className="w-full h-12 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613]"
                >
                  <option value="">General neighbourhood tip</option>
                  {locations.slice(0, 120).map((loc) => (
                    <option key={loc.id} value={loc.slug}>
                      {loc.name} · {loc.area}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="community-body" className="block text-xs font-medium text-[#5c4e45] mb-1.5">
                  Details
                </label>
                <textarea
                  id="community-body"
                  rows={4}
                  maxLength={1200}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Share when it is quietest, seating comfort, socket access, or value snacks you actually ordered."
                  className="w-full p-4 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="min-h-[44px] px-4 rounded-xl border border-[#e6ddd0] text-sm font-medium text-[#5c4e45] hover:text-[#1c1613]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#b45309] hover:bg-[#92400e] disabled:opacity-60 text-white text-sm font-semibold"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>{submitting ? 'Publishing…' : 'Publish Tip'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Filters */}
        <div className="rounded-2xl bg-white border border-[#e6ddd0] p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-7 relative">
              <Search
                className="w-4 h-4 text-[#8c7a6b] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="community-search" className="sr-only">
                Search study community posts
              </label>
              <input
                id="community-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tips, cafes, or neighbourhoods..."
                className="w-full h-12 pl-10 pr-4 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613]"
              />
            </div>

            <div className="sm:col-span-5">
              <label htmlFor="community-area-filter" className="sr-only">
                Filter by area
              </label>
              <select
                id="community-area-filter"
                value={selectedArea}
                onChange={(e) => setSelectedArea(e.target.value)}
                className="w-full h-12 px-3 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613]"
              >
                <option value="All">All Bengaluru Areas</option>
                {BENGALURU_AREAS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {COMMUNITY_TAGS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setSelectedTag(t)}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                  selectedTag === t
                    ? 'bg-[#1c1613] text-white border-[#1c1613]'
                    : 'bg-[#faf7f2] text-[#5c4e45] border-[#e6ddd0] hover:border-[#b45309] hover:text-[#1c1613]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {/* Feed */}
        {errorMsg && (
          <div
            role="alert"
            className="rounded-2xl bg-[#fef2f2] border border-[#fecaca] p-4 text-sm text-[#991b1b] flex items-center gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {loading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-sm text-[#5c4e45]">
            <Loader2 className="w-5 h-5 animate-spin text-[#b45309]" aria-hidden="true" />
            <span>Loading community tips…</span>
          </div>
        ) : posts.length === 0 ? (
          <div className="rounded-2xl bg-white border border-[#e6ddd0] p-8 sm:p-10 text-center space-y-3">
            <h2 className="font-serif-display text-xl font-bold text-[#1c1613]">
              No community notes match this filter yet
            </h2>
            <p className="text-sm text-[#5c4e45] max-w-md mx-auto">
              Be the first student or remote worker to share seating comfort, Wi-Fi notes, or a
              budget find here.
            </p>
            {authenticated ? (
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#b45309] hover:bg-[#92400e] text-white text-sm font-semibold"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Share First Tip</span>
              </button>
            ) : (
              <Link
                to="/login?next=%2Fcommunity"
                className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#1c1613] hover:bg-[#b45309] text-white text-sm font-semibold"
              >
                <span>Sign In to Post</span>
              </Link>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {posts.map((post) => (
              <article
                key={post.id}
                className="rounded-2xl bg-white border border-[#e6ddd0] p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5c4e45]">
                    <span className="font-semibold text-[#1b4d3e]">{post.tag}</span>
                    <span aria-hidden="true">·</span>
                    <span>{post.area}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-data tabular-nums">
                      {formatRelativeTime(post.created_at)}
                    </span>
                  </div>

                  <h2 className="font-serif-display text-xl font-bold text-[#1c1613] leading-snug">
                    {post.title}
                  </h2>

                  <p className="text-sm text-[#5c4e45] leading-relaxed whitespace-pre-line">
                    {post.body}
                  </p>
                </div>

                <div className="pt-3 border-t border-[#e6ddd0] flex flex-wrap items-center justify-between gap-2 text-xs text-[#5c4e45]">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-medium text-[#1c1613] truncate">
                      {post.author_name}
                    </span>
                    {post.cafe_key && post.cafe_name && (
                      <>
                        <span aria-hidden="true">·</span>
                        <Link
                          to={`/locations/${encodeURIComponent(post.cafe_key)}`}
                          className="inline-flex items-center gap-1 font-semibold text-[#b45309] hover:underline truncate"
                        >
                          <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{post.cafe_name}</span>
                        </Link>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setReportingPost(post);
                      setReportReason('');
                      setReportNotice('');
                    }}
                    className="inline-flex items-center gap-1 min-h-[40px] px-2.5 rounded-lg text-[#5c4e45] hover:text-[#b91c1c] hover:bg-[#fef2f2] transition-colors shrink-0"
                  >
                    <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Report</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Report Modal */}
      {reportingPost && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Report community post"
          className="fixed inset-0 z-50 bg-[#1c1613]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setReportingPost(null)}
        >
          <form
            onSubmit={handleReportSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-[#e6ddd0] p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-serif-display text-xl font-bold text-[#1c1613]">
                  Report Post
                </h3>
                <p className="text-xs text-[#5c4e45] mt-1 line-clamp-1">
                  {reportingPost.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReportingPost(null)}
                aria-label="Close report dialog"
                className="w-10 h-10 rounded-xl border border-[#e6ddd0] flex items-center justify-center text-[#5c4e45]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!authenticated ? (
              <div className="space-y-3">
                <p className="text-sm text-[#5c4e45]">
                  Please sign in to report inaccurate or inappropriate posts so our moderators can
                  follow up.
                </p>
                <Link
                  to="/login?next=%2Fcommunity"
                  className="inline-flex items-center justify-center min-h-[44px] w-full rounded-xl bg-[#1c1613] text-white text-sm font-semibold"
                >
                  Sign In
                </Link>
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="report-reason" className="block text-xs font-medium text-[#5c4e45] mb-1.5">
                    Why are you reporting this post?
                  </label>
                  <textarea
                    id="report-reason"
                    rows={3}
                    maxLength={300}
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    placeholder="e.g., Outdated Wi-Fi note, spam, or misleading info"
                    className="w-full p-3.5 rounded-xl bg-[#faf7f2] border border-[#d6cbba] text-sm text-[#1c1613]"
                  />
                </div>

                {reportNotice && (
                  <p role="status" className="text-xs font-medium text-[#1b4d3e]">
                    {reportNotice}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setReportingPost(null)}
                    className="min-h-[44px] px-4 rounded-xl border border-[#e6ddd0] text-sm font-medium text-[#5c4e45]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={reportSubmitting}
                    className="min-h-[44px] px-5 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] disabled:opacity-60 text-white text-sm font-semibold"
                  >
                    {reportSubmitting ? 'Sending…' : 'Submit Report'}
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
