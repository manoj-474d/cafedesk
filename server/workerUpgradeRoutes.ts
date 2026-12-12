import type { LocationItem, SiteSettings, CrowdLevel } from '../src/types/cms.ts';
import type { UserSubscription } from '../src/types/subscription.ts';

export interface UpgradeWorkerEnv {
  GEMINI_API_KEY?: string;
  APP_URL?: string;
}

export interface UpgradeWorkerBridge<EnvType extends UpgradeWorkerEnv> {
  cleanStr: (val: unknown, maxLen: number) => string;
  jsonResponse: (
    request: Request,
    env: EnvType,
    data: unknown,
    status?: number,
    extraHeaders?: string[]
  ) => Response;
  supabaseServiceRest: (
    env: EnvType,
    path: string,
    init?: RequestInit
  ) => Promise<Response | null>;
  resolveWorkerUser: (
    request: Request,
    env: EnvType
  ) => Promise<{ session: { sub: string; email: string; name: string }; bearerToken: string } | null>;
  loadCatalogAndSettings: (
    env: EnvType
  ) => Promise<{ locations: LocationItem[]; settings: SiteSettings }>;
  resolveSubscriptionForUser: (
    env: EnvType,
    session: { sub: string; email: string; name: string },
    bearerToken: string
  ) => Promise<UserSubscription>;
  requireAdmin: (
    request: Request,
    env: EnvType
  ) => Promise<{ ok: true; username: string } | { ok: false; response: Response }>;
}

const askEdgeBuckets = new Map<string, number[]>();

function checkAskRateLimit(key: string, maxAttempts: number, windowMs: number): number | null {
  const now = Date.now();
  const list = (askEdgeBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= maxAttempts) {
    const oldest = list[0] ?? now;
    askEdgeBuckets.set(key, list);
    return Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
  }
  list.push(now);
  askEdgeBuckets.set(key, list);
  if (askEdgeBuckets.size > 2000) {
    const first = askEdgeBuckets.keys().next().value;
    if (first) askEdgeBuckets.delete(first);
  }
  return null;
}

function sanitizeSnapshotUrl(raw: unknown, allowRelative = false): string {
  const s = String(raw ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 500);
  if (!s) return '';
  if (allowRelative && s.startsWith('/') && !s.startsWith('//')) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    // ignore malformed
  }
  return '';
}

function sanitizeWorkerCafeSnapshot(
  raw: Record<string, unknown>,
  cafeKey: string,
  cafeName: string,
  cleanStr: (val: unknown, maxLen: number) => string
): Record<string, unknown> {
  const area = cleanStr(raw.area, 120) || 'Bengaluru';
  const address = cleanStr(raw.address, 260);
  const name = cleanStr(raw.name, 140) || cafeName;
  const mapLink =
    sanitizeSnapshotUrl(raw.map_link) ||
    `https://maps.google.com/?q=${encodeURIComponent(`${name}, ${area}, Bengaluru`)}`;
  const photo = sanitizeSnapshotUrl(raw.photo, true);
  const websiteUrl = sanitizeSnapshotUrl(raw.website_url, false);
  const slug = cleanStr(raw.slug, 140);
  const placeId = cleanStr(raw.place_id, 140);

  return {
    key: cleanStr(raw.key, 160) || cafeKey,
    source: raw.source === 'google' ? 'google' : 'curated',
    name,
    area,
    address,
    ...(slug ? { slug } : {}),
    ...(placeId ? { place_id: placeId } : {}),
    ...(photo ? { photo } : {}),
    map_link: mapLink,
    ...(websiteUrl ? { website_url: websiteUrl } : {}),
    ...(typeof raw.rating === 'number' && Number.isFinite(raw.rating)
      ? { rating: Math.min(5, Math.max(0, Math.round(raw.rating * 10) / 10)) }
      : {}),
    ...(typeof raw.avg_cost_per_person === 'number' && Number.isFinite(raw.avg_cost_per_person)
      ? { avg_cost_per_person: Math.min(50000, Math.max(0, Math.round(raw.avg_cost_per_person))) }
      : {}),
    wifi_available:
      raw.wifi_available === 'yes' || raw.wifi_available === 'no' ? raw.wifi_available : 'unknown',
    ...(typeof raw.wifi_mbps === 'number' && Number.isFinite(raw.wifi_mbps)
      ? { wifi_mbps: Math.min(10000, Math.max(0, Math.round(raw.wifi_mbps))) }
      : {}),
  };
}

function scoreWorkerCafeForQuestion(cafe: LocationItem, questionLower: string): number {
  let score = 0;
  const area = cafe.area.toLowerCase();
  const name = cafe.name.toLowerCase();
  const items = (cafe.popular_items || []).join(' ').toLowerCase();
  const facilities = (cafe.facilities || []).join(' ').toLowerCase();
  const bestFor = (cafe.best_for || []).join(' ').toLowerCase();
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
    if (cafe.avg_cost_per_person !== null && cafe.avg_cost_per_person <= cap) score += 30;
    else if (cafe.avg_cost_per_person !== null && cafe.avg_cost_per_person > cap) score -= 18;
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
  return score;
}

function stripPriceLabels(txt: string): string {
  return String(txt || '')
    .replace(/\s*\([^)]*(?:₹|Rs\.?)[^)]*\)/gi, '')
    .replace(/\s*(?:from|under|at|approx\.?)?\s*₹\s*\d+(?:\s*[–-]\s*₹?\s*\d+)?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function sanitizeWorkerCafe(cafe: LocationItem, isSubscribed: boolean): LocationItem {
  if (isSubscribed) return cafe;
  const copy: LocationItem = {
    ...cafe,
    wifi_mbps: null,
    wifi_password: '',
    sockets_count: null,
    seating_info: '',
    ambience: '',
    min_spend: null,
    time_limit: null,
    avoid_if: null,
    claims: [],
    popular_items: (cafe.popular_items || []).map(stripPriceLabels).filter(Boolean),
    menu_services: [],
    menu_items: [],
    menu_url: '',
    coffee_price: null,
    tea_price: null,
    snacks_price: null,
    desserts_price: null,
    meals_price: null,
    facilities: [],
    website_url: '',
    instagram_url: '',
    other_social_links: '',
    phone: '',
    offers: [],
    student_discount: null,
    subscriber_benefits: [],
  };
  delete copy.access_rule;
  delete copy.allowed_plan_ids;
  delete copy.locked_sections_override;
  return copy;
}

export async function fetchWorkerSavedCafes<EnvType extends UpgradeWorkerEnv>(
  env: EnvType,
  bridge: UpgradeWorkerBridge<EnvType>,
  userId: string
): Promise<Array<{ cafe_key: string; cafe_name: string; snapshot: Record<string, unknown>; created_at: number }>> {
  const res = await bridge
    .supabaseServiceRest(
      env,
      `user_saved_cafes?user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=100`
    )
    .catch(() => null);
  if (!res?.ok) return [];
  const rows = (await res.json().catch(() => [])) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    cafe_key: String(r.cafe_key),
    cafe_name: String(r.cafe_name || ''),
    snapshot:
      typeof r.cafe_snapshot_json === 'object' && r.cafe_snapshot_json !== null
        ? (r.cafe_snapshot_json as Record<string, unknown>)
        : {},
    created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
  }));
}

export async function handleWorkerUpgradeRoutes<EnvType extends UpgradeWorkerEnv>(
  request: Request,
  env: EnvType,
  bridge: UpgradeWorkerBridge<EnvType>
): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  // 1. POST /api/ask-cafedesk (Gemini REST API via server-only GEMINI_API_KEY)
  if (pathname === '/api/ask-cafedesk' && request.method === 'POST') {
    const clientIp = (
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown'
    ).slice(0, 64);
    const retryAfter = checkAskRateLimit(`ask-edge:${clientIp}`, 15, 10 * 60 * 1000);
    if (retryAfter !== null) {
      return bridge.jsonResponse(
        request,
        env,
        { error: `Too many AI requests right now. Please wait ${retryAfter} seconds.` },
        429
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const question = bridge.cleanStr(body.question, 400);
    if (question.length < 3) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Please enter a cafe question (at least 3 characters).' },
        400
      );
    }

    const geminiKey = (env.GEMINI_API_KEY || '').trim();
    if (!geminiKey) {
      return bridge.jsonResponse(
        request,
        env,
        {
          error:
            'Ask CafeDesk AI is temporarily unavailable because GEMINI_API_KEY is not configured on the server.',
        },
        503
      );
    }

    const { locations } = await bridge.loadCatalogAndSettings(env);
    const published = locations.filter((l) => l.published !== false);
    const qLower = question.toLowerCase();
    const ranked = [...published]
      .map((cafe) => ({ cafe, score: scoreWorkerCafeForQuestion(cafe, qLower) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 18)
      .map((x) => x.cafe);

    const caller = await bridge.resolveWorkerUser(request, env);
    let isSubscribed = false;
    if (caller) {
      const sub = await bridge.resolveSubscriptionForUser(env, caller.session, caller.bearerToken);
      isSubscribed = Boolean(sub.effective_active);
    }

    const groundingContext = ranked.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      area: c.area,
      price_range: c.price_range || (c.avg_cost_per_person ? `~₹${c.avg_cost_per_person}` : 'Not listed'),
      avg_cost_per_person: c.avg_cost_per_person,
      wifi_available: c.wifi_available,
      charging_sockets: c.charging_sockets,
      suitable_for_studying: c.suitable_for_studying,
      suitable_for_working: c.suitable_for_working,
      laptop_friendly: c.laptop_friendly,
      popular_items: (c.popular_items || []).slice(0, 6),
      facilities: (c.facilities || []).slice(0, 6),
      verdict: c.verdict,
    }));

    const payloadBody = JSON.stringify({
      systemInstruction: {
        parts: [
          {
            text: 'You are Ask CafeDesk, a concise Bengaluru cafe discovery assistant. STRICT RULES: (1) Only recommend cafes present in the JSON list provided. (2) Never invent cafe names, prices, Wi-Fi speeds, menu items, sockets, or availability. (3) If no cafe matches every constraint exactly, state that clearly and suggest closest real options. (4) Keep answer under 90 words.',
          },
        ],
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `User question: "${question}"\n\nAvailable Bengaluru cafes database records:\n${JSON.stringify(groundingContext)}`,
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            answer: { type: 'STRING' },
            matchedIds: { type: 'ARRAY', items: { type: 'STRING' } },
            followUpTips: { type: 'ARRAY', items: { type: 'STRING' } },
          },
          required: ['answer', 'matchedIds'],
        },
      },
    });

    let aiRes: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      aiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'aistudio-build',
          },
          body: payloadBody,
        }
      ).catch(() => null);
      if (aiRes && (aiRes.ok || (aiRes.status !== 429 && aiRes.status !== 503))) {
        break;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }

    if (!aiRes?.ok) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'Ask CafeDesk AI could not process your request right now.' },
        502
      );
    }

    const aiJson = (await aiRes.json().catch(() => ({}))) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawPart = aiJson.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    let parsed: { answer?: string; matchedIds?: string[]; followUpTips?: string[] } = {};
    try {
      parsed = JSON.parse(rawPart) as typeof parsed;
    } catch {
      parsed = { answer: rawPart };
    }

    const cafeMap = new Map(published.map((c) => [c.id, c]));
    const picked = (Array.isArray(parsed.matchedIds) ? parsed.matchedIds : [])
      .map((id) => cafeMap.get(String(id)))
      .filter((c): c is LocationItem => Boolean(c))
      .slice(0, 6);

    const sanitized = (picked.length > 0 ? picked : ranked.slice(0, 3)).map((c) =>
      sanitizeWorkerCafe(c, isSubscribed)
    );

    return bridge.jsonResponse(request, env, {
      answer: bridge.cleanStr(parsed.answer, 900) || 'Here are matching cafes from our Bengaluru directory.',
      followUpTips: Array.isArray(parsed.followUpTips)
        ? parsed.followUpTips.slice(0, 3).map((t) => bridge.cleanStr(t, 80)).filter(Boolean)
        : [],
      cafes: sanitized,
      groundedCount: published.length,
    });
  }

  // 2. Saved Cafes Sync in Supabase
  if (pathname === '/api/user/saved' && request.method === 'GET') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in first.' }, 401);
    }
    const savedCafes = await fetchWorkerSavedCafes(env, bridge, caller.session.sub);
    return bridge.jsonResponse(request, env, { savedCafes });
  }

  if (pathname === '/api/user/saved' && request.method === 'POST') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in to save cafes.' }, 401);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const snap = (typeof body.snapshot === 'object' && body.snapshot !== null
      ? body.snapshot
      : {}) as Record<string, unknown>;
    const cafeKey = bridge.cleanStr(body.cafeKey || body.cafe_key || snap.key || snap.id, 160);
    const cafeName = bridge.cleanStr(body.cafeName || snap.name || 'Cafe', 120);
    if (!cafeKey) {
      return bridge.jsonResponse(request, env, { error: 'cafeKey is required.' }, 400);
    }
    const cleanSnapshot = sanitizeWorkerCafeSnapshot(snap, cafeKey, cafeName, bridge.cleanStr);
    await bridge.supabaseServiceRest(env, 'user_saved_cafes?on_conflict=user_id,cafe_key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        user_id: caller.session.sub,
        cafe_key: cafeKey,
        cafe_name: String(cleanSnapshot.name || cafeName),
        cafe_snapshot_json: cleanSnapshot,
      }),
    });
    const savedCafes = await fetchWorkerSavedCafes(env, bridge, caller.session.sub);
    return bridge.jsonResponse(request, env, { ok: true, savedCafes });
  }

  if (pathname.startsWith('/api/user/saved/') && request.method === 'DELETE') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in first.' }, 401);
    }
    const cafeKey = bridge.cleanStr(decodeURIComponent(pathname.slice('/api/user/saved/'.length)), 160);
    await bridge.supabaseServiceRest(
      env,
      `user_saved_cafes?user_id=eq.${encodeURIComponent(caller.session.sub)}&cafe_key=eq.${encodeURIComponent(cafeKey)}`,
      { method: 'DELETE' }
    );
    const savedCafes = await fetchWorkerSavedCafes(env, bridge, caller.session.sub);
    return bridge.jsonResponse(request, env, { ok: true, savedCafes });
  }

  // 3. Crowd Status Indicator
  const crowdMatch = pathname.match(/^\/api\/cafes\/([^/]+)\/crowd$/);
  if (crowdMatch && request.method === 'GET') {
    const cafeKey = bridge.cleanStr(decodeURIComponent(crowdMatch[1]), 160);
    const res = await bridge
      .supabaseServiceRest(
        env,
        `user_crowd_reports?cafe_key=eq.${encodeURIComponent(cafeKey)}&order=created_at.desc&limit=25`
      )
      .catch(() => null);
    const rows = res?.ok ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const breakdown: Record<CrowdLevel, number> = { quiet: 0, moderate: 0, crowded: 0 };
    let recentCount = 0;
    const recent_reports = rows.slice(0, 5).map((r) => ({
      id: Number(r.id),
      crowd_level: String(r.crowd_level) as CrowdLevel,
      note: String(r.note || ''),
      reporter_name: String(r.reporter_name || 'Cafe Explorer'),
      created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
    }));
    for (const r of rows) {
      const ts = r.created_at ? new Date(String(r.created_at)).getTime() : 0;
      const lvl = String(r.crowd_level) as CrowdLevel;
      if (ts >= cutoff && (lvl === 'quiet' || lvl === 'moderate' || lvl === 'crowded')) {
        breakdown[lvl] += 1;
        recentCount += 1;
      }
    }
    const latest = recent_reports[0] || null;
    return bridge.jsonResponse(request, env, {
      cafe_key: cafeKey,
      current_level: latest ? latest.crowd_level : null,
      last_updated_at: latest ? latest.created_at : null,
      report_count_24h: recentCount,
      breakdown,
      recent_reports,
      disclaimer: 'User-reported status (not live sensor data)',
    });
  }

  if (crowdMatch && request.method === 'POST') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in to report current cafe crowd.' }, 401);
    }
    const cafeKey = bridge.cleanStr(decodeURIComponent(crowdMatch[1]), 160);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const levelRaw = bridge.cleanStr(body.crowdLevel || body.crowd_level, 20);
    if (levelRaw !== 'quiet' && levelRaw !== 'moderate' && levelRaw !== 'crowded') {
      return bridge.jsonResponse(request, env, { error: 'Select Quiet, Moderately Busy, or Crowded.' }, 400);
    }
    const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const dupRes = await bridge
      .supabaseServiceRest(
        env,
        `user_crowd_reports?user_id=eq.${encodeURIComponent(caller.session.sub)}&cafe_key=eq.${encodeURIComponent(cafeKey)}&created_at=gt.${encodeURIComponent(thirtyMinsAgo)}&select=id&limit=1`
      )
      .catch(() => null);
    const dupRows = dupRes?.ok ? ((await dupRes.json().catch(() => [])) as unknown[]) : [];
    if (dupRows.length > 0) {
      return bridge.jsonResponse(
        request,
        env,
        { error: 'You already updated crowd status for this cafe recently. Please wait 30 minutes.' },
        429
      );
    }

    const note = bridge.cleanStr(body.note, 140);
    const reporterName = bridge.cleanStr(caller.session.name.split(/\s+/)[0], 40) || 'Cafe Explorer';
    await bridge.supabaseServiceRest(env, 'user_crowd_reports', {
      method: 'POST',
      body: JSON.stringify({
        cafe_key: cafeKey,
        cafe_name: bridge.cleanStr(body.cafeName, 120) || cafeKey.replace(/-/g, ' '),
        user_id: caller.session.sub,
        reporter_name: reporterName,
        crowd_level: levelRaw,
        note,
      }),
    });

    await bridge.supabaseServiceRest(env, 'user_reward_ledger', {
      method: 'POST',
      body: JSON.stringify({
        user_id: caller.session.sub,
        points: 5,
        reason: `Reported crowd level at ${cafeKey}`,
        reference_type: 'crowd_report',
        reference_id: cafeKey,
      }),
    }).catch(() => {});

    return bridge.jsonResponse(
      request,
      env,
      { ok: true, pointsAwarded: 5, message: 'Crowd status updated (+5 Explorer Points).' },
      201
    );
  }

  // 4. Personal Expense Tracker
  if (pathname === '/api/user/expenses' && request.method === 'GET') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in first.' }, 401);
    }
    const res = await bridge
      .supabaseServiceRest(
        env,
        `user_expenses?user_id=eq.${encodeURIComponent(caller.session.sub)}&order=spent_at.desc,id.desc&limit=120`
      )
      .catch(() => null);
    const rows = res?.ok ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const entries = rows.map((r) => ({
      id: Number(r.id),
      cafe_name: String(r.cafe_name),
      cafe_key: String(r.cafe_key || ''),
      category: String(r.category || 'Coffee & Tea'),
      amount_inr: Number(r.amount_inr || 0),
      spent_at: r.spent_at ? new Date(String(r.spent_at)).getTime() : Date.now(),
      notes: String(r.notes || ''),
      created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
    }));
    const nowDate = new Date();
    const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
    const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;
    const startOfMonth = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
    let today_inr = 0, week_inr = 0, month_inr = 0, total_inr = 0;
    const dayTotals = new Map<string, number>();
    for (const e of entries) {
      total_inr += e.amount_inr;
      if (e.spent_at >= startOfToday) today_inr += e.amount_inr;
      if (e.spent_at >= startOfWeek) week_inr += e.amount_inr;
      if (e.spent_at >= startOfMonth) month_inr += e.amount_inr;
      const dKey = new Date(e.spent_at).toISOString().slice(0, 10);
      dayTotals.set(dKey, (dayTotals.get(dKey) || 0) + e.amount_inr);
    }
    const daily_series = Array.from({ length: 7 }, (_, idx) => {
      const dt = new Date(startOfToday - (6 - idx) * 24 * 60 * 60 * 1000);
      const iso = dt.toISOString().slice(0, 10);
      return {
        date: iso,
        label: dt.toLocaleDateString('en-IN', { weekday: 'short' }),
        amount_inr: dayTotals.get(iso) || 0,
      };
    });
    return bridge.jsonResponse(request, env, {
      entries,
      summary: { today_inr, week_inr, month_inr, total_inr, daily_series },
    });
  }

  if (pathname === '/api/user/expenses' && request.method === 'POST') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in first.' }, 401);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const cafeName = bridge.cleanStr(body.cafeName || body.cafe_name, 120);
    const amountRaw = Number(body.amountInr ?? body.amount_inr);
    if (cafeName.length < 2 || !Number.isFinite(amountRaw) || amountRaw <= 0 || amountRaw > 100000) {
      return bridge.jsonResponse(request, env, { error: 'Provide a valid cafe name and INR amount.' }, 400);
    }
    const insRes = await bridge.supabaseServiceRest(env, 'user_expenses', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        user_id: caller.session.sub,
        cafe_name: cafeName,
        cafe_key: bridge.cleanStr(body.cafeKey || body.cafe_key, 120),
        category: bridge.cleanStr(body.category, 40) || 'Coffee & Tea',
        amount_inr: Math.round(amountRaw),
        spent_at: body.spentAt ? new Date(String(body.spentAt)).toISOString() : new Date().toISOString(),
        notes: bridge.cleanStr(body.notes, 200),
      }),
    });
    const inserted = insRes?.ok ? ((await insRes.json().catch(() => [])) as Array<{ id?: number }>) : [];
    return bridge.jsonResponse(request, env, { ok: true, id: Number(inserted[0]?.id || 0) }, 201);
  }

  if (pathname.startsWith('/api/user/expenses/') && request.method === 'DELETE') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in first.' }, 401);
    }
    const id = Number(pathname.slice('/api/user/expenses/'.length));
    if (!Number.isFinite(id) || id <= 0) {
      return bridge.jsonResponse(request, env, { error: 'Invalid expense ID.' }, 400);
    }
    await bridge.supabaseServiceRest(
      env,
      `user_expenses?id=eq.${id}&user_id=eq.${encodeURIComponent(caller.session.sub)}`,
      { method: 'DELETE' }
    );
    return bridge.jsonResponse(request, env, { ok: true });
  }

  // 5. Study Community Feed + Report + Admin Moderation
  if (pathname === '/api/study-community' && request.method === 'GET') {
    const area = bridge.cleanStr(url.searchParams.get('area'), 80).toLowerCase();
    const tag = bridge.cleanStr(url.searchParams.get('tag'), 50).toLowerCase();
    const q = bridge.cleanStr(url.searchParams.get('q'), 80).toLowerCase();
    const res = await bridge
      .supabaseServiceRest(
        env,
        'study_community_posts?moderation_status=eq.published&order=created_at.desc&limit=100'
      )
      .catch(() => null);
    const rows = res?.ok ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const posts = rows
      .filter((r) => {
        if (area && area !== 'all' && String(r.area || '').toLowerCase() !== area) return false;
        if (tag && tag !== 'all' && String(r.tag || '').toLowerCase() !== tag) return false;
        if (q && !`${r.title} ${r.body} ${r.area} ${r.cafe_name}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .map((r) => ({
        id: Number(r.id),
        user_id: String(r.user_id),
        author_name: String(r.author_name || 'Cafe Explorer'),
        title: String(r.title),
        body: String(r.body),
        area: String(r.area || 'Bengaluru'),
        cafe_key: String(r.cafe_key || ''),
        cafe_name: String(r.cafe_name || ''),
        tag: String(r.tag || 'Study Spot'),
        moderation_status: String(r.moderation_status || 'published'),
        reports_count: Number(r.reports_count || 0),
        helpful_count: Number(r.helpful_count || 0),
        created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
      }));
    return bridge.jsonResponse(request, env, { posts });
  }

  if (pathname === '/api/study-community' && request.method === 'POST') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in to post in Study Community.' }, 401);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const title = bridge.cleanStr(body.title, 120);
    const content = bridge.cleanStr(body.body, 1200);
    if (title.length < 4 || content.length < 12) {
      return bridge.jsonResponse(request, env, { error: 'Include a headline and at least 12 characters of tips.' }, 400);
    }
    const authorName = bridge.cleanStr(caller.session.name.split(/\s+/)[0], 40) || 'Cafe Explorer';
    const insRes = await bridge.supabaseServiceRest(env, 'study_community_posts', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        user_id: caller.session.sub,
        author_name: authorName,
        title,
        body: content,
        area: bridge.cleanStr(body.area, 60) || 'Bengaluru',
        cafe_key: bridge.cleanStr(body.cafeKey || body.cafe_key, 120),
        cafe_name: bridge.cleanStr(body.cafeName || body.cafe_name, 120),
        tag: bridge.cleanStr(body.tag, 40) || 'Study Spot',
        moderation_status: 'published',
      }),
    });
    const inserted = insRes?.ok ? ((await insRes.json().catch(() => [])) as Array<{ id?: number }>) : [];
    await bridge.supabaseServiceRest(env, 'user_reward_ledger', {
      method: 'POST',
      body: JSON.stringify({
        user_id: caller.session.sub,
        points: 10,
        reason: `Shared study tip: ${title.slice(0, 60)}`,
        reference_type: 'study_post',
        reference_id: String(inserted[0]?.id || ''),
      }),
    }).catch(() => {});
    return bridge.jsonResponse(
      request,
      env,
      { ok: true, id: Number(inserted[0]?.id || 0), pointsAwarded: 10, message: 'Posted to Study Community (+10 pts).' },
      201
    );
  }

  const reportMatch = pathname.match(/^\/api\/study-community\/(\d+)\/report$/);
  if (reportMatch && request.method === 'POST') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in to report a post.' }, 401);
    }
    const postId = Number(reportMatch[1]);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const repRes = await bridge.supabaseServiceRest(env, 'study_community_reports', {
      method: 'POST',
      body: JSON.stringify({
        post_id: postId,
        reporter_user_id: caller.session.sub,
        reason: bridge.cleanStr(body.reason, 160) || 'spam',
      }),
    });
    if (repRes && !repRes.ok) {
      return bridge.jsonResponse(request, env, { error: 'You already reported this post.' }, 409);
    }
    const existingPostRes = await bridge.supabaseServiceRest(env, `study_community_posts?id=eq.${postId}&select=reports_count`).catch(() => null);
    const existingRows = existingPostRes?.ok ? ((await existingPostRes.json().catch(() => [])) as Array<{ reports_count?: number }>) : [];
    const nextCount = Number(existingRows[0]?.reports_count || 0) + 1;
    await bridge.supabaseServiceRest(env, `study_community_posts?id=eq.${postId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        reports_count: nextCount,
        ...(nextCount >= 3 ? { moderation_status: 'flagged' } : {}),
      }),
    }).catch(() => {});
    return bridge.jsonResponse(request, env, { ok: true, message: 'Report submitted for review.' });
  }

  if (pathname === '/api/admin/study-community' && request.method === 'GET') {
    const auth = await bridge.requireAdmin(request, env);
    if (!auth.ok) return auth.response;
    const res = await bridge
      .supabaseServiceRest(env, 'study_community_posts?order=reports_count.desc,created_at.desc&limit=150')
      .catch(() => null);
    const rows = res?.ok ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    return bridge.jsonResponse(request, env, {
      posts: rows.map((r) => ({
        ...r,
        id: Number(r.id),
        reports_count: Number(r.reports_count || 0),
        helpful_count: Number(r.helpful_count || 0),
        created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
      })),
    });
  }

  const adminCommunityPatch = pathname.match(/^\/api\/admin\/study-community\/(\d+)$/);
  if (adminCommunityPatch && request.method === 'PATCH') {
    const auth = await bridge.requireAdmin(request, env);
    if (!auth.ok) return auth.response;
    const postId = Number(adminCommunityPatch[1]);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const status = bridge.cleanStr(body.moderation_status || body.status, 20);
    if (status === 'delete') {
      await bridge.supabaseServiceRest(env, `study_community_posts?id=eq.${postId}`, { method: 'DELETE' });
      return bridge.jsonResponse(request, env, { ok: true });
    }
    if (status !== 'published' && status !== 'flagged' && status !== 'hidden') {
      return bridge.jsonResponse(request, env, { error: 'Invalid moderation status.' }, 400);
    }
    await bridge.supabaseServiceRest(env, `study_community_posts?id=eq.${postId}`, {
      method: 'PATCH',
      body: JSON.stringify({ moderation_status: status, updated_at: new Date().toISOString() }),
    });
    return bridge.jsonResponse(request, env, { ok: true });
  }

  // 6. Points Ledger & Badges in Worker
  if (pathname === '/api/user/points' && request.method === 'GET') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in first.' }, 401);
    }
    const ledgerRes = await bridge
      .supabaseServiceRest(
        env,
        `user_reward_ledger?user_id=eq.${encodeURIComponent(caller.session.sub)}&order=created_at.desc&limit=30`
      )
      .catch(() => null);
    const ledgerRows = ledgerRes?.ok ? ((await ledgerRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const ledger = ledgerRows.map((r) => ({
      id: Number(r.id),
      points: Number(r.points || 0),
      reason: String(r.reason || ''),
      reference_type: String(r.reference_type || ''),
      reference_id: String(r.reference_id || ''),
      created_at: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
    }));
    const totalPoints = ledger.reduce((sum, item) => sum + item.points, 0);
    const crowdCount = ledger.filter((l) => l.reference_type === 'crowd_report').length;
    const studyCount = ledger.filter((l) => l.reference_type === 'study_post').length;
    const earnedBadges = [
      {
        id: 'cafe_explorer',
        title: 'Cafe Explorer',
        description: 'Start exploring Bengaluru cafes with your first review, crowd update, or tip.',
        unlocked: ledger.length >= 1 || totalPoints >= 5,
      },
      {
        id: 'coffee_lover',
        title: 'Coffee Lover',
        description: 'Reach 35+ CafeDesk Explorer Points.',
        unlocked: totalPoints >= 35,
      },
      {
        id: 'study_explorer',
        title: 'Study Explorer',
        description: 'Contribute a study community tip, crowd update, or reach 60+ points.',
        unlocked: studyCount >= 1 || crowdCount >= 2 || totalPoints >= 60,
      },
      {
        id: 'bengaluru_cafe_expert',
        title: 'Bengaluru Cafe Expert',
        description: 'Reach 120+ CafeDesk Explorer Points across reviews, updates, community & referrals.',
        unlocked: totalPoints >= 120,
      },
    ];
    return bridge.jsonResponse(request, env, {
      totalPoints,
      ledger,
      stats: {
        reviewsCount: 0,
        approvedReviewsCount: 0,
        menuContribsCount: 0,
        fieldContribsCount: crowdCount,
        correctionsCount: 0,
        crowdReportsCount: crowdCount,
        studyPostsCount: studyCount,
      },
      earnedBadges,
    });
  }

  // 7. Refer & Earn in Worker
  if (pathname === '/api/user/referral' && request.method === 'GET') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in first.' }, 401);
    }
    const { settings } = await bridge.loadCatalogAndSettings(env);
    const policy = settings.referral_policy || {
      enabled: true,
      referrer_points: 50,
      referee_points: 25,
      headline: 'Invite friends to CafeDesk Bengaluru',
      description: 'Share your referral link. Earn +50 points when a friend joins; they earn +25 bonus points.',
    };

    const existingRes = await bridge
      .supabaseServiceRest(env, `user_referrals?user_id=eq.${encodeURIComponent(caller.session.sub)}&limit=1`)
      .catch(() => null);
    const existingRows = existingRes?.ok ? ((await existingRes.json().catch(() => [])) as Array<{ referral_code?: string }>) : [];
    let code = existingRows[0]?.referral_code || '';
    if (!code) {
      const prefix =
        bridge.cleanStr(caller.session.name, 16).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'CAFE';
      code = `${prefix}${crypto.randomUUID().replace(/-/g, '').slice(0, 5).toUpperCase()}`;
      await bridge.supabaseServiceRest(env, 'user_referrals', {
        method: 'POST',
        body: JSON.stringify({ user_id: caller.session.sub, referral_code: code }),
      }).catch(() => {});
    }

    const [claimsRes, claimedSelfRes] = await Promise.all([
      bridge.supabaseServiceRest(
        env,
        `referral_claims?referrer_user_id=eq.${encodeURIComponent(caller.session.sub)}&order=created_at.desc&limit=50`
      ).catch(() => null),
      bridge.supabaseServiceRest(
        env,
        `referral_claims?referee_user_id=eq.${encodeURIComponent(caller.session.sub)}&select=id&limit=1`
      ).catch(() => null),
    ]);
    const claimsRows = claimsRes?.ok ? ((await claimsRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const claimedSelfRows = claimedSelfRes?.ok ? ((await claimedSelfRes.json().catch(() => [])) as unknown[]) : [];
    const claims = claimsRows.map((c) => ({
      id: Number(c.id),
      referee_name: String(c.referee_name || 'Explorer'),
      referrer_points: Number(c.referrer_points || 0),
      created_at: c.created_at ? new Date(String(c.created_at)).getTime() : Date.now(),
    }));
    const origin = (env.APP_URL || '').trim() || 'https://cafedesk.space';
    return bridge.jsonResponse(request, env, {
      referral_code: code,
      share_url: `${origin.replace(/\/+$/, '')}/signup?ref=${encodeURIComponent(code)}`,
      referrals_count: claims.length,
      total_points_earned: claims.reduce((s, c) => s + c.referrer_points, 0),
      already_claimed: claimedSelfRows.length > 0,
      policy,
      claims,
    });
  }

  if (pathname === '/api/referrals/claim' && request.method === 'POST') {
    const caller = await bridge.resolveWorkerUser(request, env);
    if (!caller) {
      return bridge.jsonResponse(request, env, { error: 'Please sign in to claim a referral bonus.' }, 401);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const code = bridge.cleanStr(body.code || body.referralCode, 32).toUpperCase();
    if (code.length < 4) {
      return bridge.jsonResponse(request, env, { error: 'Enter a valid referral code.' }, 400);
    }
    const { settings } = await bridge.loadCatalogAndSettings(env);
    const policy = settings.referral_policy || { enabled: true, referrer_points: 50, referee_points: 25 };
    if (policy.enabled === false) {
      return bridge.jsonResponse(request, env, { error: 'Refer & Earn is currently paused.' }, 403);
    }
    const selfRes = await bridge
      .supabaseServiceRest(env, `referral_claims?referee_user_id=eq.${encodeURIComponent(caller.session.sub)}&select=id&limit=1`)
      .catch(() => null);
    const selfRows = selfRes?.ok ? ((await selfRes.json().catch(() => [])) as unknown[]) : [];
    if (selfRows.length > 0) {
      return bridge.jsonResponse(request, env, { error: 'You have already claimed a referral reward.' }, 409);
    }
    const ownerRes = await bridge
      .supabaseServiceRest(env, `user_referrals?referral_code=eq.${encodeURIComponent(code)}&select=user_id&limit=1`)
      .catch(() => null);
    const ownerRows = ownerRes?.ok ? ((await ownerRes.json().catch(() => [])) as Array<{ user_id: string }>) : [];
    if (!ownerRows[0]) {
      return bridge.jsonResponse(request, env, { error: 'Referral code not found.' }, 404);
    }
    if (ownerRows[0].user_id === caller.session.sub) {
      return bridge.jsonResponse(request, env, { error: 'Self-referrals are not eligible.' }, 400);
    }
    const refPts = Math.max(0, Math.min(500, Number(policy.referrer_points ?? 50)));
    const newPts = Math.max(0, Math.min(500, Number(policy.referee_points ?? 25)));
    const refereeName = bridge.cleanStr(caller.session.name.split(/\s+/)[0], 40) || 'Explorer';
    await bridge.supabaseServiceRest(env, 'referral_claims', {
      method: 'POST',
      body: JSON.stringify({
        referrer_user_id: ownerRows[0].user_id,
        referee_user_id: caller.session.sub,
        referee_name: refereeName,
        referral_code: code,
        referrer_points: refPts,
        referee_points: newPts,
      }),
    });
    await Promise.all([
      refPts > 0
        ? bridge.supabaseServiceRest(env, 'user_reward_ledger', {
            method: 'POST',
            body: JSON.stringify({
              user_id: ownerRows[0].user_id,
              points: refPts,
              reason: `Referral bonus: ${refereeName} joined via ${code}`,
              reference_type: 'referral_referrer',
              reference_id: code,
            }),
          })
        : Promise.resolve(),
      newPts > 0
        ? bridge.supabaseServiceRest(env, 'user_reward_ledger', {
            method: 'POST',
            body: JSON.stringify({
              user_id: caller.session.sub,
              points: newPts,
              reason: `Welcome referral bonus (${code})`,
              reference_type: 'referral_referee',
              reference_id: code,
            }),
          })
        : Promise.resolve(),
    ]).catch(() => {});

    return bridge.jsonResponse(request, env, {
      ok: true,
      refereePoints: newPts,
      message: `Referral applied! +${newPts} bonus Explorer Points credited.`,
    });
  }

  return null;
}
