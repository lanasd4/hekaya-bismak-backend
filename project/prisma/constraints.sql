-- Database-level rules from the ERD that Prisma's schema language cannot express.
-- Idempotent: run after every `prisma db push` / `prisma migrate dev` with:  npm run db:constraints

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_role_valid') THEN
    ALTER TABLE users ADD CONSTRAINT users_role_valid CHECK (role IN ('parent','narrator','editor','school_admin','admin'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_locale_valid') THEN
    ALTER TABLE users ADD CONSTRAINT users_locale_valid CHECK (locale IN ('ar','en'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'children_gender_valid') THEN
    ALTER TABLE children ADD CONSTRAINT children_gender_valid CHECK (gender IS NULL OR gender IN ('boy','girl'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'children_birth_year_valid') THEN
    ALTER TABLE children ADD CONSTRAINT children_birth_year_valid CHECK (birth_year BETWEEN 2005 AND 2100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'categories_kind_valid') THEN
    ALTER TABLE story_categories ADD CONSTRAINT categories_kind_valid CHECK (kind IN ('theme','value'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'templates_locale_valid') THEN
    ALTER TABLE story_templates ADD CONSTRAINT templates_locale_valid CHECK (locale IN ('ar','en'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'templates_age_valid') THEN
    ALTER TABLE story_templates ADD CONSTRAINT templates_age_valid CHECK (age_min >= 0 AND age_max >= age_min AND duration_min > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_kind_valid') THEN
    ALTER TABLE pricing_plans ADD CONSTRAINT plans_kind_valid CHECK (kind IN ('single_story','subscription','school_package','print_card'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_values_valid') THEN
    ALTER TABLE pricing_plans ADD CONSTRAINT plans_values_valid CHECK (price >= 0 AND stories_included >= 0 AND (kind <> 'subscription' OR period_days > 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_status_valid') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_status_valid CHECK (status IN ('pending','paid','failed','refunded','cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_total_valid') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_total_valid CHECK (total >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_values_valid') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_values_valid CHECK (quantity > 0 AND unit_price >= 0 AND line_total >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_status_valid') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_status_valid CHECK (status IN ('initiated','succeeded','failed','refunded') AND amount >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credits_usage_valid') THEN
    ALTER TABLE credits ADD CONSTRAINT credits_usage_valid CHECK (granted > 0 AND used >= 0 AND used <= granted);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credits_source_valid') THEN
    ALTER TABLE credits ADD CONSTRAINT credits_source_valid CHECK (source IN ('purchase','gift','school_package','admin_grant'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_status_valid') THEN
    ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_status_valid CHECK (status IN ('active','paused','cancelled','expired'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_period_valid') THEN
    ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_period_valid CHECK (current_period_end > current_period_start);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deliveries_status_valid') THEN
    ALTER TABLE subscription_deliveries ADD CONSTRAINT deliveries_status_valid CHECK (status IN ('pending','delivered','skipped') AND period_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gift_status_valid') THEN
    ALTER TABLE gift_cards ADD CONSTRAINT gift_status_valid CHECK (status IN ('active','redeemed','expired','cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'org_type_valid') THEN
    ALTER TABLE organizations ADD CONSTRAINT org_type_valid CHECK (type IN ('school','nursery'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'org_status_valid') THEN
    ALTER TABLE organizations ADD CONSTRAINT org_status_valid CHECK (status IN ('pending','active','suspended'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'requests_status_valid') THEN
    ALTER TABLE story_requests ADD CONSTRAINT requests_status_valid CHECK (status IN ('draft','pending','generating_script','script_review','generating_media','media_review','published','failed','cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'requests_audience_valid') THEN
    ALTER TABLE story_requests ADD CONSTRAINT requests_audience_valid CHECK ((child_id IS NOT NULL)::int + (classroom_id IS NOT NULL)::int <= 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'requests_duration_valid') THEN
    ALTER TABLE story_requests ADD CONSTRAINT requests_duration_valid CHECK (duration_minutes BETWEEN 1 AND 30);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stories_status_valid') THEN
    ALTER TABLE stories ADD CONSTRAINT stories_status_valid CHECK (status IN ('pending_review','published','rejected') AND duration_seconds > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'qr_values_valid') THEN
    ALTER TABLE quality_reviews ADD CONSTRAINT qr_values_valid CHECK (stage IN ('script','audio') AND verdict IN ('approved','rejected'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'print_status_valid') THEN
    ALTER TABLE print_cards ADD CONSTRAINT print_status_valid CHECK (status IN ('awaiting_payment','queued','printed','shipped','delivered','cancelled') AND quantity BETWEEN 1 AND 50);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'listen_via_valid') THEN
    ALTER TABLE listening_events ADD CONSTRAINT listen_via_valid CHECK (via IN ('app','qr','share') AND seconds >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_gift_discount_valid') THEN
    ALTER TABLE pricing_plans ADD CONSTRAINT plans_gift_discount_valid CHECK (gift_discount_percent BETWEEN 0 AND 90);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'requests_cover_color_valid') THEN
    ALTER TABLE story_requests ADD CONSTRAINT requests_cover_color_valid CHECK (cover_color IS NULL OR cover_color ~ '^#[0-9A-Fa-f]{6}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stories_position_valid') THEN
    ALTER TABLE stories ADD CONSTRAINT stories_position_valid CHECK (last_position_seconds >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chapters_valid') THEN
    ALTER TABLE story_chapters ADD CONSTRAINT chapters_valid CHECK ("position" >= 1 AND start_seconds >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_rating_range') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_rating_range CHECK (rating BETWEEN 1 AND 5);
  END IF;
END $$;

-- A story request is for ONE audience: a child OR a classroom (a subscription/gift flow always has one of them).
-- One LIVE subscription per child (cancelled / expired ones do not count).
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_one_live_per_child ON subscriptions (child_id) WHERE status IN ('active', 'paused');

-- Fast "contains" search in the template catalogue
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS templates_title_trgm ON story_templates USING gin (title gin_trgm_ops);
