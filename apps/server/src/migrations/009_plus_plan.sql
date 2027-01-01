-- Verda Plus by the month or by the year: which one the running subscription is ('month' | 'year')
ALTER TABLE users ADD COLUMN IF NOT EXISTS plus_plan text;
