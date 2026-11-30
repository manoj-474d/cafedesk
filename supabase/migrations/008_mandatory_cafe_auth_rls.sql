-- ============================================================================
-- Cafe Desk: Mandatory Authentication & Row Level Security (RLS) for Cafe Details
-- Self-contained additive migration safe to run after 001..006 (and 007 if already run).
-- ============================================================================

-- 1. Protected Cafe Details Table (available only to authenticated users)
CREATE TABLE IF NOT EXISTS public.cafe_details (
  cafe_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  full_details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.cafe_details ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users read cafe_details" ON public.cafe_details;
CREATE POLICY "Authenticated users read cafe_details"
  ON public.cafe_details FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "Admins manage cafe_details" ON public.cafe_details;
CREATE POLICY "Admins manage cafe_details"
  ON public.cafe_details FOR ALL
  USING (COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IN ('admin', 'super_admin'))
  WITH CHECK (COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IN ('admin', 'super_admin'));

REVOKE ALL ON public.cafe_details FROM anon;
GRANT SELECT ON public.cafe_details TO authenticated;

-- 2. Harden cafe_premium_details (revoke anon read access; require authenticated user)
DO $$
BEGIN
  IF to_regclass('public.cafe_premium_details') IS NOT NULL THEN
    ALTER TABLE public.cafe_premium_details ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.cafe_premium_details FROM anon;
    GRANT SELECT ON public.cafe_premium_details TO authenticated;

    DROP POLICY IF EXISTS "Subscribed users read protected cafe details" ON public.cafe_premium_details;
    CREATE POLICY "Subscribed users read protected cafe details"
      ON public.cafe_premium_details FOR SELECT
      TO authenticated
      USING (
        auth.uid() IS NOT NULL
        AND (
          COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IN ('admin', 'super_admin')
          OR public.user_has_active_subscription(auth.uid(), cafe_id)
        )
      );
  END IF;
END $$;

-- 3. Ensure CafeDesk 2.0 community & user/owner tables exist, then restrict to authenticated users
CREATE TABLE IF NOT EXISTS public.cafe_reviews (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cafe_id TEXT NOT NULL DEFAULT '',
  cafe_key TEXT NOT NULL,
  cafe_name TEXT NOT NULL,
  user_id BIGINT NOT NULL,
  author_name TEXT NOT NULL,
  rating SMALLINT NOT NULL CHECK (rating >= 1 AND rating <= 5),
  visit_purpose TEXT NOT NULL DEFAULT 'coffee_food',
  wifi_confirmed TEXT NOT NULL DEFAULT 'unknown',
  sockets_confirmed TEXT NOT NULL DEFAULT 'unknown',
  noise_observed SMALLINT,
  review_text TEXT NOT NULL,
  helpful_count INTEGER NOT NULL DEFAULT 0,
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('pending', 'approved', 'rejected')),
  content_hash TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_contributions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cafe_id TEXT NOT NULL DEFAULT '',
  cafe_key TEXT NOT NULL,
  cafe_name TEXT NOT NULL,
  user_id BIGINT NOT NULL,
  contributor_name TEXT NOT NULL,
  contribution_type TEXT NOT NULL CHECK (contribution_type IN ('photo', 'menu_price', 'facility_update')),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  photo_url TEXT NOT NULL DEFAULT '',
  points_awarded INTEGER NOT NULL DEFAULT 0,
  moderation_status TEXT NOT NULL DEFAULT 'pending' CHECK (moderation_status IN ('pending', 'approved', 'rejected')),
  reviewer_note TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_points_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL,
  points INTEGER NOT NULL,
  reason TEXT NOT NULL,
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cafe_follows (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL,
  cafe_key TEXT NOT NULL,
  cafe_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, cafe_key)
);

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL,
  cafe_key TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_preferences (
  user_id BIGINT PRIMARY KEY,
  favourite_areas_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  favourite_categories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  preferred_max_budget INTEGER,
  personalisation_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  public_profile_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  save_visit_history BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_visit_checklists (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL,
  cafe_key TEXT NOT NULL,
  checklist_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  feedback_submitted BOOLEAN NOT NULL DEFAULT FALSE,
  visited_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, cafe_key)
);

CREATE TABLE IF NOT EXISTS public.cafe_owners (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE,
  business_name TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  plan_tier TEXT NOT NULL DEFAULT 'free',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cafe_claim_requests (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cafe_id TEXT NOT NULL,
  cafe_name TEXT NOT NULL,
  user_id BIGINT NOT NULL,
  owner_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  verification_proof TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.owner_change_requests (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cafe_id TEXT NOT NULL,
  user_id BIGINT NOT NULL,
  change_type TEXT NOT NULL CHECK (change_type IN ('cafe_info', 'menu_update', 'offer', 'photo')),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.cafe_promotions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cafe_id TEXT NOT NULL,
  cafe_name TEXT NOT NULL,
  owner_user_id BIGINT NOT NULL,
  title TEXT NOT NULL,
  badge_label TEXT NOT NULL DEFAULT 'Sponsored',
  placement TEXT NOT NULL DEFAULT 'homepage' CHECK (placement IN ('homepage', 'category', 'city')),
  area TEXT NOT NULL DEFAULT '',
  budget_inr INTEGER NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'paused', 'ended', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.cafe_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_points_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cafe_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_visit_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cafe_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cafe_claim_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cafe_promotions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.cafe_reviews FROM anon;
REVOKE ALL ON public.community_contributions FROM anon;
GRANT SELECT ON public.cafe_reviews TO authenticated;
GRANT SELECT ON public.community_contributions TO authenticated;

DROP POLICY IF EXISTS "Public read approved cafe_reviews" ON public.cafe_reviews;
DROP POLICY IF EXISTS "Authenticated users read approved cafe_reviews" ON public.cafe_reviews;
CREATE POLICY "Authenticated users read approved cafe_reviews"
  ON public.cafe_reviews FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL AND moderation_status = 'approved');

DROP POLICY IF EXISTS "Public read approved contributions" ON public.community_contributions;
DROP POLICY IF EXISTS "Authenticated users read approved contributions" ON public.community_contributions;
CREATE POLICY "Authenticated users read approved contributions"
  ON public.community_contributions FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL AND moderation_status = 'approved');

DROP POLICY IF EXISTS "Public read active promotions" ON public.cafe_promotions;
CREATE POLICY "Public read active promotions"
  ON public.cafe_promotions FOR SELECT
  USING (status = 'active');
GRANT SELECT ON public.cafe_promotions TO anon, authenticated;

-- 4. Revoke anonymous access on user/owner tables (backend/service_role manages writes)
REVOKE ALL ON public.user_points_ledger FROM anon;
REVOKE ALL ON public.cafe_follows FROM anon;
REVOKE ALL ON public.user_notifications FROM anon;
REVOKE ALL ON public.user_preferences FROM anon;
REVOKE ALL ON public.user_visit_checklists FROM anon;
REVOKE ALL ON public.cafe_owners FROM anon;
REVOKE ALL ON public.cafe_claim_requests FROM anon;
REVOKE ALL ON public.owner_change_requests FROM anon;
