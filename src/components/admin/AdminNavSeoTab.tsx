import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileSearch,
  Globe,
  Image as ImageIcon,
  Info,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { resolveApiUrl } from '../../context/AuthContext';
import { safeLinkHref } from '../../utils/cafeHelpers';
import type {
  MediaAsset,
  NavigationItem,
  SeoAuditReport,
  SeoFaqItem,
  SeoKeywordMappingRecord,
  SeoPageOverrideRecord,
  SeoPageType,
  SeoRedirectRecord,
  SiteSettings,
} from '../../types/cms';
import { MediaPickerModal } from './MediaPickerModal';

interface AdminNavSeoTabProps {
  mode: 'navigation' | 'seo';
  navigation: NavigationItem[];
  settings: SiteSettings;
  media: MediaAsset[];
  csrfToken: string;
  onMediaUploaded: (item: MediaAsset) => void;
  onRefreshNavigation: () => Promise<void>;
  onSaveSettings: (next: SiteSettings) => Promise<boolean>;
}

interface CandidateRouteItem {
  path: string;
  label: string;
  pageType: SeoPageType;
}

interface SeoOverviewPayload {
  audit: SeoAuditReport;
  overrides: SeoPageOverrideRecord[];
  keywords: SeoKeywordMappingRecord[];
  redirects: SeoRedirectRecord[];
  candidateRoutes: CandidateRouteItem[];
}

type SeoSubTab = 'audit' | 'overrides' | 'redirects' | 'keywords' | 'global';

const INTENT_GROUPS = [
  'Group A · High Intent Bengaluru',
  'Group B · Near Me & Neighbourhoods',
  'Group C · Category & Beverage Intent',
  'Group D · Budget & Price Intent',
  'Group E · Work & Study Intent',
];

export function AdminNavSeoTab({
  mode,
  navigation,
  settings,
  media,
  csrfToken,
  onMediaUploaded,
  onRefreshNavigation,
  onSaveSettings,
}: AdminNavSeoTabProps) {
  // Navigation state
  const [navLocation, setNavLocation] = useState<'header' | 'footer'>('header');
  const [navLabel, setNavLabel] = useState('');
  const [navUrl, setNavUrl] = useState('');
  const [navOrder, setNavOrder] = useState(10);
  const [navExternal, setNavExternal] = useState(false);

  // Global SEO state
  const [seoForm, setSeoForm] = useState<SiteSettings>(settings);
  const [savingSeo, setSavingSeo] = useState(false);
  const [seoMsg, setSeoMsg] = useState('');
  const [seoErr, setSeoErr] = useState('');
  const [ogPickerOpen, setOgPickerOpen] = useState(false);

  // SEO Control Centre state
  const [subTab, setSubTab] = useState<SeoSubTab>('audit');
  const [overview, setOverview] = useState<SeoOverviewPayload | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<'all' | 'critical' | 'warning' | 'info'>('all');

  // Page & Locality Override Editor state
  const [routeSearch, setRouteSearch] = useState('');
  const [selectedPath, setSelectedPath] = useState('/');
  const [customPathInput, setCustomPathInput] = useState('');
  const [overrideDraft, setOverrideDraft] = useState<{
    path: string;
    page_type: SeoPageType;
    seo_title: string;
    meta_description: string;
    canonical_url: string;
    robots_directive: 'index,follow' | 'noindex,follow' | 'noindex,nofollow';
    h1_override: string;
    intro_copy: string;
    faqs: SeoFaqItem[];
    include_in_sitemap: boolean;
    target_keyword: string;
    search_intent_group: string;
    published: boolean;
  }>({
    path: '/',
    page_type: 'static',
    seo_title: '',
    meta_description: '',
    canonical_url: '',
    robots_directive: 'index,follow',
    h1_override: '',
    intro_copy: '',
    faqs: [],
    include_in_sitemap: true,
    target_keyword: '',
    search_intent_group: '',
    published: true,
  });
  const [savingOverride, setSavingOverride] = useState(false);

  // Redirect manager state
  const [redirectSource, setRedirectSource] = useState('');
  const [redirectTarget, setRedirectTarget] = useState('');
  const [redirectStatus, setRedirectStatus] = useState<301 | 302>(301);
  const [savingRedirect, setSavingRedirect] = useState(false);

  // Keyword matrix state
  const [keywordGroupFilter, setKeywordGroupFilter] = useState('all');
  const [keywordQuery, setKeywordQuery] = useState('');
  const [editingKeywordId, setEditingKeywordId] = useState<number | null>(null);
  const [kwText, setKwText] = useState('');
  const [kwGroup, setKwGroup] = useState(INTENT_GROUPS[0]);
  const [kwTargetPath, setKwTargetPath] = useState('/cafes-in-bengaluru');
  const [kwNotes, setKwNotes] = useState('');
  const [kwClicks, setKwClicks] = useState('');
  const [kwImpressions, setKwImpressions] = useState('');
  const [kwPosition, setKwPosition] = useState('');
  const [savingKeyword, setSavingKeyword] = useState(false);

  useEffect(() => {
    setSeoForm(settings);
  }, [settings]);

  const loadSeoOverview = useCallback(async () => {
    if (mode !== 'seo') return;
    setLoadingOverview(true);
    setSeoErr('');
    try {
      const res = await fetch(resolveApiUrl('/api/admin/seo/overview'), {
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to load SEO overview.');
      }
      const data = (await res.json()) as SeoOverviewPayload;
      setOverview(data);
    } catch (err) {
      setSeoErr(err instanceof Error ? err.message : 'Unable to load SEO control data.');
    } finally {
      setLoadingOverview(false);
    }
  }, [mode]);

  useEffect(() => {
    if (mode === 'seo') {
      void loadSeoOverview();
    }
  }, [mode, loadSeoOverview]);

  // Sync override form when selectedPath or overview changes
  useEffect(() => {
    if (!overview) return;
    const existing = overview.overrides.find((o) => o.path === selectedPath);
    const candidate = overview.candidateRoutes.find((c) => c.path === selectedPath);
    if (existing) {
      setOverrideDraft({
        path: existing.path,
        page_type: existing.page_type,
        seo_title: existing.seo_title || '',
        meta_description: existing.meta_description || '',
        canonical_url: existing.canonical_url || '',
        robots_directive: existing.robots_directive || 'index,follow',
        h1_override: existing.h1_override || '',
        intro_copy: existing.intro_copy || '',
        faqs: Array.isArray(existing.faqs) ? existing.faqs : [],
        include_in_sitemap: existing.include_in_sitemap !== false,
        target_keyword: existing.target_keyword || '',
        search_intent_group: existing.search_intent_group || '',
        published: existing.published !== false,
      });
    } else {
      setOverrideDraft({
        path: selectedPath,
        page_type: candidate?.pageType || 'static',
        seo_title: '',
        meta_description: '',
        canonical_url: '',
        robots_directive: 'index,follow',
        h1_override: '',
        intro_copy: '',
        faqs: [],
        include_in_sitemap: true,
        target_keyword: '',
        search_intent_group: '',
        published: true,
      });
    }
  }, [selectedPath, overview]);

  // Navigation Handlers
  const handleAddNav = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!navLabel.trim() || !navUrl.trim()) return;
    const res = await fetch(resolveApiUrl('/api/admin/navigation'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken },
      credentials: 'include',
      body: JSON.stringify({
        location: navLocation,
        label: navLabel.trim(),
        url: navUrl.trim(),
        sort_order: navOrder,
        visible: true,
        is_external: navExternal,
      }),
    });
    if (res.ok) {
      setNavLabel('');
      setNavUrl('');
      await onRefreshNavigation();
    }
  };

  const handleUpdateNav = async (item: NavigationItem, patch: Partial<NavigationItem>) => {
    await fetch(resolveApiUrl(`/api/admin/navigation/${item.id}`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken },
      credentials: 'include',
      body: JSON.stringify({ ...item, ...patch }),
    });
    await onRefreshNavigation();
  };

  const handleDeleteNav = async (id: number) => {
    await fetch(resolveApiUrl(`/api/admin/navigation/${id}`), {
      method: 'DELETE',
      headers: { 'x-csrf-token': csrfToken },
      credentials: 'include',
    });
    await onRefreshNavigation();
  };

  // Global SEO Save
  const handleSaveSeo = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSeo(true);
    setSeoMsg('');
    setSeoErr('');
    const ok = await onSaveSettings(seoForm);
    setSavingSeo(false);
    if (ok) {
      setSeoMsg('Global SEO metadata and Search Console verification saved.');
      void loadSeoOverview();
    } else {
      setSeoErr('Failed to save global SEO settings.');
    }
  };

  // Override Handlers
  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOverride(true);
    setSeoMsg('');
    setSeoErr('');
    try {
      const res = await fetch(resolveApiUrl('/api/admin/seo/overrides'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken },
        credentials: 'include',
        body: JSON.stringify({
          ...overrideDraft,
          faqs: overrideDraft.faqs.filter((f) => f.question.trim() && f.answer.trim()),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to save page SEO override.');
      setSeoMsg(`Saved SEO metadata override for ${overrideDraft.path}.`);
      await loadSeoOverview();
    } catch (err) {
      setSeoErr(err instanceof Error ? err.message : 'Unable to save SEO override.');
    } finally {
      setSavingOverride(false);
    }
  };

  const handleDeleteOverride = async (targetPath: string) => {
    setSeoMsg('');
    setSeoErr('');
    try {
      const res = await fetch(
        resolveApiUrl(`/api/admin/seo/overrides?path=${encodeURIComponent(targetPath)}`),
        {
          method: 'DELETE',
          headers: { 'x-csrf-token': csrfToken },
          credentials: 'include',
        }
      );
      if (!res.ok) throw new Error('Failed to revert SEO override.');
      setSeoMsg(`Reverted ${targetPath} to automated SEO metadata.`);
      await loadSeoOverview();
    } catch (err) {
      setSeoErr(err instanceof Error ? err.message : 'Unable to delete SEO override.');
    }
  };

  // Redirect Handlers
  const handleCreateRedirect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!redirectSource.trim() || !redirectTarget.trim()) return;
    setSavingRedirect(true);
    setSeoMsg('');
    setSeoErr('');
    try {
      const res = await fetch(resolveApiUrl('/api/admin/seo/redirects'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken },
        credentials: 'include',
        body: JSON.stringify({
          source_path: redirectSource.trim(),
          target_path: redirectTarget.trim(),
          status_code: redirectStatus,
          active: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to create redirect rule.');
      setRedirectSource('');
      setRedirectTarget('');
      setSeoMsg(`Saved ${redirectStatus} redirect rule.`);
      await loadSeoOverview();
    } catch (err) {
      setSeoErr(err instanceof Error ? err.message : 'Unable to save redirect.');
    } finally {
      setSavingRedirect(false);
    }
  };

  const handleDeleteRedirect = async (id: number) => {
    setSeoMsg('');
    setSeoErr('');
    try {
      const res = await fetch(resolveApiUrl(`/api/admin/seo/redirects/${id}`), {
        method: 'DELETE',
        headers: { 'x-csrf-token': csrfToken },
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Failed to delete redirect.');
      setSeoMsg('Redirect rule removed.');
      await loadSeoOverview();
    } catch (err) {
      setSeoErr(err instanceof Error ? err.message : 'Unable to delete redirect.');
    }
  };

  // Keyword Matrix Handlers
  const resetKeywordForm = () => {
    setEditingKeywordId(null);
    setKwText('');
    setKwGroup(INTENT_GROUPS[0]);
    setKwTargetPath('/cafes-in-bengaluru');
    setKwNotes('');
    setKwClicks('');
    setKwImpressions('');
    setKwPosition('');
  };

  const handleSaveKeyword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kwText.trim() || !kwTargetPath.trim()) return;
    setSavingKeyword(true);
    setSeoMsg('');
    setSeoErr('');
    try {
      const endpoint = editingKeywordId
        ? `/api/admin/seo/keywords/${editingKeywordId}`
        : '/api/admin/seo/keywords';
      const method = editingKeywordId ? 'PUT' : 'POST';
      const res = await fetch(resolveApiUrl(endpoint), {
        method,
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken },
        credentials: 'include',
        body: JSON.stringify({
          keyword: kwText.trim(),
          intent_group: kwGroup,
          target_path: kwTargetPath.trim(),
          notes: kwNotes.trim(),
          gsc_clicks: kwClicks === '' ? null : Number(kwClicks),
          gsc_impressions: kwImpressions === '' ? null : Number(kwImpressions),
          gsc_position: kwPosition === '' ? null : Number(kwPosition),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to save keyword mapping.');
      setSeoMsg(editingKeywordId ? 'Updated keyword mapping.' : 'Added keyword mapping.');
      resetKeywordForm();
      await loadSeoOverview();
    } catch (err) {
      setSeoErr(err instanceof Error ? err.message : 'Unable to save keyword mapping.');
    } finally {
      setSavingKeyword(false);
    }
  };

  const handleDeleteKeyword = async (id: number) => {
    setSeoMsg('');
    setSeoErr('');
    try {
      const res = await fetch(resolveApiUrl(`/api/admin/seo/keywords/${id}`), {
        method: 'DELETE',
        headers: { 'x-csrf-token': csrfToken },
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Failed to remove keyword.');
      setSeoMsg('Keyword mapping removed.');
      if (editingKeywordId === id) resetKeywordForm();
      await loadSeoOverview();
    } catch (err) {
      setSeoErr(err instanceof Error ? err.message : 'Unable to remove keyword.');
    }
  };

  const filteredIssues = useMemo(() => {
    const issues = overview?.audit.issues || [];
    if (severityFilter === 'all') return issues;
    return issues.filter((i) => i.severity === severityFilter);
  }, [overview, severityFilter]);

  const filteredRoutes = useMemo(() => {
    const routes = overview?.candidateRoutes || [];
    const q = routeSearch.trim().toLowerCase();
    if (!q) return routes;
    return routes.filter(
      (r) =>
        r.path.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q) ||
        r.pageType.toLowerCase().includes(q)
    );
  }, [overview, routeSearch]);

  const overridePathSet = useMemo(
    () => new Set((overview?.overrides || []).map((o) => o.path)),
    [overview]
  );

  const filteredKeywords = useMemo(() => {
    const list = overview?.keywords || [];
    const q = keywordQuery.trim().toLowerCase();
    return list.filter((k) => {
      if (keywordGroupFilter !== 'all' && !k.intent_group.startsWith(keywordGroupFilter)) {
        return false;
      }
      if (q) {
        return (
          k.keyword.toLowerCase().includes(q) ||
          k.target_path.toLowerCase().includes(q) ||
          k.notes.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [overview, keywordGroupFilter, keywordQuery]);

  if (mode === 'navigation') {
    const headerItems = navigation.filter((n) => n.location === 'header');
    const footerItems = navigation.filter((n) => n.location === 'footer');

    return (
      <div className="space-y-6">
        <div className="bg-white p-5 rounded-xl border border-[#e2e8f0]">
          <h2 className="text-lg font-semibold text-[#0f172a]">Navigation &amp; Footer Manager</h2>
          <p className="text-xs text-[#64748b]">
            Add, rename, reorder, hide, or remove links in the top header and site footer.
          </p>
        </div>

        {/* Add Nav Link */}
        <form
          onSubmit={handleAddNav}
          className="p-5 rounded-xl border border-[#e2e8f0] bg-white grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs"
        >
          <div className="sm:col-span-2">
            <label className="block font-semibold text-[#475569] mb-1">Menu Area</label>
            <select
              value={navLocation}
              onChange={(e) => setNavLocation(e.target.value as 'header' | 'footer')}
              className="w-full h-10 px-2.5 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
            >
              <option value="header">Header</option>
              <option value="footer">Footer</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="block font-semibold text-[#475569] mb-1">Link Label</label>
            <input
              type="text"
              required
              value={navLabel}
              onChange={(e) => setNavLabel(e.target.value)}
              placeholder="e.g. Discover Cafes"
              className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block font-semibold text-[#475569] mb-1">URL / Route</label>
            <input
              type="text"
              required
              value={navUrl}
              onChange={(e) => setNavUrl(e.target.value)}
              placeholder="/discover or https://..."
              className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block font-semibold text-[#475569] mb-1">Order</label>
            <input
              type="number"
              value={navOrder}
              onChange={(e) => setNavOrder(Number(e.target.value))}
              className="w-full h-10 px-2 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
            />
          </div>
          <div className="sm:col-span-1 flex items-center h-10">
            <label className="inline-flex items-center gap-1 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={navExternal}
                onChange={(e) => setNavExternal(e.target.checked)}
              />
              <span>Ext</span>
            </label>
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              className="w-full h-10 px-4 rounded-lg bg-[#0f172a] text-white font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Link</span>
            </button>
          </div>
        </form>

        {/* Header & Footer Tables */}
        {[
          { title: 'Header Menu Links', items: headerItems },
          { title: 'Footer Links', items: footerItems },
        ].map((group) => (
          <div key={group.title} className="p-6 rounded-xl border border-[#e2e8f0] bg-white space-y-3">
            <h3 className="text-sm font-semibold text-[#0f172a]">{group.title}</h3>
            <div className="space-y-2">
              {group.items.map((item) => (
                <div
                  key={item.id}
                  className="grid grid-cols-12 gap-2 items-center text-xs p-2.5 rounded-lg bg-[#f8fafc] border border-[#e2e8f0]"
                >
                  <input
                    type="number"
                    defaultValue={item.sort_order}
                    onBlur={(e) =>
                      handleUpdateNav(item, { sort_order: Number(e.target.value) })
                    }
                    className="col-span-1 h-8 px-2 rounded border border-[#cbd5e1] bg-white font-mono-data"
                  />
                  <input
                    type="text"
                    defaultValue={item.label}
                    onBlur={(e) => handleUpdateNav(item, { label: e.target.value })}
                    className="col-span-4 h-8 px-2.5 rounded border border-[#cbd5e1] bg-white font-semibold"
                  />
                  <input
                    type="text"
                    defaultValue={item.url}
                    onBlur={(e) => handleUpdateNav(item, { url: e.target.value })}
                    className="col-span-4 h-8 px-2.5 rounded border border-[#cbd5e1] bg-white font-mono-data"
                  />
                  <button
                    type="button"
                    onClick={() => handleUpdateNav(item, { visible: !item.visible })}
                    className={`col-span-2 h-8 rounded border font-semibold inline-flex items-center justify-center gap-1 ${
                      item.visible
                        ? 'bg-[#ecfdf5] border-[#a7f3d0] text-[#16a34a]'
                        : 'bg-white border-[#cbd5e1] text-[#64748b]'
                    }`}
                  >
                    {item.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                    <span>{item.visible ? 'Shown' : 'Hidden'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteNav(item.id)}
                    aria-label={`Remove ${item.label}`}
                    className="col-span-1 h-8 rounded border border-[#fecaca] text-[#dc2626] flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  // SEO Control Centre
  const audit = overview?.audit;

  return (
    <div className="space-y-6">
      {/* Control Centre Header */}
      <div className="bg-white p-5 rounded-xl border border-[#e2e8f0] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Globe className="w-5 h-5 text-[#1b4d3e]" />
            <h2 className="text-lg font-semibold text-[#0f172a]">CafeDesk SEO Control Centre</h2>
          </div>
          <p className="text-xs text-[#64748b]">
            Technical SEO audit, SSR metadata &amp; FAQ overrides across all Bengaluru localities,
            301 redirects, Groups A–E keyword mapping, and Google Search Console setup.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href="/sitemap.xml"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] text-xs font-semibold text-[#0f172a] hover:bg-white whitespace-nowrap"
          >
            <span>/sitemap.xml</span>
            <ExternalLink className="w-3.5 h-3.5 text-[#b45309]" />
          </a>
          <a
            href="/robots.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] text-xs font-semibold text-[#0f172a] hover:bg-white whitespace-nowrap"
          >
            <span>/robots.txt</span>
            <ExternalLink className="w-3.5 h-3.5 text-[#64748b]" />
          </a>
          <button
            type="button"
            onClick={() => void loadSeoOverview()}
            disabled={loadingOverview}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#0f172a] text-white text-xs font-semibold hover:bg-[#1e293b] whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
            <span>{loadingOverview ? 'Auditing...' : 'Run Live Audit'}</span>
          </button>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap gap-1.5 bg-white p-1.5 rounded-xl border border-[#e2e8f0]">
        {[
          { id: 'audit' as SeoSubTab, label: 'Technical Audit', icon: FileSearch },
          { id: 'overrides' as SeoSubTab, label: 'Page & Locality Metadata', icon: Layers },
          { id: 'redirects' as SeoSubTab, label: `Redirects (${overview?.redirects.length ?? 0})`, icon: ArrowRight },
          { id: 'keywords' as SeoSubTab, label: `Keyword Matrix (${overview?.keywords.length ?? 0})`, icon: Sparkles },
          { id: 'global' as SeoSubTab, label: 'Global & Search Console', icon: Globe },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#0f172a] text-white'
                  : 'text-[#475569] hover:bg-[#f8fafc] hover:text-[#0f172a]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {seoMsg && (
        <div
          role="status"
          className="px-4 py-3 rounded-lg bg-[#ecfdf5] border border-[#a7f3d0] text-xs font-semibold text-[#1b4d3e] flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{seoMsg}</span>
        </div>
      )}

      {seoErr && (
        <div
          role="alert"
          className="px-4 py-3 rounded-lg bg-[#fef2f2] border border-[#fecaca] text-xs font-semibold text-[#991b1b] flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{seoErr}</span>
        </div>
      )}

      {/* SUB-TAB 1: TECHNICAL AUDIT */}
      {subTab === 'audit' && (
        <div className="space-y-5">
          {audit ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="bg-white p-4 rounded-xl border border-[#e2e8f0] space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                    Indexable Routes
                  </p>
                  <p className="text-2xl font-bold font-mono-data tabular-nums text-[#0f172a]">
                    {audit.total_indexable_pages}
                  </p>
                  <p className="text-[11px] text-[#64748b] tabular-nums">
                    of {audit.total_crawlable_routes} total checked
                  </p>
                </div>

                <div className="bg-white p-4 rounded-xl border border-[#e2e8f0] space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                    Sitemap URLs
                  </p>
                  <p className="text-2xl font-bold font-mono-data tabular-nums text-[#1b4d3e]">
                    {audit.sitemap_url_count}
                  </p>
                  <p className="text-[11px] text-[#64748b]">Clean canonical URLs</p>
                </div>

                <div className="bg-white p-4 rounded-xl border border-[#e2e8f0] space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                    Locality Coverage
                  </p>
                  <p className="text-2xl font-bold font-mono-data tabular-nums text-[#0f172a]">
                    {audit.localities_indexable} / {audit.localities_total}
                  </p>
                  <p className="text-[11px] text-[#64748b]">Populated with ≥1 place</p>
                </div>

                <div className="bg-white p-4 rounded-xl border border-[#e2e8f0] space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                    Thin Noindex Guard
                  </p>
                  <p className="text-2xl font-bold font-mono-data tabular-nums text-[#b45309]">
                    {audit.localities_noindex_thin}
                  </p>
                  <p className="text-[11px] text-[#64748b]">0-place localities withheld</p>
                </div>

                <div className="bg-white p-4 rounded-xl border border-[#e2e8f0] space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                    Broken Links / Dupes
                  </p>
                  <p
                    className={`text-2xl font-bold font-mono-data tabular-nums ${
                      audit.broken_internal_links > 0 ? 'text-[#dc2626]' : 'text-[#16a34a]'
                    }`}
                  >
                    {audit.broken_internal_links} / {audit.duplicate_titles}
                  </p>
                  <p className="text-[11px] text-[#64748b]">
                    Broken links / Duplicate titles
                  </p>
                </div>
              </div>

              {/* Diagnostics Table */}
              <div className="bg-white rounded-xl border border-[#e2e8f0] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#e2e8f0] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0f172a]">
                      Technical SEO Diagnostics ({filteredIssues.length})
                    </h3>
                    <p className="text-[11px] text-[#64748b]">
                      Last checked {new Date(audit.checked_at).toLocaleTimeString()} · Audits
                      internal links, duplicate titles/descriptions, featured cafe refs, and thin
                      locality gates.
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs">
                    {(['all', 'critical', 'warning', 'info'] as const).map((sev) => (
                      <button
                        key={sev}
                        type="button"
                        onClick={() => setSeverityFilter(sev)}
                        className={`h-8 px-2.5 rounded-lg border font-semibold capitalize ${
                          severityFilter === sev
                            ? 'bg-[#0f172a] border-[#0f172a] text-white'
                            : 'bg-[#f8fafc] border-[#cbd5e1] text-[#475569]'
                        }`}
                      >
                        {sev}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredIssues.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#64748b] space-y-1">
                    <CheckCircle2 className="w-6 h-6 text-[#16a34a] mx-auto" />
                    <p className="font-semibold text-[#0f172a]">
                      No technical issues detected in this severity filter.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[#475569]">
                        <tr>
                          <th className="py-2.5 px-4 font-semibold">Severity</th>
                          <th className="py-2.5 px-4 font-semibold">Category</th>
                          <th className="py-2.5 px-4 font-semibold">Route</th>
                          <th className="py-2.5 px-4 font-semibold">Diagnostic</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f1f5f9]">
                        {filteredIssues.map((issue, idx) => (
                          <tr key={`${issue.path}-${idx}`} className="hover:bg-[#f8fafc]">
                            <td className="py-2.5 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold uppercase text-[10px] ${
                                  issue.severity === 'critical'
                                    ? 'bg-[#fef2f2] text-[#dc2626]'
                                    : issue.severity === 'warning'
                                    ? 'bg-[#fffbeb] text-[#b45309]'
                                    : 'bg-[#eff6ff] text-[#1d4ed8]'
                                }`}
                              >
                                {issue.severity === 'info' ? (
                                  <Info className="w-3 h-3" />
                                ) : (
                                  <AlertTriangle className="w-3 h-3" />
                                )}
                                {issue.severity}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-[#0f172a] whitespace-nowrap">
                              {issue.category}
                            </td>
                            <td className="py-2.5 px-4 font-mono-data text-[#b45309] whitespace-nowrap">
                              {issue.path}
                            </td>
                            <td className="py-2.5 px-4 text-[#475569]">{issue.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="bg-white p-8 rounded-xl border border-[#e2e8f0] text-center text-xs text-[#64748b]">
              {loadingOverview ? 'Running SEO technical audit...' : 'Click Run Live Audit to inspect sitewide indexability.'}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: PAGE & LOCALITY METADATA OVERRIDES */}
      {subTab === 'overrides' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Selector */}
          <div className="lg:col-span-4 bg-white rounded-xl border border-[#e2e8f0] p-4 space-y-3">
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-[#0f172a]">Select Route or Locality</h3>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={routeSearch}
                  onChange={(e) => setRouteSearch(e.target.value)}
                  placeholder="Filter routes (e.g. jalahalli, affordable)..."
                  className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] text-xs"
                />
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={customPathInput}
                  onChange={(e) => setCustomPathInput(e.target.value)}
                  placeholder="/coffee-shops-in-jalahalli"
                  className="flex-1 h-8 px-2.5 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] text-xs font-mono-data"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = customPathInput.trim();
                    if (clean.startsWith('/')) {
                      setSelectedPath(clean);
                      setCustomPathInput('');
                    }
                  }}
                  className="h-8 px-2.5 rounded-lg border border-[#cbd5e1] bg-white text-xs font-semibold text-[#0f172a] hover:bg-[#f8fafc]"
                >
                  Open
                </button>
              </div>
            </div>

            <div className="max-h-[460px] overflow-y-auto divide-y divide-[#f1f5f9] border border-[#e2e8f0] rounded-lg">
              {filteredRoutes.map((route) => {
                const active = selectedPath === route.path;
                const hasCustom = overridePathSet.has(route.path);
                return (
                  <button
                    key={route.path}
                    type="button"
                    onClick={() => setSelectedPath(route.path)}
                    className={`w-full text-left px-3 py-2.5 text-xs transition-colors flex items-center justify-between gap-2 ${
                      active ? 'bg-[#0f172a] text-white' : 'bg-white hover:bg-[#f8fafc] text-[#0f172a]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-mono-data truncate font-semibold">{route.path}</p>
                      <p className={`text-[11px] truncate ${active ? 'text-[#cbd5e1]' : 'text-[#64748b]'}`}>
                        {route.label}
                      </p>
                    </div>
                    {hasCustom && (
                      <span
                        className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          active ? 'bg-white/20 text-white' : 'bg-[#fef3c7] text-[#92400e]'
                        }`}
                      >
                        Custom
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Form */}
          <form
            onSubmit={handleSaveOverride}
            className="lg:col-span-8 bg-white rounded-xl border border-[#e2e8f0] p-5 space-y-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#e2e8f0]">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                  Editing Route Override
                </p>
                <p className="text-sm font-bold font-mono-data text-[#0f172a]">
                  {overrideDraft.path}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={safeLinkHref(overrideDraft.path) || '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 h-9 px-3 rounded-lg border border-[#cbd5e1] font-semibold text-[#475569] hover:text-[#0f172a]"
                >
                  <span>Preview</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                {overridePathSet.has(overrideDraft.path) && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteOverride(overrideDraft.path)}
                    className="inline-flex items-center gap-1 h-9 px-3 rounded-lg border border-[#fecaca] text-[#dc2626] font-semibold hover:bg-[#fef2f2]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Revert Default</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingOverride}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#0f172a] text-white font-semibold hover:bg-[#1e293b]"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingOverride ? 'Saving...' : 'Save Override'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-[#475569]">SEO Title Override</label>
                  <span className="font-mono-data text-[11px] text-[#64748b]">
                    {overrideDraft.seo_title.length}/65
                  </span>
                </div>
                <input
                  type="text"
                  value={overrideDraft.seo_title}
                  onChange={(e) =>
                    setOverrideDraft({ ...overrideDraft, seo_title: e.target.value })
                  }
                  placeholder="Leave blank to use automated SSR title"
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#475569] mb-1">
                  Robots Directive
                </label>
                <select
                  value={overrideDraft.robots_directive}
                  onChange={(e) =>
                    setOverrideDraft({
                      ...overrideDraft,
                      robots_directive: e.target.value as
                        | 'index,follow'
                        | 'noindex,follow'
                        | 'noindex,nofollow',
                    })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                >
                  <option value="index,follow">index,follow (Indexable)</option>
                  <option value="noindex,follow">noindex,follow (Crawl links only)</option>
                  <option value="noindex,nofollow">noindex,nofollow (Block)</option>
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-[#475569]">Meta Description Override</label>
                <span className="font-mono-data text-[11px] text-[#64748b]">
                  {overrideDraft.meta_description.length}/160
                </span>
              </div>
              <textarea
                rows={2}
                value={overrideDraft.meta_description}
                onChange={(e) =>
                  setOverrideDraft({ ...overrideDraft, meta_description: e.target.value })
                }
                placeholder="Compelling natural meta description for Google search snippets..."
                className="w-full p-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-[#475569] mb-1">H1 Headline Override</label>
                <input
                  type="text"
                  value={overrideDraft.h1_override}
                  onChange={(e) =>
                    setOverrideDraft({ ...overrideDraft, h1_override: e.target.value })
                  }
                  placeholder="Leave blank for automated H1"
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#475569] mb-1">Canonical URL Override</label>
                <input
                  type="text"
                  value={overrideDraft.canonical_url}
                  onChange={(e) =>
                    setOverrideDraft({ ...overrideDraft, canonical_url: e.target.value })
                  }
                  placeholder="https://cafedesk.space/..."
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-[#475569] mb-1">Editorial Intro Copy</label>
              <textarea
                rows={3}
                value={overrideDraft.intro_copy}
                onChange={(e) =>
                  setOverrideDraft({ ...overrideDraft, intro_copy: e.target.value })
                }
                placeholder="Helpful locality or category intro rendered cleanly in SSR HTML & React..."
                className="w-full p-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-[#475569] mb-1">Primary Target Keyword</label>
                <input
                  type="text"
                  value={overrideDraft.target_keyword}
                  onChange={(e) =>
                    setOverrideDraft({ ...overrideDraft, target_keyword: e.target.value })
                  }
                  placeholder="e.g. cafes in jalahalli"
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#475569] mb-1">Page Type</label>
                <select
                  value={overrideDraft.page_type}
                  onChange={(e) =>
                    setOverrideDraft({
                      ...overrideDraft,
                      page_type: e.target.value as SeoPageType,
                    })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                >
                  <option value="static">static</option>
                  <option value="intent">intent</option>
                  <option value="locality">locality</option>
                  <option value="combo">combo</option>
                  <option value="guide">guide</option>
                  <option value="cafe">cafe</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-6 pt-1">
              <label className="inline-flex items-center gap-2 font-semibold text-[#0f172a] cursor-pointer">
                <input
                  type="checkbox"
                  checked={overrideDraft.include_in_sitemap}
                  onChange={(e) =>
                    setOverrideDraft({ ...overrideDraft, include_in_sitemap: e.target.checked })
                  }
                  className="accent-[#16a34a]"
                />
                <span>Include in sitemap.xml (subject to non-thin place check)</span>
              </label>

              <label className="inline-flex items-center gap-2 font-semibold text-[#0f172a] cursor-pointer">
                <input
                  type="checkbox"
                  checked={overrideDraft.published}
                  onChange={(e) =>
                    setOverrideDraft({ ...overrideDraft, published: e.target.checked })
                  }
                  className="accent-[#16a34a]"
                />
                <span>Published</span>
              </label>
            </div>

            {/* Structured FAQ Editor */}
            <div className="pt-3 border-t border-[#e2e8f0] space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-[#0f172a]">
                  FAQPage Schema Questions ({overrideDraft.faqs.length})
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setOverrideDraft({
                      ...overrideDraft,
                      faqs: [...overrideDraft.faqs, { question: '', answer: '' }],
                    })
                  }
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-semibold text-[#0f172a] hover:bg-white"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add FAQ</span>
                </button>
              </div>
              {overrideDraft.faqs.map((faq, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-lg bg-[#f8fafc] border border-[#e2e8f0] space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={faq.question}
                      onChange={(e) => {
                        const next = [...overrideDraft.faqs];
                        next[idx] = { ...next[idx], question: e.target.value };
                        setOverrideDraft({ ...overrideDraft, faqs: next });
                      }}
                      placeholder="Question..."
                      className="flex-1 h-8 px-2.5 rounded border border-[#cbd5e1] bg-white font-semibold"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setOverrideDraft({
                          ...overrideDraft,
                          faqs: overrideDraft.faqs.filter((_, i) => i !== idx),
                        })
                      }
                      className="h-8 px-2 rounded border border-[#fecaca] text-[#dc2626]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={faq.answer}
                    onChange={(e) => {
                      const next = [...overrideDraft.faqs];
                      next[idx] = { ...next[idx], answer: e.target.value };
                      setOverrideDraft({ ...overrideDraft, faqs: next });
                    }}
                    placeholder="Concise, helpful factual answer..."
                    className="w-full p-2 rounded border border-[#cbd5e1] bg-white"
                  />
                </div>
              ))}
            </div>
          </form>
        </div>
      )}

      {/* SUB-TAB 3: REDIRECT MANAGER */}
      {subTab === 'redirects' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateRedirect}
            className="bg-white p-5 rounded-xl border border-[#e2e8f0] grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs"
          >
            <div className="sm:col-span-4">
              <label className="block font-semibold text-[#475569] mb-1">Source Path</label>
              <input
                type="text"
                required
                value={redirectSource}
                onChange={(e) => setRedirectSource(e.target.value)}
                placeholder="/old-cafe-slug"
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block font-semibold text-[#475569] mb-1">Target Path</label>
              <input
                type="text"
                required
                value={redirectTarget}
                onChange={(e) => setRedirectTarget(e.target.value)}
                placeholder="/cafes-in-jalahalli"
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-[#475569] mb-1">HTTP Code</label>
              <select
                value={redirectStatus}
                onChange={(e) => setRedirectStatus(Number(e.target.value) === 302 ? 302 : 301)}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
              >
                <option value={301}>301 Permanent</option>
                <option value={302}>302 Temporary</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={savingRedirect}
                className="w-full h-10 px-4 rounded-lg bg-[#0f172a] text-white font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{savingRedirect ? 'Adding...' : 'Add Redirect'}</span>
              </button>
            </div>
          </form>

          <div className="bg-white rounded-xl border border-[#e2e8f0] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#e2e8f0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0f172a]">
                Active 301 / 302 Redirect Rules
              </h3>
              <span className="text-[11px] text-[#64748b]">
                Note: `/locations` → `/discover` &amp; `/locations/:slug` → `/cafe/:slug` are also
                enforced in server middleware.
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[#475569]">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Source</th>
                    <th className="py-2.5 px-4 font-semibold">Target</th>
                    <th className="py-2.5 px-4 font-semibold">Code</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Hits</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9]">
                  {(overview?.redirects || []).map((r) => (
                    <tr key={r.id} className="hover:bg-[#f8fafc]">
                      <td className="py-2.5 px-4 font-mono-data text-[#0f172a]">{r.source_path}</td>
                      <td className="py-2.5 px-4 font-mono-data text-[#1b4d3e]">{r.target_path}</td>
                      <td className="py-2.5 px-4 font-mono-data font-semibold">{r.status_code}</td>
                      <td className="py-2.5 px-4 font-mono-data tabular-nums text-right">
                        {r.hit_count}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteRedirect(r.id)}
                          aria-label={`Delete redirect ${r.source_path}`}
                          className="inline-flex items-center justify-center h-7 px-2 rounded border border-[#fecaca] text-[#dc2626] hover:bg-[#fef2f2]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: KEYWORD STRATEGY MATRIX */}
      {subTab === 'keywords' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSaveKeyword}
            className="bg-white p-5 rounded-xl border border-[#e2e8f0] space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0f172a]">
                {editingKeywordId ? 'Update Keyword Mapping' : 'Add Keyword → Page Mapping'}
              </h3>
              {editingKeywordId && (
                <button
                  type="button"
                  onClick={resetKeywordForm}
                  className="text-xs font-semibold text-[#64748b] hover:text-[#0f172a]"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-3">
                <label className="block font-semibold text-[#475569] mb-1">Search Keyword</label>
                <input
                  type="text"
                  required
                  value={kwText}
                  onChange={(e) => setKwText(e.target.value)}
                  placeholder="e.g. cafes in jalahalli"
                  className="w-full h-9 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block font-semibold text-[#475569] mb-1">Intent Group</label>
                <select
                  value={kwGroup}
                  onChange={(e) => setKwGroup(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                >
                  {INTENT_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block font-semibold text-[#475569] mb-1">Target URL Path</label>
                <input
                  type="text"
                  required
                  value={kwTargetPath}
                  onChange={(e) => setKwTargetPath(e.target.value)}
                  placeholder="/cafes-in-jalahalli"
                  className="w-full h-9 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
                />
              </div>
              <div className="sm:col-span-1">
                <label className="block font-semibold text-[#475569] mb-1">Clicks</label>
                <input
                  type="number"
                  value={kwClicks}
                  onChange={(e) => setKwClicks(e.target.value)}
                  placeholder="GSC"
                  className="w-full h-9 px-2 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
                />
              </div>
              <div className="sm:col-span-1">
                <label className="block font-semibold text-[#475569] mb-1">Impr.</label>
                <input
                  type="number"
                  value={kwImpressions}
                  onChange={(e) => setKwImpressions(e.target.value)}
                  placeholder="GSC"
                  className="w-full h-9 px-2 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
                />
              </div>
              <div className="sm:col-span-1">
                <label className="block font-semibold text-[#475569] mb-1">Pos.</label>
                <input
                  type="number"
                  step="0.1"
                  value={kwPosition}
                  onChange={(e) => setKwPosition(e.target.value)}
                  placeholder="Avg"
                  className="w-full h-9 px-2 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-end">
              <div className="flex-1 w-full">
                <label className="block font-semibold text-[#475569] mb-1">Notes</label>
                <input
                  type="text"
                  value={kwNotes}
                  onChange={(e) => setKwNotes(e.target.value)}
                  placeholder="Optimization focus or Search Console observation..."
                  className="w-full h-9 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
              <button
                type="submit"
                disabled={savingKeyword}
                className="h-9 px-4 rounded-lg bg-[#0f172a] text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingKeyword ? 'Saving...' : editingKeywordId ? 'Update Keyword' : 'Add Mapping'}</span>
              </button>
            </div>
          </form>

          <div className="bg-white rounded-xl border border-[#e2e8f0] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#e2e8f0] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {[
                  { id: 'all', label: 'All Groups' },
                  { id: 'Group A', label: 'Group A · High Intent' },
                  { id: 'Group B', label: 'Group B · Localities' },
                  { id: 'Group C', label: 'Group C · Categories' },
                  { id: 'Group D', label: 'Group D · Budget' },
                  { id: 'Group E', label: 'Group E · Work/Study' },
                ].map((grp) => (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => setKeywordGroupFilter(grp.id)}
                    className={`h-8 px-2.5 rounded-lg border font-semibold ${
                      keywordGroupFilter === grp.id
                        ? 'bg-[#0f172a] border-[#0f172a] text-white'
                        : 'bg-[#f8fafc] border-[#cbd5e1] text-[#475569]'
                    }`}
                  >
                    {grp.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={keywordQuery}
                onChange={(e) => setKeywordQuery(e.target.value)}
                placeholder="Search keyword or target path..."
                className="h-8 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] text-xs w-full sm:w-64"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[#475569]">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Keyword</th>
                    <th className="py-2.5 px-4 font-semibold">Intent Group</th>
                    <th className="py-2.5 px-4 font-semibold">Target Page</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Clicks</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Impr.</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Pos.</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9]">
                  {filteredKeywords.map((kw) => (
                    <tr key={kw.id} className="hover:bg-[#f8fafc]">
                      <td className="py-2.5 px-4 font-semibold text-[#0f172a]">
                        <p>{kw.keyword}</p>
                        {kw.notes && <p className="text-[11px] font-normal text-[#64748b]">{kw.notes}</p>}
                      </td>
                      <td className="py-2.5 px-4 text-[#475569] whitespace-nowrap">
                        {kw.intent_group}
                      </td>
                      <td className="py-2.5 px-4 font-mono-data whitespace-nowrap">
                        <a
                          href={safeLinkHref(kw.target_path) || '/'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#b45309] hover:underline inline-flex items-center gap-1"
                        >
                          <span>{kw.target_path}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </td>
                      <td className="py-2.5 px-4 font-mono-data tabular-nums text-right">
                        {kw.gsc_clicks ?? '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono-data tabular-nums text-right">
                        {kw.gsc_impressions ?? '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono-data tabular-nums text-right">
                        {kw.gsc_position ?? '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingKeywordId(kw.id);
                            setKwText(kw.keyword);
                            setKwGroup(kw.intent_group);
                            setKwTargetPath(kw.target_path);
                            setKwNotes(kw.notes || '');
                            setKwClicks(kw.gsc_clicks !== null ? String(kw.gsc_clicks) : '');
                            setKwImpressions(
                              kw.gsc_impressions !== null ? String(kw.gsc_impressions) : ''
                            );
                            setKwPosition(kw.gsc_position !== null ? String(kw.gsc_position) : '');
                          }}
                          className="h-7 px-2 rounded border border-[#cbd5e1] text-[#0f172a] font-semibold hover:bg-white"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteKeyword(kw.id)}
                          aria-label={`Delete ${kw.keyword}`}
                          className="h-7 px-2 rounded border border-[#fecaca] text-[#dc2626] hover:bg-[#fef2f2]"
                        >
                          <Trash2 className="w-3 h-3 inline" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 5: GLOBAL DEFAULTS & GOOGLE SEARCH CONSOLE */}
      {subTab === 'global' && (
        <form onSubmit={handleSaveSeo} className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-6 rounded-xl border border-[#e2e8f0] bg-white space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#0f172a]">
                  Homepage &amp; Directory Metadata
                </h3>
                <button
                  type="submit"
                  disabled={savingSeo}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#0f172a] text-white font-semibold"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingSeo ? 'Saving...' : 'Save Settings'}</span>
                </button>
              </div>
              <div>
                <label className="block font-semibold text-[#475569] mb-1">Home Page Title</label>
                <input
                  type="text"
                  value={seoForm.seo_home_title}
                  onChange={(e) => setSeoForm({ ...seoForm, seo_home_title: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#475569] mb-1">
                  Home Meta Description
                </label>
                <textarea
                  rows={2}
                  value={seoForm.seo_home_description}
                  onChange={(e) =>
                    setSeoForm({ ...seoForm, seo_home_description: e.target.value })
                  }
                  className="w-full p-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#475569] mb-1">
                  Discover Directory Title (/discover)
                </label>
                <input
                  type="text"
                  value={seoForm.seo_locations_title}
                  onChange={(e) =>
                    setSeoForm({ ...seoForm, seo_locations_title: e.target.value })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#475569] mb-1">
                  Discover Directory Meta Description
                </label>
                <textarea
                  rows={2}
                  value={seoForm.seo_locations_description}
                  onChange={(e) =>
                    setSeoForm({ ...seoForm, seo_locations_description: e.target.value })
                  }
                  className="w-full p-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
            </div>

            <div className="p-6 rounded-xl border border-[#e2e8f0] bg-white space-y-4 text-xs">
              <h3 className="text-sm font-semibold text-[#0f172a]">
                Verification, Social Image &amp; Crawling
              </h3>
              <div>
                <label className="block font-semibold text-[#475569] mb-1">About Page Title</label>
                <input
                  type="text"
                  value={seoForm.seo_about_title}
                  onChange={(e) => setSeoForm({ ...seoForm, seo_about_title: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#475569] mb-1">Contact Page Title</label>
                <input
                  type="text"
                  value={seoForm.seo_contact_title}
                  onChange={(e) => setSeoForm({ ...seoForm, seo_contact_title: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#475569] mb-1">
                  Default Social Share Image (og:image)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={seoForm.seo_og_image}
                    onChange={(e) => setSeoForm({ ...seoForm, seo_og_image: e.target.value })}
                    className="flex-1 h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
                  />
                  <button
                    type="button"
                    onClick={() => setOgPickerOpen(true)}
                    className="inline-flex items-center gap-1 h-10 px-3 rounded-lg border border-[#cbd5e1] font-semibold"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Pick</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#475569] mb-1">
                  Google Search Console Verification Token
                </label>
                <input
                  type="text"
                  value={seoForm.google_site_verification || ''}
                  onChange={(e) =>
                    setSeoForm({ ...seoForm, google_site_verification: e.target.value })
                  }
                  placeholder="Paste content value from Google Search Console HTML tag"
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] font-mono-data"
                />
                <p className="text-[11px] text-[#64748b] mt-1">
                  Injected automatically into server-rendered HTML and client &lt;head&gt;.
                </p>
              </div>

              <div className="pt-2 border-t border-[#f1f5f9]">
                <label className="inline-flex items-center gap-2 font-semibold text-[#0f172a] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={seoForm.seo_allow_indexing}
                    onChange={(e) =>
                      setSeoForm({ ...seoForm, seo_allow_indexing: e.target.checked })
                    }
                    className="accent-[#16a34a]"
                  />
                  <span>Allow search engines to index public pages (robots.txt)</span>
                </label>
              </div>
            </div>
          </div>

          <div className="p-5 rounded-xl border border-[#e2e8f0] bg-white space-y-2 text-xs text-[#475569]">
            <h4 className="text-sm font-semibold text-[#0f172a]">
              Google Search Console &amp; Sitemap Verification Checklist
            </h4>
            <ol className="list-decimal list-inside space-y-1">
              <li>
                Open Google Search Console and add your domain property (or URL prefix{' '}
                <code className="font-mono-data text-[#0f172a]">https://cafedesk.space</code>).
              </li>
              <li>
                Choose HTML Tag verification, copy the{' '}
                <code className="font-mono-data text-[#0f172a]">content</code> token above, click{' '}
                <strong>Save Settings</strong>, and click Verify in GSC.
              </li>
              <li>
                Submit <code className="font-mono-data text-[#0f172a]">/sitemap.xml</code> in
                Search Console &rarr; Sitemaps and request indexing on <code className="font-mono-data">/</code>,{' '}
                <code className="font-mono-data">/cafes-in-bengaluru</code>, and priority North
                Bengaluru locality pages once populated.
              </li>
            </ol>
          </div>
        </form>
      )}

      <MediaPickerModal
        open={ogPickerOpen}
        onClose={() => setOgPickerOpen(false)}
        media={media}
        csrfToken={csrfToken}
        onMediaUploaded={onMediaUploaded}
        defaultCategory="Brand Assets"
        title="Choose Default Social Sharing Image"
        onSelect={(url) => setSeoForm({ ...seoForm, seo_og_image: url })}
      />
    </div>
  );
}
