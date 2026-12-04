-- Verda Plus: paid subscription (or free trial, or granted by an admin) for premium features
ALTER TABLE users ADD COLUMN IF NOT EXISTS plus_until timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS plus_source text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS plus_trial_used boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS plus_cancel_at_period_end boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_subscription_id text;
CREATE INDEX IF NOT EXISTS users_stripe_subscription_idx ON users (stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;
