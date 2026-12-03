import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import { resolveViewerAccessContext } from './accessControl.ts';
import { resolveUserFromRequest } from './auth.ts';
import {
  createSeoRedirectInDb,
  deleteSeoKeywordFromDb,
  deleteSeoOverrideFromDb,
  deleteSeoRedirectFromDb,
  getActiveSeoRedirectFromDb,
  getSiteSettingsFromDb,
  incrementRedirectHitInDb,
  listSeoRedirectsFromDb,
  normalizeSeoPath,
  recordActivity,
  upsertSeoKeywordInDb,
  upsertSeoOverrideInDb,
} from './db.ts';
import {
  generateRobotsTxt,
  generateSitemapXml,
  listSeoOverviewData,
  resolveDynamicSeoPagePayload,
} from './seoEngine.ts';

function cleanStr(val: unknown, maxLen = 500): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function getBaseUrlForRequest(req: Request): string {
  const raw = process.env.APP_URL || `${req.protocol}://${req.get('host') || 'cafedesk.space'}`;
  return raw.replace(/\/+$/, '');
}

function isSafeRedirectTarget(target: string): boolean {
  if (!target) return false;
  if (target.startsWith('//')) return false;
  if (target.startsWith('/')) return true;
  return /^https?:\/\//i.test(target);
}

export function registerSeoRoutes(
  app: Express,
  requireAdminAuth: RequestHandler
): void {
  // 1. Canonical 301 Redirect Middleware (runs before Vite/SPA handlers)
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const p = req.path || '/';
    if (
      p.startsWith('/api/') ||
      p.startsWith('/uploads/') ||
      p.startsWith('/src/') ||
      p.startsWith('/assets/') ||
      p.startsWith('/@') ||
      p.startsWith('/node_modules/') ||
      p === '/robots.txt' ||
      p === '/sitemap.xml'
    ) {
      next();
      return;
    }

    const clean = normalizeSeoPath(p);
    // Canonicalize duplicate /locations -> /discover and /locations/:slug -> /cafe/:slug
    if (clean === '/locations') {
      const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      res.redirect(301, `/discover${qs}`);
      return;
    }
    if (clean.startsWith('/locations/')) {
      const rest = clean.slice('/locations/'.length);
      if (rest && !rest.includes('/')) {
        res.redirect(301, `/cafe/${encodeURIComponent(decodeURIComponent(rest))}`);
        return;
      }
    }

    const redirectRule = getActiveSeoRedirectFromDb(clean);
    if (redirectRule && isSafeRedirectTarget(redirectRule.target_path)) {
      const targetClean = normalizeSeoPath(redirectRule.target_path);
      if (targetClean !== clean) {
        incrementRedirectHitInDb(redirectRule.id);
        res.redirect(redirectRule.status_code === 302 ? 302 : 301, redirectRule.target_path);
        return;
      }
    }

    next();
  });

  // 2. robots.txt & sitemap.xml
  app.get('/robots.txt', (req: Request, res: Response) => {
    const baseUrl = getBaseUrlForRequest(req);
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    res.type('text/plain').send(generateRobotsTxt(baseUrl));
  });

  app.get('/sitemap.xml', (req: Request, res: Response) => {
    const baseUrl = getBaseUrlForRequest(req);
    res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
    res.type('application/xml').send(generateSitemapXml(baseUrl));
  });

  // 3. Public Dynamic SEO Landing Page Resolver
  app.get('/api/seo/page', (req: Request, res: Response) => {
    const requestedPath = cleanStr(req.query.path, 220);
    if (!requestedPath) {
      res.status(400).json({ error: 'Query parameter "path" is required.' });
      return;
    }

    const settings = getSiteSettingsFromDb();
    const user = resolveUserFromRequest(req, res);
    const viewer = resolveViewerAccessContext({ userId: user?.id ?? null, isAdmin: false });
    const resolved = resolveDynamicSeoPagePayload(requestedPath, viewer, settings);
    if (!resolved) {
      res.status(404).json({ error: 'SEO landing page not found.' });
      return;
    }
    res.json(resolved);
  });

  // 4. Admin SEO Control Centre APIs
  app.get('/api/admin/seo/overview', requireAdminAuth, (req: Request, res: Response) => {
    const baseUrl = getBaseUrlForRequest(req);
    const overview = listSeoOverviewData(baseUrl);
    const redirects = listSeoRedirectsFromDb();
    res.json({
      ...overview,
      redirects,
    });
  });

  app.put('/api/admin/seo/overrides', requireAdminAuth, (req: Request, res: Response) => {
    const rawPath = cleanStr(req.body?.path, 200);
    if (!rawPath || !rawPath.startsWith('/')) {
      res.status(400).json({ error: 'Valid path starting with / is required.' });
      return;
    }
    const robotsRaw = cleanStr(req.body?.robots_directive, 40);
    const robotsDirective =
      robotsRaw === 'noindex,follow' || robotsRaw === 'noindex,nofollow'
        ? robotsRaw
        : 'index,follow';
    const pageTypeRaw = cleanStr(req.body?.page_type, 20);
    const pageType =
      pageTypeRaw === 'intent' ||
      pageTypeRaw === 'locality' ||
      pageTypeRaw === 'combo' ||
      pageTypeRaw === 'cafe' ||
      pageTypeRaw === 'guide'
        ? pageTypeRaw
        : 'static';

    const faqsInput = Array.isArray(req.body?.faqs)
      ? req.body.faqs
          .filter(
            (f: unknown): f is { question: unknown; answer: unknown } =>
              Boolean(f && typeof f === 'object')
          )
          .map((f: { question: unknown; answer: unknown }) => ({
            question: cleanStr(f.question, 240),
            answer: cleanStr(f.answer, 800),
          }))
          .filter((f: { question: string; answer: string }) => f.question && f.answer)
      : [];

    const saved = upsertSeoOverrideInDb({
      path: rawPath,
      page_type: pageType,
      seo_title: cleanStr(req.body?.seo_title, 180),
      meta_description: cleanStr(req.body?.meta_description, 320),
      canonical_url: cleanStr(req.body?.canonical_url, 240),
      robots_directive: robotsDirective,
      h1_override: cleanStr(req.body?.h1_override, 180),
      intro_copy: cleanStr(req.body?.intro_copy, 1200),
      faqs: faqsInput,
      include_in_sitemap: req.body?.include_in_sitemap !== false,
      target_keyword: cleanStr(req.body?.target_keyword, 160),
      search_intent_group: cleanStr(req.body?.search_intent_group, 80),
      published: req.body?.published !== false,
    });

    recordActivity('admin', 'seo_override_updated', saved.path, '', saved.seo_title || 'override saved');
    res.json({ override: saved });
  });

  app.delete('/api/admin/seo/overrides', requireAdminAuth, (req: Request, res: Response) => {
    const rawPath = cleanStr(req.query.path, 200);
    if (!rawPath) {
      res.status(400).json({ error: 'Path query parameter is required.' });
      return;
    }
    const deleted = deleteSeoOverrideFromDb(rawPath);
    res.json({ ok: deleted });
  });

  app.post('/api/admin/seo/redirects', requireAdminAuth, (req: Request, res: Response) => {
    const sourcePath = normalizeSeoPath(cleanStr(req.body?.source_path, 220));
    const targetPath = cleanStr(req.body?.target_path, 240);
    if (!sourcePath || sourcePath === '/' || !targetPath) {
      res.status(400).json({ error: 'Non-root source_path and target_path are required.' });
      return;
    }
    if (!isSafeRedirectTarget(targetPath)) {
      res.status(400).json({ error: 'Target path must start with / or https://.' });
      return;
    }
    if (normalizeSeoPath(targetPath) === sourcePath) {
      res.status(400).json({ error: 'Redirect source and target cannot be identical.' });
      return;
    }
    const statusCode = Number(req.body?.status_code) === 302 ? 302 : 301;
    const redirect = createSeoRedirectInDb({
      source_path: sourcePath,
      target_path: targetPath,
      status_code: statusCode,
      active: req.body?.active !== false,
    });
    recordActivity('admin', 'seo_redirect_saved', sourcePath, '', `${statusCode} -> ${targetPath}`);
    res.status(201).json({ redirect });
  });

  app.delete('/api/admin/seo/redirects/:id', requireAdminAuth, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'Valid redirect id is required.' });
      return;
    }
    const deleted = deleteSeoRedirectFromDb(id);
    res.json({ ok: deleted });
  });

  app.post('/api/admin/seo/keywords', requireAdminAuth, (req: Request, res: Response) => {
    const keyword = cleanStr(req.body?.keyword, 180);
    const targetPath = normalizeSeoPath(cleanStr(req.body?.target_path, 200));
    if (!keyword || !targetPath) {
      res.status(400).json({ error: 'Keyword and target_path are required.' });
      return;
    }
    const saved = upsertSeoKeywordInDb({
      keyword,
      intent_group: cleanStr(req.body?.intent_group, 80) || 'Group A · High Intent',
      target_path: targetPath,
      notes: cleanStr(req.body?.notes, 300),
      gsc_clicks:
        req.body?.gsc_clicks !== undefined && req.body?.gsc_clicks !== null && req.body?.gsc_clicks !== ''
          ? Number(req.body.gsc_clicks)
          : null,
      gsc_impressions:
        req.body?.gsc_impressions !== undefined && req.body?.gsc_impressions !== null && req.body?.gsc_impressions !== ''
          ? Number(req.body.gsc_impressions)
          : null,
      gsc_position:
        req.body?.gsc_position !== undefined && req.body?.gsc_position !== null && req.body?.gsc_position !== ''
          ? Number(req.body.gsc_position)
          : null,
    });
    res.status(201).json({ keyword: saved });
  });

  app.put('/api/admin/seo/keywords/:id', requireAdminAuth, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const keyword = cleanStr(req.body?.keyword, 180);
    const targetPath = normalizeSeoPath(cleanStr(req.body?.target_path, 200));
    if (!Number.isFinite(id) || id <= 0 || !keyword || !targetPath) {
      res.status(400).json({ error: 'Valid id, keyword, and target_path are required.' });
      return;
    }
    const saved = upsertSeoKeywordInDb({
      id,
      keyword,
      intent_group: cleanStr(req.body?.intent_group, 80) || 'Group A · High Intent',
      target_path: targetPath,
      notes: cleanStr(req.body?.notes, 300),
      gsc_clicks:
        req.body?.gsc_clicks !== undefined && req.body?.gsc_clicks !== null && req.body?.gsc_clicks !== ''
          ? Number(req.body.gsc_clicks)
          : null,
      gsc_impressions:
        req.body?.gsc_impressions !== undefined && req.body?.gsc_impressions !== null && req.body?.gsc_impressions !== ''
          ? Number(req.body.gsc_impressions)
          : null,
      gsc_position:
        req.body?.gsc_position !== undefined && req.body?.gsc_position !== null && req.body?.gsc_position !== ''
          ? Number(req.body.gsc_position)
          : null,
    });
    res.json({ keyword: saved });
  });

  app.delete('/api/admin/seo/keywords/:id', requireAdminAuth, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'Valid keyword id is required.' });
      return;
    }
    const deleted = deleteSeoKeywordFromDb(id);
    res.json({ ok: deleted });
  });
}
