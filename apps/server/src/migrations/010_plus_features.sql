-- "Später senden" (Verda Plus): end-to-end encrypted packets the sender's device handed over for later. The server
-- sends them at the chosen time, also while the sender's phone is off, and cannot read them.
CREATE TABLE IF NOT EXISTS scheduled_messages (
  id         uuid PRIMARY KEY,                      -- becomes the id of the message
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  chat_id    uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  packet     jsonb,                                 -- ciphertext only; removed once sent
  send_at    timestamptz NOT NULL,
  status     text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','sent','failed')),
  error      text,
  seq        bigint,
  sent_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scheduled_due ON scheduled_messages(send_at) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS scheduled_device ON scheduled_messages(device_id);

-- statuses watched in invisible mode (Verda Plus): remembered for the viewer, never shown to the poster
ALTER TABLE status_views ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;
