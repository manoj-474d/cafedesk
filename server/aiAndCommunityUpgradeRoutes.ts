import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { resolveViewerAccessContext, sanitizeCafeForAccess } from './accessControl.ts';
import {
  SESSION_COOKIE_NAME,
  checkRateLimit,
  getClientIp,
  parseCookies,
  recordRateAttempt,
  requireAdminAuth,
  resolveUserOrSupabaseFromRequest,
  sha256,
} from './auth.ts';
import {
  getDb,
  getSiteSettingsFromDb,
  listLocationsFromDb,
  recordActivity,
} from './db.ts';
import type {
  CafeOfTheWeekConfig,
  CrowdLevel,
  LocationItem,
  ReferralPolicyConfig,
} from '../src/types/cms.ts';

function cleanStr(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanProse(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function hasValidAdminSession(req: Request): boolean {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return false;
  const row = getDb()
    .prepare('SELECT id, expires_at FROM sessions WHERE token_hash = ?')
    .get(sha256(rawToken)) as { id: number; expires_at: number } | undefined;
  return Boolean(row && row.expires_at >= Date.now());
}

function resolveCafeRef(slugOrIdRaw: string): {
  cafeId: string;
  cafeKey: string;
  cafeName: string;
} {
  const key = cleanStr(decodeURIComponent(slugOrIdRaw || ''), 160);
  const db = getDb();
  const row = db
    .prepare('SELECT id, slug, name FROM cafes WHERE slug = ? OR id = ? LIMIT 1')
    .get(key, key) as { id: string; slug: string | null; name: string } | undefined;
  if (row) {
    return {
      cafeId: String(row.id),
      cafeKey: String(row.slug || row.id),
      cafeName: String(row.name),
    };
  }
  return {
    cafeId: '',
    cafeKey: key,
    cafeName: key.startsWith('google:') ? 'Bengaluru Cafe' : key.replace(/-/g, ' '),
  };
}

function scoreCafeForQuestion(cafe: LocationItem, questionLower: string): number {
  let score = 0;
  const area = cafe.area.toLowerCase();
  const name = cafe.name.toLowerCase();
  const items = cafe.popular_items.join(' ').toLowerCase();
  const bestFor = cafe.best_for.join(' ').toLowerCase();
  const facilities = cafe.facilities.join(' ').toLowerCase();
  const desc = `${cafe.description || ''} ${cafe.verdict || ''}`.toLowerCase();

  const tokens = questionLower
    .replace(/[^a-z0-9\s₹]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !['find', 'cafe', 'cafes', 'near', 'with', 'and', 'for', 'the', 'can', 'where', 'suggest', 'under', 'below'].includes(w));

  for (const tok of tokens) {
    if (area.includes(tok)) score += 35;
    if (name.includes(tok)) score += 28;
    if (items.includes(tok)) score += 22;
    if (facilities.includes(tok) || bestFor.includes(tok)) score += 16;
    if (desc.includes(tok)) score += 10;
  }

  const budgetMatch = questionLower.match(/(?:under|below|within|max|<=)\s*₹?\s*(\d{2,4})/);
  if (budgetMatch) {
    const cap = Number(budgetMatch[1]);
    if (cafe.avg_cost_per_person !== null && cafe.avg_cost_per_person <= cap) {
      score += 30;
    } else if (cafe.avg_cost_per_person !== null && cafe.avg_cost_per_person > cap) {
      score -= 18;
    }
  }

  if (/\bwifi|wi-fi|internet\b/.test(questionLower) && cafe.wifi_available === 'yes') score += 22;
  if (/\bplug|socket|charging|charge|power\b/.test(questionLower) && cafe.charging_sockets === 'yes') score += 22;
  if (/\bstudy|exam|reading|quiet\b/.test(questionLower)) {
    if (cafe.suitable_for_studying === 'yes') score += 24;
    if (cafe.noise_level !== null && cafe.noise_level <= 2) score += 16;
  }
  if (/\bwork|laptop|remote|coding|meeting|team\b/.test(questionLower)) {
    if (cafe.suitable_for_working === 'yes' || cafe.laptop_friendly) score += 22;
  }
  if (/\bcheap|affordable|budget|pocket\b/.test(questionLower)) {
    if (cafe.avg_cost_per_person !== null && cafe.avg_cost_per_person <= 220) score += 24;
  }

  if (cafe.verified) score += 8;
  if (cafe.rating) score += Math.min(8, cafe.rating);
  return score;
}

function makeFriendlyReferralCode(userId: string, name: string): string {
  const prefix = cleanStr(name, 20)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4) || 'CAFE';
  const digest = crypto
    .createHash('sha256')
    .update(`cd-ref:${userId}:${Date.now()}:${Math.random()}`)
    .digest('hex')
    .slice(0, 5)
    .toUpperCase();
  return `${prefix}${digest}`;
}

function getOrCreateUserReferralCode(userId: string, name: string): string {
  const db = getDb();
  const existing = db
    .prepare('SELECT referral_code FROM user_referrals WHERE user_id = ?')
    .get(userId) as { referral_code: string } | undefined;
  if (existing?.referral_code) return existing.referral_code;

  const now = Date.now();
  for (let i = 0; i < 4; i++) {
    const code = makeFriendlyReferralCode(userId, name);
    try {
      db.prepare('INSERT INTO user_referrals (user_id, referral_code, created_at) VALUES (?, ?, ?)').run(
        userId,
        code,
        now
      );
      return code;
    } catch {
      // retry on collision
    }
  }
  const fallback = `CD${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  db.prepare(
    'INSERT OR IGNORE INTO user_referrals (user_id, referral_code, created_at) VALUES (?, ?, ?)'
  ).run(userId, fallback, now);
  return fallback;
}

export function registerAiAndCommunityUpgradeRoutes(app: Express): void {
  // 1. Ask CafeDesk — Strictly Grounded Gemini Cafe Assistant
  app.post('/api/ask-cafedesk', async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const limit = checkRateLimit(`ask-ai:${ip}`, 15, 10 * 60 * 1000);
    if (!limit.allowed) {
      res.status(429).json({ error: 'Too many AI requests right now. Please wait a few minutes.' });
      return;
    }
    recordRateAttempt(`ask-ai:${ip}`, 10 * 60 * 1000);

    const question = cleanStr(req.body?.question, 400);
    if (question.length < 3) {
      res.status(400).json({ error: 'Please enter a cafe question (at least 3 characters).' });
      return;
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'Ask CafeDesk AI is temporarily unavailable because GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const settings = getSiteSettingsFromDb();
    const isAdmin = hasValidAdminSession(req);
    const caller = isAdmin ? null : await resolveUserOrSupabaseFromRequest(req, res);
    const viewer = resolveViewerAccessContext({ userId: caller?.id ?? null, isAdmin });

    const allCafes = listLocationsFromDb(false);
    const qLower = question.toLowerCase();
    const ranked = [...allCafes]
      .map((cafe) => ({ cafe, score: scoreCafeForQuestion(cafe, qLower) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 18)
      .map((x) => x.cafe);

    const groundingContext = ranked.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      area: c.area,
      price_range: c.price_range || (c.avg_cost_per_person ? `~₹${c.avg_cost_per_person}` : 'Not listed'),
      avg_cost_per_person: c.avg_cost_per_person,
      wifi_available: c.wifi_available,
      wifi_mbps: c.wifi_mbps,
      charging_sockets: c.charging_sockets,
      suitable_for_studying: c.suitable_for_studying,
      suitable_for_working: c.suitable_for_working,
      laptop_friendly: c.laptop_friendly,
      noise_level: c.noise_level,
      popular_items: c.popular_items.slice(0, 6),
      facilities: c.facilities.slice(0, 6),
      best_for: c.best_for,
      verdict: c.verdict,
    }));

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const requestPayload = {
        model: 'gemini-4-hydrogen',
        contents: `User question: "${question}"\n\nAvailable Bengaluru cafes database records:\n${JSON.stringify(groundingContext)}`,
        config: {
          systemInstruction:
            'You are Ask CafeDesk, a concise Bengaluru cafe discovery assistant. STRICT RULES: (1) Only recommend cafes present in the JSON list provided. (2) Never invent cafe names, prices, Wi-Fi speeds, menu items, sockets, or availability. (3) If no cafe matches every constraint exactly, state that clearly and suggest the closest real options from the JSON list. (4) Keep the answer mobile-friendly and under 90 words.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: { type: Type.STRING },
              matchedIds: { type: Type.ARRAY, items: { type: Type.STRING } },
              followUpTips: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['answer', 'matchedIds'],
          },
        },
      };

      let response;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await ai.models.generateContent(requestPayload);
          break;
        } catch (attemptErr) {
          const msg = String(attemptErr);
          if (attempt === 0 && (msg.includes('503') || msg.includes('429') || msg.includes('UNAVAILABLE'))) {
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }
          throw attemptErr;
        }
      }

      const rawText = response?.text || '{}';
      const parsed = JSON.parse(rawText) as {
        answer?: string;
        matchedIds?: string[];
        followUpTips?: string[];
      };

      const cafeById = new Map(allCafes.map((c) => [c.id, c]));
      const picked = (Array.isArray(parsed.matchedIds) ? parsed.matchedIds : [])
        .map((id) => cafeById.get(String(id)))
        .filter((c): c is LocationItem => Boolean(c))
        .slice(0, 6);

      const sanitized = (picked.length > 0 ? picked : ranked.slice(0, 3)).map((c) =>
        sanitizeCafeForAccess(c, viewer, settings)
      );

      res.json({
        answer: cleanStr(parsed.answer, 900) || 'Here are matching cafes from our Bengaluru directory.',
        followUpTips: Array.isArray(parsed.followUpTips)
          ? parsed.followUpTips.slice(0, 3).map((t) => cleanStr(t, 80)).filter(Boolean)
          : [],
        cafes: sanitized,
        groundedCount: allCafes.length,
      });
    } catch (err) {
      console.error('Ask CafeDesk Gemini error:', err);
      res.status(502).json({
        error: 'Ask CafeDesk AI could not process your request right now. Please try again in a moment.',
      });
    }
  });

  // 2. Live User-Reported Crowd Indicator (GET public, POST authenticated)
  app.get('/api/cafes/:slug/crowd', (req: Request, res: Response) => {
    const target = resolveCafeRef(req.params.slug);
    const db = getDb();
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const rows = db
      .prepare(
        `SELECT id, crowd_level, note, reporter_name, created_at
         FROM user_crowd_reports
         WHERE cafe_key = ?
         ORDER BY created_at DESC
         LIMIT 25`
      )
      .all(target.cafeKey) as Array<{
      id: number;
      crowd_level: CrowdLevel;
      note: string;
      reporter_name: string;
      created_at: number;
    }>;

    const breakdown: Record<CrowdLevel, number> = { quiet: 0, moderate: 0, crowded: 0 };
    let recentCount = 0;
    for (const r of rows) {
      if (r.created_at >= cutoff && (r.crowd_level === 'quiet' || r.crowd_level === 'moderate' || r.crowd_level === 'crowded')) {
        breakdown[r.crowd_level] += 1;
        recentCount += 1;
      }
    }

    const latest = rows[0] || null;
    res.json({
      cafe_key: target.cafeKey,
      current_level: latest ? latest.crowd_level : null,
      last_updated_at: latest ? Number(latest.created_at) : null,
      report_count_24h: recentCount,
      breakdown,
      recent_reports: rows.slice(0, 5),
      disclaimer: 'User-reported status (not live sensor data)',
    });
  });

  app.post('/api/cafes/:slug/crowd', async (req: Request, res: Response) => {
    const user = await resolveUserOrSupabaseFromRequest(req, res);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to report current cafe crowd.' });
      return;
    }

    const target = resolveCafeRef(req.params.slug);
    const levelRaw = cleanStr(req.body?.crowdLevel || req.body?.crowd_level, 20);
    if (levelRaw !== 'quiet' && levelRaw !== 'moderate' && levelRaw !== 'crowded') {
      res.status(400).json({ error: 'Select Quiet, Moderately Busy, or Crowded.' });
      return;
    }

    const db = getDb();
    const now = Date.now();
    const recentSameCafe = db
      .prepare(
        'SELECT id, created_at FROM user_crowd_reports WHERE user_id = ? AND cafe_key = ? AND created_at > ? LIMIT 1'
      )
      .get(String(user.id), target.cafeKey, now - 30 * 60 * 1000) as { id: number } | undefined;

    if (recentSameCafe) {
      res.status(429).json({
        error: 'You already updated crowd status for this cafe recently. Please wait 30 minutes.',
      });
      return;
    }

    const note = cleanStr(req.body?.note, 140);
    const reporterName = cleanStr(user.name.split(/\s+/)[0], 40) || 'Cafe Explorer';
    const ins = db
      .prepare(
        `INSERT INTO user_crowd_reports (cafe_key, cafe_id, cafe_name, user_id, reporter_name, crowd_level, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        target.cafeKey,
        target.cafeId,
        target.cafeName,
        String(user.id),
        reporterName,
        levelRaw,
        note,
        now
      );

    // Anti-spam reward cap: max 3 crowd updates/day
    const todayReports = Number(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM user_points_ledger WHERE user_id = ? AND reference_type = 'crowd_report' AND created_at > ?"
          )
          .get(user.id, now - 24 * 60 * 60 * 1000) as { cnt: number }
      ).cnt || 0
    );
    let pointsAwarded = 0;
    if (todayReports < 3) {
      pointsAwarded = 5;
      db.prepare(
        `INSERT INTO user_points_ledger (user_id, points, reason, reference_type, reference_id, created_at)
         VALUES (?, ?, ?, 'crowd_report', ?, ?)`
      ).run(user.id, pointsAwarded, `Reported crowd level at ${target.cafeName}`, String(ins.lastInsertRowid), now);
    }

    res.status(201).json({
      ok: true,
      pointsAwarded,
      message: pointsAwarded > 0
        ? `Crowd status updated (+${pointsAwarded} Explorer Points).`
        : 'Crowd status updated for the community.',
    });
  });

  // 3. Cafe Expense Tracker
  app.get('/api/user/expenses', async (req: Request, res: Response) => {
    const user = await resolveUserOrSupabaseFromRequest(req, res);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to view your cafe expense tracker.' });
      return;
    }
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM user_expenses WHERE user_id = ? ORDER BY spent_at DESC, id DESC LIMIT 120')
      .all(String(user.id)) as Array<Record<string, unknown>>;

    const entries = rows.map((r) => ({
      id: Number(r.id),
      cafe_name: String(r.cafe_name),
      cafe_key: String(r.cafe_key || ''),
      category: String(r.category || 'Coffee & Tea'),
      amount_inr: Number(r.amount_inr || 0),
      spent_at: Number(r.spent_at),
      notes: String(r.notes || ''),
      created_at: Number(r.created_at),
    }));

    const nowDate = new Date();
    const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
    const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;
    const startOfMonth = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();

    let today_inr = 0;
    let week_inr = 0;
    let month_inr = 0;
    let total_inr = 0;
    const dayTotals = new Map<string, number>();

    for (const e of entries) {
      total_inr += e.amount_inr;
      if (e.spent_at >= startOfToday) today_inr += e.amount_inr;
      if (e.spent_at >= startOfWeek) week_inr += e.amount_inr;
      if (e.spent_at >= startOfMonth) month_inr += e.amount_inr;
      const dKey = new Date(e.spent_at).toISOString().slice(0, 10);
      dayTotals.set(dKey, (dayTotals.get(dKey) || 0) + e.amount_inr);
    }

    const daily_series: Array<{ date: string; label: string; amount_inr: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(startOfToday - i * 24 * 60 * 60 * 1000);
      const iso = dt.toISOString().slice(0, 10);
      daily_series.push({
        date: iso,
        label: dt.toLocaleDateString('en-IN', { weekday: 'short' }),
        amount_inr: dayTotals.get(iso) || 0,
      });
    }

    res.json({
      entries,
      summary: { today_inr, week_inr, month_inr, total_inr, daily_series },
    });
  });

  app.post('/api/user/expenses', async (req: Request, res: Response) => {
    const user = await resolveUserOrSupabaseFromRequest(req, res);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to log a cafe expense.' });
      return;
    }

    const cafeName = cleanStr(req.body?.cafeName || req.body?.cafe_name, 120);
    const cafeKey = cleanStr(req.body?.cafeKey || req.body?.cafe_key, 120);
    const category = cleanStr(req.body?.category, 40) || 'Coffee & Tea';
    const notes = cleanStr(req.body?.notes, 200);
    const amountRaw = Number(req.body?.amountInr ?? req.body?.amount_inr);
    const spentAtRaw = req.body?.spentAt ? Date.parse(String(req.body.spentAt)) : Date.now();
    const spentAt = Number.isFinite(spentAtRaw) ? spentAtRaw : Date.now();

    if (cafeName.length < 2) {
      res.status(400).json({ error: 'Enter the cafe name for this expense.' });
      return;
    }
    if (!Number.isFinite(amountRaw) || amountRaw <= 0 || amountRaw > 100000) {
      res.status(400).json({ error: 'Enter a valid expense amount between ₹1 and ₹1,00,000.' });
      return;
    }

    const db = getDb();
    const now = Date.now();
    const ins = db
      .prepare(
        `INSERT INTO user_expenses (user_id, cafe_name, cafe_key, category, amount_inr, spent_at, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(String(user.id), cafeName, cafeKey, category, Math.round(amountRaw), spentAt, notes, now);

    res.status(201).json({
      ok: true,
      id: Number(ins.lastInsertRowid),
    });
  });

  app.delete('/api/user/expenses/:id', async (req: Request, res: Response) => {
    const user = await resolveUserOrSupabaseFromRequest(req, res);
    if (!user) {
      res.status(401).json({ error: 'Please sign in first.' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid expense ID.' });
      return;
    }
    getDb()
      .prepare('DELETE FROM user_expenses WHERE id = ? AND user_id = ?')
      .run(id, String(user.id));
    res.json({ ok: true });
  });

  // 4. Study Community Feed, Report Abuse & Admin Moderation
  app.get('/api/study-community', (req: Request, res: Response) => {
    const area = cleanStr(req.query.area, 80);
    const tag = cleanStr(req.query.tag, 50);
    const q = cleanStr(req.query.q, 80).toLowerCase();

    const db = getDb();
    const rows = db
      .prepare(
        `SELECT * FROM study_community_posts
         WHERE moderation_status = 'published'
         ORDER BY created_at DESC
         LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    const posts = rows
      .filter((r) => {
        if (area && area !== 'All' && String(r.area).toLowerCase() !== area.toLowerCase()) return false;
        if (tag && tag !== 'All' && String(r.tag).toLowerCase() !== tag.toLowerCase()) return false;
        if (q) {
          const text = `${r.title} ${r.body} ${r.area} ${r.cafe_name} ${r.tag}`.toLowerCase();
          if (!text.includes(q)) return false;
        }
        return true;
      })
      .map((r) => ({
        id: Number(r.id),
        user_id: String(r.user_id),
        author_name: String(r.author_name),
        title: String(r.title),
        body: String(r.body),
        area: String(r.area),
        cafe_key: String(r.cafe_key || ''),
        cafe_name: String(r.cafe_name || ''),
        tag: String(r.tag || 'Study Spot'),
        moderation_status: String(r.moderation_status) as 'published' | 'flagged' | 'hidden',
        reports_count: Number(r.reports_count || 0),
        helpful_count: Number(r.helpful_count || 0),
        created_at: Number(r.created_at),
      }));

    res.json({ posts });
  });

  app.post('/api/study-community', async (req: Request, res: Response) => {
    const user = await resolveUserOrSupabaseFromRequest(req, res);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to post in the Study Community.' });
      return;
    }

    const rate = checkRateLimit(`study-post:${user.id}`, 4, 30 * 60 * 1000);
    if (!rate.allowed) {
      res.status(429).json({ error: 'Please wait a bit before posting another community tip.' });
      return;
    }

    const title = cleanStr(req.body?.title, 120);
    const body = cleanProse(req.body?.body, 1200);
    const area = cleanStr(req.body?.area, 60) || 'Bengaluru';
    const cafeKey = cleanStr(req.body?.cafeKey || req.body?.cafe_key, 120);
    const cafeName = cleanStr(req.body?.cafeName || req.body?.cafe_name, 120);
    const tag = cleanStr(req.body?.tag, 40) || 'Study Spot';

    if (title.length < 4 || body.length < 12) {
      res.status(400).json({ error: 'Please include a short headline and at least 12 characters of tips.' });
      return;
    }

    const db = getDb();
    const now = Date.now();
    const dup = db
      .prepare('SELECT id FROM study_community_posts WHERE user_id = ? AND lower(title) = lower(?) AND created_at > ?')
      .get(String(user.id), title, now - 6 * 60 * 60 * 1000);
    if (dup) {
      res.status(409).json({ error: 'You already shared a similar post recently.' });
      return;
    }

    recordRateAttempt(`study-post:${user.id}`, 30 * 60 * 1000);
    const authorName = cleanStr(user.name.split(/\s+/)[0], 40) || 'Cafe Explorer';
    const ins = db
      .prepare(
        `INSERT INTO study_community_posts
         (user_id, author_name, title, body, area, cafe_key, cafe_name, tag, moderation_status, reports_count, helpful_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'published', 0, 0, ?, ?)`
      )
      .run(String(user.id), authorName, title, body, area, cafeKey, cafeName, tag, now, now);

    const todayPostPts = Number(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM user_points_ledger WHERE user_id = ? AND reference_type = 'study_post' AND created_at > ?"
          )
          .get(user.id, now - 24 * 60 * 60 * 1000) as { cnt: number }
      ).cnt || 0
    );
    let pointsAwarded = 0;
    if (todayPostPts < 2) {
      pointsAwarded = 10;
      db.prepare(
        `INSERT INTO user_points_ledger (user_id, points, reason, reference_type, reference_id, created_at)
         VALUES (?, ?, ?, 'study_post', ?, ?)`
      ).run(user.id, pointsAwarded, `Shared study tip: ${title.slice(0, 60)}`, String(ins.lastInsertRowid), now);
    }

    res.status(201).json({
      ok: true,
      id: Number(ins.lastInsertRowid),
      pointsAwarded,
      message: pointsAwarded > 0 ? `Posted to Study Community (+${pointsAwarded} pts).` : 'Posted to Study Community.',
    });
  });

  app.post('/api/study-community/:id/report', async (req: Request, res: Response) => {
    const user = await resolveUserOrSupabaseFromRequest(req, res);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to report a post.' });
      return;
    }
    const postId = Number(req.params.id);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }
    const reason = cleanStr(req.body?.reason, 160) || 'spam';
    const db = getDb();
    try {
      db.prepare(
        'INSERT INTO study_community_reports (post_id, reporter_user_id, reason, created_at) VALUES (?, ?, ?, ?)'
      ).run(postId, String(user.id), reason, Date.now());
      db.prepare(
        `UPDATE study_community_posts
         SET reports_count = reports_count + 1,
             moderation_status = CASE WHEN reports_count + 1 >= 3 THEN 'flagged' ELSE moderation_status END,
             updated_at = ?
         WHERE id = ?`
      ).run(Date.now(), postId);
    } catch {
      res.status(409).json({ error: 'You already reported this post.' });
      return;
    }
    res.json({ ok: true, message: 'Report submitted for moderator review.' });
  });

  app.get('/api/admin/study-community', requireAdminAuth, (_req: Request, res: Response) => {
    const rows = getDb()
      .prepare('SELECT * FROM study_community_posts ORDER BY reports_count DESC, created_at DESC LIMIT 150')
      .all() as Array<Record<string, unknown>>;
    res.json({
      posts: rows.map((r) => ({
        id: Number(r.id),
        user_id: String(r.user_id),
        author_name: String(r.author_name),
        title: String(r.title),
        body: String(r.body),
        area: String(r.area),
        cafe_key: String(r.cafe_key || ''),
        cafe_name: String(r.cafe_name || ''),
        tag: String(r.tag || 'Study Spot'),
        moderation_status: String(r.moderation_status),
        reports_count: Number(r.reports_count || 0),
        helpful_count: Number(r.helpful_count || 0),
        created_at: Number(r.created_at),
      })),
    });
  });

  app.patch('/api/admin/study-community/:id', requireAdminAuth, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const status = cleanStr(req.body?.moderation_status || req.body?.status, 20);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }
    const db = getDb();
    if (status === 'delete') {
      db.prepare('DELETE FROM study_community_posts WHERE id = ?').run(id);
      recordActivity(req.admin!.username, 'Deleted study community post', `#${id}`);
      res.json({ ok: true });
      return;
    }
    if (status !== 'published' && status !== 'flagged' && status !== 'hidden') {
      res.status(400).json({ error: 'Invalid status.' });
      return;
    }
    db.prepare('UPDATE study_community_posts SET moderation_status = ?, updated_at = ? WHERE id = ?').run(
      status,
      Date.now(),
      id
    );
    recordActivity(req.admin!.username, `Marked community post ${status}`, `#${id}`);
    res.json({ ok: true });
  });

  // 5. Refer & Earn System
  app.get('/api/user/referral', async (req: Request, res: Response) => {
    const user = await resolveUserOrSupabaseFromRequest(req, res);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to access your referral code.' });
      return;
    }
    const settings = getSiteSettingsFromDb();
    const policy = settings.referral_policy!;
    const db = getDb();
    const code = getOrCreateUserReferralCode(String(user.id), user.name);
    const claimsRows = db
      .prepare(
        'SELECT id, referee_name, referrer_points, created_at FROM referral_claims WHERE referrer_user_id = ? ORDER BY created_at DESC LIMIT 50'
      )
      .all(String(user.id)) as Array<{
      id: number;
      referee_name: string;
      referrer_points: number;
      created_at: number;
    }>;

    const alreadyClaimedRow = db
      .prepare('SELECT id FROM referral_claims WHERE referee_user_id = ? LIMIT 1')
      .get(String(user.id));

    const totalEarned = claimsRows.reduce((s, c) => s + Number(c.referrer_points || 0), 0);
    const origin = (process.env.APP_URL || '').trim() || 'https://cafedesk.space';
    res.json({
      referral_code: code,
      share_url: `${origin.replace(/\/+$/, '')}/signup?ref=${encodeURIComponent(code)}`,
      referrals_count: claimsRows.length,
      total_points_earned: totalEarned,
      already_claimed: Boolean(alreadyClaimedRow),
      policy,
      claims: claimsRows,
    });
  });

  app.post('/api/referrals/claim', async (req: Request, res: Response) => {
    const user = await resolveUserOrSupabaseFromRequest(req, res);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to claim a referral bonus.' });
      return;
    }

    const code = cleanStr(req.body?.code || req.body?.referralCode, 32).toUpperCase();
    if (code.length < 4) {
      res.status(400).json({ error: 'Enter a valid referral code.' });
      return;
    }

    const settings = getSiteSettingsFromDb();
    const policy = settings.referral_policy!;
    if (!policy.enabled) {
      res.status(403).json({ error: 'Refer & Earn is currently paused.' });
      return;
    }

    const db = getDb();
    const existingClaim = db
      .prepare('SELECT id FROM referral_claims WHERE referee_user_id = ? LIMIT 1')
      .get(String(user.id));
    if (existingClaim) {
      res.status(409).json({ error: 'You have already claimed a referral reward on this account.' });
      return;
    }

    const ownerRow = db
      .prepare('SELECT user_id FROM user_referrals WHERE UPPER(referral_code) = ? LIMIT 1')
      .get(code) as { user_id: string } | undefined;

    if (!ownerRow) {
      res.status(404).json({ error: 'Referral code not found.' });
      return;
    }
    if (String(ownerRow.user_id) === String(user.id)) {
      res.status(400).json({ error: 'Self-referrals are not eligible for bonus points.' });
      return;
    }

    const now = Date.now();
    const refPts = Math.max(0, Math.min(500, Number(policy.referrer_points || 50)));
    const newPts = Math.max(0, Math.min(500, Number(policy.referee_points || 25)));
    const refereeName = cleanStr(user.name.split(/\s+/)[0], 40) || 'Cafe Explorer';

    db.prepare(
      `INSERT INTO referral_claims (referrer_user_id, referee_user_id, referee_name, referral_code, referrer_points, referee_points, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(String(ownerRow.user_id), String(user.id), refereeName, code, refPts, newPts, now);

    const referrerNum = Number(ownerRow.user_id);
    if (Number.isFinite(referrerNum) && refPts > 0) {
      db.prepare(
        `INSERT INTO user_points_ledger (user_id, points, reason, reference_type, reference_id, created_at)
         VALUES (?, ?, ?, 'referral_referrer', ?, ?)`
      ).run(referrerNum, refPts, `Referral bonus: ${refereeName} joined via ${code}`, code, now);
    }
    if (newPts > 0) {
      db.prepare(
        `INSERT INTO user_points_ledger (user_id, points, reason, reference_type, reference_id, created_at)
         VALUES (?, ?, ?, 'referral_referee', ?, ?)`
      ).run(user.id, newPts, `Welcome referral bonus (${code})`, code, now);
    }

    res.json({
      ok: true,
      refereePoints: newPts,
      message: `Referral applied! +${newPts} bonus Explorer Points credited.`,
    });
  });

  // 6. Admin: Update Cafe of the Week & Referral Policy
  app.put('/api/admin/cafe-of-the-week', requireAdminAuth, (req: Request, res: Response) => {
    const db = getDb();
    const b = req.body as Partial<CafeOfTheWeekConfig>;
    const current = getSiteSettingsFromDb();
    const nextCfg: CafeOfTheWeekConfig = {
      enabled: b.enabled === undefined ? Boolean(current.cafe_of_the_week?.enabled) : Boolean(b.enabled),
      cafe_id: cleanStr(b.cafe_id ?? b.cafe_slug ?? current.cafe_of_the_week?.cafe_id, 120),
      cafe_slug: cleanStr(b.cafe_slug ?? b.cafe_id ?? current.cafe_of_the_week?.cafe_slug, 120),
      headline_reason: cleanStr(b.headline_reason ?? current.cafe_of_the_week?.headline_reason, 240),
      highlights: Array.isArray(b.highlights)
        ? b.highlights.map((h) => cleanStr(h, 60)).filter(Boolean).slice(0, 5)
        : current.cafe_of_the_week?.highlights || [],
      updated_at: Date.now(),
    };
    db.prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES ('cafe_of_the_week', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(JSON.stringify(nextCfg), Date.now());
    recordActivity(req.admin!.username, 'Updated Cafe of the Week', nextCfg.cafe_slug || 'disabled');
    res.json({ ok: true, cafe_of_the_week: nextCfg });
  });

  app.put('/api/admin/referral-policy', requireAdminAuth, (req: Request, res: Response) => {
    const db = getDb();
    const b = req.body as Partial<ReferralPolicyConfig>;
    const current = getSiteSettingsFromDb().referral_policy!;
    const nextPolicy: ReferralPolicyConfig = {
      enabled: b.enabled === undefined ? current.enabled : Boolean(b.enabled),
      referrer_points: Math.max(0, Math.min(500, Math.round(Number(b.referrer_points ?? current.referrer_points)))),
      referee_points: Math.max(0, Math.min(500, Math.round(Number(b.referee_points ?? current.referee_points)))),
      headline: cleanStr(b.headline ?? current.headline, 120),
      description: cleanStr(b.description ?? current.description, 320),
    };
    db.prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES ('referral_policy', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(JSON.stringify(nextPolicy), Date.now());
    recordActivity(req.admin!.username, 'Updated Referral Reward Policy', `${nextPolicy.referrer_points}/${nextPolicy.referee_points} pts`);
    res.json({ ok: true, referral_policy: nextPolicy });
  });
}
