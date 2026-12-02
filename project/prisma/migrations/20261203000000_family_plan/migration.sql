ALTER TABLE "pricing_plans" ADD COLUMN "is_family" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "subscriptions" ALTER COLUMN "child_id" DROP NOT NULL;

ALTER TABLE credits DROP CONSTRAINT credits_source_valid;
ALTER TABLE credits ADD CONSTRAINT credits_source_valid CHECK (source IN ('purchase','gift','school_package','admin_grant','subscription'));

-- one live family subscription per user
CREATE UNIQUE INDEX subscriptions_one_live_family_per_user ON subscriptions (user_id) WHERE child_id IS NULL AND status IN ('active', 'paused');
