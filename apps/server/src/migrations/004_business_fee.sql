-- Verda Business accounts: legal and tax details, and the one-time setup fee that activates them.
-- Profiles that existed before stay active ("legacy"); new ones wait for the fee (or an admin) to be activated.
ALTER TABLE business_profiles ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE business_profiles ADD COLUMN IF NOT EXISTS billing jsonb NOT NULL DEFAULT '{}';
ALTER TABLE business_profiles ADD COLUMN IF NOT EXISTS activated_at timestamptz;
ALTER TABLE business_profiles ADD COLUMN IF NOT EXISTS activation_source text;
ALTER TABLE business_profiles ADD COLUMN IF NOT EXISTS stripe_session_id text;
ALTER TABLE business_profiles ADD COLUMN IF NOT EXISTS stripe_payment_id text;
UPDATE business_profiles SET activated_at = created_at, activation_source = 'legacy' WHERE activated_at IS NULL AND status = 'active';
DO $$ BEGIN
  ALTER TABLE business_profiles ADD CONSTRAINT business_profiles_status_check CHECK (status IN ('pending_payment', 'active', 'suspended'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
