-- ============================================================================
-- CafeDesk Mobile-First, AI Assistant, Community, Crowd, Expense & Referral Upgrade
-- Additive migration (010) safe to run after 001..009.
-- ============================================================================

-- 1. Cross-device Saved Cafes / Wishlist (supports Supabase UUID user_id)
CREATE TABLE IF NOT EXISTS public.user_saved_cafes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL,
  cafe_key TEXT NOT NULL,
  cafe_name TEXT NOT NULL DEFAULT '',
  cafe_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, cafe_key)
);

CREATE INDEX IF NOT EXISTS idx_pg_user_saved_cafes_user
  ON public.user_saved_cafes (user_id, created_at DESC);

ALTER TABLE public.user_saved_cafes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_saved_cafes FROM anon, authenticated;

-- 2. Live User-Reported Crowd Status Indicator (explicitly user-reported, non-PII)
CREATE TABLE IF NOT EXISTS public.user_crowd_reports (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cafe_key TEXT NOT NULL,
  cafe_id TEXT NOT NULL DEFAULT '',
  cafe_name TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL,
  reporter_name TEXT NOT NULL DEFAULT 'Cafe Explorer',
  crowd_level TEXT NOT NULL CHECK (crowd_level IN ('quiet', 'moderate', 'crowded')),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_crowd_reports_cafe
  ON public.user_crowd_reports (cafe_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_crowd_reports_user_cafe
  ON public.user_crowd_reports (user_id, cafe_key, created_at DESC);

ALTER TABLE public.user_crowd_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read non-PII crowd reports" ON public.user_crowd_reports;
CREATE POLICY "Public read non-PII crowd reports"
  ON public.user_crowd_reports FOR SELECT
  USING (TRUE);

-- 3. Personal Cafe Expense Tracker
CREATE TABLE IF NOT EXISTS public.user_expenses (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL,
  cafe_name TEXT NOT NULL,
  cafe_key TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Coffee & Tea',
  amount_inr INTEGER NOT NULL CHECK (amount_inr > 0 AND amount_inr <= 100000),
  spent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_user_expenses_user
  ON public.user_expenses (user_id, spent_at DESC);

ALTER TABLE public.user_expenses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_expenses FROM anon, authenticated;

-- 4. Study Community Feed & Moderation
CREATE TABLE IF NOT EXISTS public.study_community_posts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT 'Cafe Explorer',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  area TEXT NOT NULL DEFAULT 'Bengaluru',
  cafe_key TEXT NOT NULL DEFAULT '',
  cafe_name TEXT NOT NULL DEFAULT '',
  tag TEXT NOT NULL DEFAULT 'Study Spot',
  moderation_status TEXT NOT NULL DEFAULT 'published' CHECK (moderation_status IN ('published', 'flagged', 'hidden')),
  reports_count INTEGER NOT NULL DEFAULT 0,
  helpful_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_study_community_status_created
  ON public.study_community_posts (moderation_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_study_community_area
  ON public.study_community_posts (area, moderation_status);

CREATE TABLE IF NOT EXISTS public.study_community_reports (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id BIGINT NOT NULL REFERENCES public.study_community_posts(id) ON DELETE CASCADE,
  reporter_user_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'spam',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (post_id, reporter_user_id)
);

ALTER TABLE public.study_community_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_community_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read published study community posts" ON public.study_community_posts;
CREATE POLICY "Public read published study community posts"
  ON public.study_community_posts FOR SELECT
  USING (moderation_status = 'published');

REVOKE ALL ON public.study_community_reports FROM anon, authenticated;

-- 5. Refer & Earn Program + Serverless Rewards Ledger
CREATE TABLE IF NOT EXISTS public.user_referrals (
  user_id TEXT PRIMARY KEY,
  referral_code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.referral_claims (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  referrer_user_id TEXT NOT NULL,
  referee_user_id TEXT NOT NULL UNIQUE,
  referee_name TEXT NOT NULL DEFAULT 'Explorer',
  referral_code TEXT NOT NULL,
  referrer_points INTEGER NOT NULL DEFAULT 50,
  referee_points INTEGER NOT NULL DEFAULT 25,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_referral_claims_referrer
  ON public.referral_claims (referrer_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.user_reward_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL,
  points INTEGER NOT NULL,
  reason TEXT NOT NULL,
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_user_reward_ledger_user
  ON public.user_reward_ledger (user_id, created_at DESC);

ALTER TABLE public.user_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_reward_ledger ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.user_referrals FROM anon, authenticated;
REVOKE ALL ON public.referral_claims FROM anon, authenticated;
REVOKE ALL ON public.user_reward_ledger FROM anon, authenticated;
