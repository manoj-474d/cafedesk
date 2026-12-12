-- ============================================================================
-- Migration 011: Enterprise Row Level Security & Least-Privilege Hardening
-- Ensures all tables enforce RLS, blocks direct client writes to billing/admin/
-- private tables, protects profile roles & status from self-escalation, and
-- limits public reads strictly to non-sensitive public data.
-- ============================================================================

-- 1. Enable RLS across every application table (safe & idempotent)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'profiles',
    'subscription_plans',
    'user_subscriptions',
    'payments',
    'subscription_history',
    'user_login_events',
    'access_control_settings',
    'cafe_access_rules',
    'cafe_details',
    'cafe_premium_details',
    'admin_accounts',
    'admin_activity_logs',
    'cms_kv',
    'cafe_submissions',
    'places_api_logs',
    'analytics_events',
    'community_corrections',
    'cafe_reviews',
    'community_contributions',
    'user_points_ledger',
    'cafe_follows',
    'user_notifications',
    'user_preferences',
    'user_visit_checklists',
    'cafe_owners',
    'cafe_claim_requests',
    'owner_change_requests',
    'cafe_promotions',
    'user_achievements',
    'explorer_events',
    'user_saved_cafes',
    'user_crowd_reports',
    'user_expenses',
    'study_community_posts',
    'study_community_reports',
    'user_referrals',
    'referral_claims',
    'user_reward_ledger'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    END IF;
  END LOOP;
END $$;

-- 2. Protect profiles against self-escalation of role or account_status
DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    REVOKE ALL ON public.profiles FROM anon;
    REVOKE DELETE ON public.profiles FROM authenticated;
    GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.cafedesk_guard_profile_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Service-role (backend / Edge Worker) may manage account_status and role
  IF auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.role := 'member';
    NEW.account_status := 'active';
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      NEW.role := OLD.role;
    END IF;
    IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN
      NEW.account_status := OLD.account_status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_cafedesk_guard_profile_columns ON public.profiles;
    CREATE TRIGGER trg_cafedesk_guard_profile_columns
      BEFORE INSERT OR UPDATE ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.cafedesk_guard_profile_columns();
  END IF;
END $$;

-- 3. Lock down billing, subscriptions, and login events to backend writes + own-row SELECT
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'user_subscriptions',
    'payments',
    'subscription_history',
    'user_login_events'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', tbl);
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM authenticated', tbl);
      EXECUTE format('GRANT SELECT ON public.%I TO authenticated', tbl);
    END IF;
  END LOOP;
END $$;

-- 4. Lock down catalog / gating configuration / paid detail tables to read-only (service_role writes)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'subscription_plans',
    'access_control_settings',
    'cafe_access_rules',
    'cafe_details',
    'cafe_premium_details'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM anon, authenticated', tbl);
    END IF;
  END LOOP;
END $$;

-- 5. Lock down cms_kv (public SELECT excludes internal/admin prefixes; zero direct client writes)
DO $$
BEGIN
  IF to_regclass('public.cms_kv') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON public.cms_kv FROM anon, authenticated;
    DROP POLICY IF EXISTS "Public read cms kv" ON public.cms_kv;
    CREATE POLICY "Public read cms kv"
      ON public.cms_kv
      FOR SELECT
      TO anon, authenticated
      USING (
        key NOT LIKE 'secret_%'
        AND key NOT LIKE 'private_%'
        AND key NOT LIKE 'admin_%'
      );
  END IF;
END $$;

-- 6. Completely revoke direct anon & authenticated access from internal/backend-proxied tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'admin_accounts',
    'admin_activity_logs',
    'cafe_submissions',
    'places_api_logs',
    'analytics_events',
    'user_saved_cafes',
    'user_expenses',
    'user_referrals',
    'referral_claims',
    'user_reward_ledger',
    'study_community_reports',
    'user_points_ledger',
    'cafe_follows',
    'user_notifications',
    'user_preferences',
    'user_visit_checklists',
    'cafe_owners',
    'cafe_claim_requests',
    'owner_change_requests',
    'user_achievements',
    'explorer_events',
    'community_corrections'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Service role full access %s" ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE POLICY "Service role full access %s" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
        tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- 7. Community & promotion tables: zero direct client writes; public reads only approved rows
DO $$
BEGIN
  IF to_regclass('public.cafe_reviews') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON public.cafe_reviews FROM anon, authenticated;
  END IF;

  IF to_regclass('public.community_contributions') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON public.community_contributions FROM anon, authenticated;
  END IF;

  IF to_regclass('public.cafe_promotions') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON public.cafe_promotions FROM anon, authenticated;
    DROP POLICY IF EXISTS "Public view active promotions" ON public.cafe_promotions;
    CREATE POLICY "Public view active promotions"
      ON public.cafe_promotions
      FOR SELECT
      TO anon, authenticated
      USING (status = 'active');
  END IF;

  IF to_regclass('public.user_crowd_reports') IS NOT NULL THEN
    REVOKE ALL ON public.user_crowd_reports FROM anon, authenticated;
    DROP POLICY IF EXISTS "Service role full access user_crowd_reports" ON public.user_crowd_reports;
    CREATE POLICY "Service role full access user_crowd_reports"
      ON public.user_crowd_reports
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;

  IF to_regclass('public.study_community_posts') IS NOT NULL THEN
    REVOKE ALL ON public.study_community_posts FROM anon, authenticated;
    DROP POLICY IF EXISTS "Service role full access study_community_posts" ON public.study_community_posts;
    CREATE POLICY "Service role full access study_community_posts"
      ON public.study_community_posts
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
