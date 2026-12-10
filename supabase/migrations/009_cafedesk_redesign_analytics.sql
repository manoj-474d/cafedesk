-- ============================================================================
-- CafeDesk Redesign & Analytics Upgrade (Migration 009)
-- Additive migration safe to run after 001..008.
-- ============================================================================

-- 1. Platform Analytics Events (privacy-respecting aggregated usage telemetry)
CREATE TABLE IF NOT EXISTS public.analytics_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_name TEXT NOT NULL,
  user_id TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  cafe_key TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  search_query TEXT NOT NULL DEFAULT '',
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analytics_events_name_created
  ON public.analytics_events (event_name, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analytics_events_cafe_key
  ON public.analytics_events (cafe_key, created_at DESC);

ALTER TABLE public.analytics_events ENABLE ROW LEVEL SECURITY;

-- Service role writes & reads; keep raw analytics logs private from public anon/authenticated queries
REVOKE ALL ON public.analytics_events FROM anon, authenticated;

-- 2. Cafe Suggestions & Contact Enquiries table for serverless persistence
CREATE TABLE IF NOT EXISTS public.cafe_submissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type TEXT NOT NULL,
  cafe_name TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  contact_name TEXT NOT NULL DEFAULT '',
  contact_info TEXT NOT NULL DEFAULT '',
  website_url TEXT NOT NULL DEFAULT '',
  photos_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewed', 'resolved', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cafe_submissions_status_created
  ON public.cafe_submissions (status, created_at DESC);

ALTER TABLE public.cafe_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cafe_submissions FROM anon, authenticated;

-- 3. Strengthen duplicate review & plan cleanup
CREATE INDEX IF NOT EXISTS idx_cafe_reviews_user_cafe_key
  ON public.cafe_reviews (user_id, cafe_key, created_at DESC);

-- Ensure booking permission is disabled on paid plans (CafeDesk is a pure discovery platform)
UPDATE public.subscription_plans
SET permissions = jsonb_set(COALESCE(permissions, '{}'::jsonb), '{booking}', 'false'::jsonb),
    updated_at = NOW()
WHERE id IN ('free', 'plus', 'premium');
