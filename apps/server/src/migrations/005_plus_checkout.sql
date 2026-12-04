-- Verda Plus without Stripe's webhook: the checkout a user started, looked up at Stripe until it is paid or expires
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_checkout_id text;
