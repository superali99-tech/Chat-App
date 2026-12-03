-- Verda Messenger – initial schema
-- Private message CONTENT is never stored in plaintext: messages carry only E2EE ciphertext
-- (deleted after delivery) plus routing metadata.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ───────────────────────────── Users & profiles ─────────────────────────────
CREATE TABLE users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone            text NOT NULL UNIQUE,              -- E.164
  username         citext UNIQUE,
  display_name     text NOT NULL DEFAULT '',
  about            text NOT NULL DEFAULT '',
  avatar_url       text,
  avatar_thumb_url text,
  role             text NOT NULL DEFAULT 'user' CHECK (role IN ('user','support','moderator','admin','superadmin')),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','restricted','banned','deleting')),
  status_reason    text,
  restricted_until timestamptz,
  deletion_requested_at timestamptz,
  two_step_pin_hash text,
  two_step_email   text,
  birth_year       int,
  is_business      boolean NOT NULL DEFAULT false,
  verified         boolean NOT NULL DEFAULT false,
  locale           text NOT NULL DEFAULT 'de',
  contact_token    text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(12), 'hex'), -- personal QR code
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz
);
CREATE INDEX users_display_name_trgm ON users USING gin (display_name gin_trgm_ops);
CREATE INDEX users_username_trgm ON users USING gin ((username::text) gin_trgm_ops);

CREATE TABLE user_privacy (
  user_id          uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_seen        text NOT NULL DEFAULT 'everyone' CHECK (last_seen IN ('everyone','contacts','contacts_except','nobody')),
  online           text NOT NULL DEFAULT 'everyone' CHECK (online IN ('everyone','same_as_last_seen')),
  profile_photo    text NOT NULL DEFAULT 'everyone' CHECK (profile_photo IN ('everyone','contacts','contacts_except','nobody')),
  about            text NOT NULL DEFAULT 'everyone' CHECK (about IN ('everyone','contacts','contacts_except','nobody')),
  status_audience  text NOT NULL DEFAULT 'contacts' CHECK (status_audience IN ('contacts','contacts_except','only_share_with')),
  groups_add       text NOT NULL DEFAULT 'everyone' CHECK (groups_add IN ('everyone','contacts','contacts_except')),
  read_receipts    boolean NOT NULL DEFAULT true,
  silence_unknown_callers boolean NOT NULL DEFAULT false,
  protect_ip_in_calls boolean NOT NULL DEFAULT false,
  disappearing_default int NOT NULL DEFAULT 0,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- exceptions/inclusion lists for privacy settings ('last_seen','profile_photo','about','groups_add','status_except','status_only')
CREATE TABLE privacy_lists (
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  setting   text NOT NULL,
  target_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, setting, target_id)
);

CREATE TABLE user_settings (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data       jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Youth protection & optional parental controls
CREATE TABLE guardian_links (
  child_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guardian_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','revoked')),
  restrictions jsonb NOT NULL DEFAULT '{"aiDisabled":true,"contactsOnly":true,"channelsDisabled":false}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, guardian_id)
);

-- ───────────────────────────── Auth, devices, sessions ─────────────────────────────
CREATE TABLE devices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              text NOT NULL DEFAULT '',
  platform          text NOT NULL DEFAULT 'web',
  identity_key      bytea,
  signing_key       bytea,
  identity_sig      bytea,
  signed_prekey_id  int,
  signed_prekey     bytea,
  signed_prekey_sig bytea,
  created_at        timestamptz NOT NULL DEFAULT now(),
  last_active_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at        timestamptz
);
CREATE INDEX devices_user ON devices(user_id) WHERE revoked_at IS NULL;

CREATE TABLE one_time_prekeys (
  device_id  uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  key_id     int NOT NULL,
  public_key bytea NOT NULL,
  PRIMARY KEY (device_id, key_id)
);

CREATE TABLE sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id          uuid REFERENCES devices(id) ON DELETE CASCADE,
  guest_name         text,
  refresh_token_hash text NOT NULL UNIQUE,
  ip                 text,
  user_agent         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_used_at       timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  revoked_at         timestamptz
);
CREATE INDEX sessions_user ON sessions(user_id) WHERE revoked_at IS NULL;

CREATE TABLE otp_codes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone      text NOT NULL,
  purpose    text NOT NULL CHECK (purpose IN ('login','change_number','delete_account')),
  code_hash  text NOT NULL,
  attempts   int NOT NULL DEFAULT 0,
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone ON otp_codes(phone, created_at DESC);

CREATE TABLE passkeys (
  id          text PRIMARY KEY,               -- credential id (base64url)
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key  bytea NOT NULL,
  counter     bigint NOT NULL DEFAULT 0,
  transports  text[] NOT NULL DEFAULT '{}',
  name        text NOT NULL DEFAULT 'Passkey',
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX passkeys_user ON passkeys(user_id);

-- pending QR device links (new device shows QR, existing device approves)
CREATE TABLE device_links (
  token       text PRIMARY KEY,
  link_pub    bytea NOT NULL,               -- new device's ephemeral X25519 public key
  user_id     uuid REFERENCES users(id) ON DELETE CASCADE,
  approved_by_device uuid REFERENCES devices(id) ON DELETE SET NULL,
  transfer_media_id uuid,                   -- encrypted history bundle
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','completed','expired')),
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────────── Contacts, blocks, reports ─────────────────────────────
CREATE TABLE contacts (
  owner_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone           text NOT NULL,
  contact_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  name            text NOT NULL,
  is_favorite     boolean NOT NULL DEFAULT false,
  notify_settings jsonb NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, phone)
);
CREATE INDEX contacts_contact_user ON contacts(contact_user_id);

CREATE TABLE blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,
  target_type text NOT NULL CHECK (target_type IN ('user','group','channel','channel_post','status','business','community')),
  target_id   uuid NOT NULL,
  reason      text NOT NULL,
  details     text NOT NULL DEFAULT '',
  -- messages the reporter chose to forward (decrypted on their device, voluntarily shared)
  evidence    jsonb NOT NULL DEFAULT '[]',
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_review','resolved','rejected')),
  assigned_to uuid REFERENCES users(id) ON DELETE SET NULL,
  resolution  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX reports_status ON reports(status, created_at DESC);
CREATE INDEX reports_target ON reports(target_type, target_id);

-- ───────────────────────────── Media ─────────────────────────────
CREATE TABLE media (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  kind        text NOT NULL CHECK (kind IN ('e2ee','public','backup','transfer')),
  mime        text NOT NULL DEFAULT 'application/octet-stream',
  size        bigint NOT NULL,
  storage_key text NOT NULL,
  sha256      text,
  width       int,
  height      int,
  thumb_key   text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz
);
CREATE INDEX media_expires ON media(expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX media_owner ON media(owner_id);

-- ───────────────────────────── Communities ─────────────────────────────
CREATE TABLE communities (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  description  text NOT NULL DEFAULT '',
  avatar_url   text,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  invite_code  text UNIQUE DEFAULT encode(gen_random_bytes(9), 'hex'),
  settings     jsonb NOT NULL DEFAULT '{"membersCanSuggestGroups":true}',
  announcement_chat_id uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE community_members (
  community_id uuid NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         text NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin','owner')),
  muted_until  timestamptz,
  joined_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, user_id)
);

-- ───────────────────────────── Chats & groups ─────────────────────────────
CREATE TABLE chats (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type                 text NOT NULL CHECK (type IN ('direct','group','self')),
  direct_key           text UNIQUE,                 -- "<uuidA>:<uuidB>" sorted, for direct/self chats
  name                 text,
  description          text NOT NULL DEFAULT '',
  avatar_url           text,
  rules                text NOT NULL DEFAULT '',
  community_id         uuid REFERENCES communities(id) ON DELETE SET NULL,
  is_announcement      boolean NOT NULL DEFAULT false,
  settings             jsonb NOT NULL DEFAULT '{"onlyAdminsSend":false,"onlyAdminsEditInfo":false,"approveNewMembers":false,"mentionAll":"admins","membersCanInvite":true}',
  invite_code          text UNIQUE,
  disappearing_seconds int NOT NULL DEFAULT 0,
  last_seq             bigint NOT NULL DEFAULT 0,
  last_message_at      timestamptz,
  created_by           uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  max_members          int NOT NULL DEFAULT 1024
);
CREATE INDEX chats_community ON chats(community_id);
ALTER TABLE communities ADD CONSTRAINT communities_announcement_fk FOREIGN KEY (announcement_chat_id) REFERENCES chats(id) ON DELETE SET NULL;

CREATE TABLE chat_members (
  chat_id        uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role           text NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin','owner')),
  added_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  joined_at      timestamptz NOT NULL DEFAULT now(),
  left_at        timestamptz,
  -- per-user chat state (synced across devices)
  last_read_seq  bigint NOT NULL DEFAULT 0,
  cleared_seq    bigint NOT NULL DEFAULT 0,
  hidden_before_seq bigint NOT NULL DEFAULT 0,       -- deleted chat: hide history up to this seq
  muted_until    timestamptz,
  archived       boolean NOT NULL DEFAULT false,
  pinned_at      timestamptz,
  locked         boolean NOT NULL DEFAULT false,
  is_favorite    boolean NOT NULL DEFAULT false,
  marked_unread  boolean NOT NULL DEFAULT false,
  wallpaper      text,
  theme_color    text,
  notify_settings jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX chat_members_user ON chat_members(user_id) WHERE left_at IS NULL;

CREATE TABLE chat_join_requests (
  chat_id    uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (chat_id, user_id)
);

-- user-defined chat lists ("Individuelle Chatlisten")
CREATE TABLE chat_lists (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name      text NOT NULL,
  chat_ids  uuid[] NOT NULL DEFAULT '{}',
  position  int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE broadcast_lists (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          text NOT NULL,
  recipient_ids uuid[] NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────────── Messages (E2EE routing) ─────────────────────────────
CREATE TABLE messages (
  id               uuid PRIMARY KEY,                -- generated by the sending client (idempotency)
  chat_id          uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  seq              bigint NOT NULL,
  sender_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  sender_device_id uuid,
  kind             text NOT NULL CHECK (kind IN ('pairwise','group','system','business')),
  class            text NOT NULL DEFAULT 'content' CHECK (class IN ('content','control')),
  payload          text,                            -- sender-key ciphertext (group) — removed after delivery
  system           jsonb,                           -- system events (member added, …) and business auto messages
  mentions         uuid[],
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz,
  deleted_at       timestamptz,
  UNIQUE (chat_id, seq)
);
CREATE INDEX messages_expires ON messages(expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX messages_created ON messages(created_at);

-- one row per recipient device; envelope = pairwise ciphertext for that device (nullable for group messages)
CREATE TABLE message_deliveries (
  message_id   uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  device_id    uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  envelope_type smallint,
  envelope     text,
  delivered_at timestamptz,
  PRIMARY KEY (message_id, device_id)
);
CREATE INDEX deliveries_pending ON message_deliveries(device_id, message_id) WHERE delivered_at IS NULL;

-- user-level receipts (for ticks and "message info")
CREATE TABLE message_receipts (
  message_id   uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delivered_at timestamptz,
  read_at      timestamptz,
  played_at    timestamptz,
  PRIMARY KEY (message_id, user_id)
);

-- ───────────────────────────── Calls ─────────────────────────────
CREATE TABLE calls (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id      uuid REFERENCES chats(id) ON DELETE SET NULL,
  initiator_id uuid REFERENCES users(id) ON DELETE SET NULL,
  media        text NOT NULL DEFAULT 'audio' CHECK (media IN ('audio','video')),
  is_group     boolean NOT NULL DEFAULT false,
  link_code    text UNIQUE,
  link_expires_at timestamptz,
  status       text NOT NULL DEFAULT 'ringing' CHECK (status IN ('scheduled','ringing','active','ended','missed','declined')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  ended_at     timestamptz
);
CREATE INDEX calls_chat ON calls(chat_id);

CREATE TABLE call_participants (
  call_id    uuid NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  guest_id   text,
  guest_name text,
  status     text NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing','joined','left','missed','declined')),
  invited_at timestamptz NOT NULL DEFAULT now(),
  joined_at  timestamptz,
  left_at    timestamptz,
  hidden     boolean NOT NULL DEFAULT false        -- removed from the user's call log
);
CREATE UNIQUE INDEX call_participants_user ON call_participants(call_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX call_participants_guest ON call_participants(call_id, guest_id) WHERE guest_id IS NOT NULL;
CREATE INDEX call_participants_by_user ON call_participants(user_id, invited_at DESC);

-- ───────────────────────────── Status (stories) ─────────────────────────────
CREATE TABLE statuses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        text NOT NULL CHECK (type IN ('text','image','video','voice','music','gif','sticker','question')),
  text        text NOT NULL DEFAULT '',
  background  text,
  font        text,
  media_url   text,
  media_mime  text,
  duration_ms int,
  music       jsonb,          -- {title, artist, lyrics}
  question    text,
  mentions    uuid[] NOT NULL DEFAULT '{}',
  audience    jsonb NOT NULL, -- snapshot: {mode, list}
  external_share jsonb,       -- optional links to other networks
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '24 hours'
);
CREATE INDEX statuses_user ON statuses(user_id, created_at DESC);
CREATE INDEX statuses_expires ON statuses(expires_at);

CREATE TABLE status_views (
  status_id uuid NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  liked     boolean NOT NULL DEFAULT false,
  answer    text,
  PRIMARY KEY (status_id, viewer_id)
);

CREATE TABLE status_mutes (
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, muted_user_id)
);

-- ───────────────────────────── Channels ─────────────────────────────
CREATE TABLE channels (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  handle        citext UNIQUE,
  name          text NOT NULL,
  description   text NOT NULL DEFAULT '',
  avatar_url    text,
  is_public     boolean NOT NULL DEFAULT true,
  invite_code   text UNIQUE DEFAULT encode(gen_random_bytes(9), 'hex'),
  reactions     text NOT NULL DEFAULT 'any' CHECK (reactions IN ('any','default','none')),
  verified      boolean NOT NULL DEFAULT false,
  suspended     boolean NOT NULL DEFAULT false,
  suspended_reason text,
  paid          jsonb,          -- optional paid subscription config {priceCents,currency}
  follower_count int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX channels_name_trgm ON channels USING gin (name gin_trgm_ops);

CREATE TABLE channel_admins (
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL DEFAULT 'admin' CHECK (role IN ('owner','admin')),
  PRIMARY KEY (channel_id, user_id)
);

CREATE TABLE channel_followers (
  channel_id  uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted       boolean NOT NULL DEFAULT false,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  followed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX channel_followers_user ON channel_followers(user_id);

CREATE TABLE channel_posts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id  uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  author_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  type        text NOT NULL DEFAULT 'text' CHECK (type IN ('text','image','video','poll','question','file','voice')),
  text        text NOT NULL DEFAULT '',
  media_url   text,
  media_mime  text,
  poll        jsonb,      -- {question, options:[..], multiple}
  views       int NOT NULL DEFAULT 0,
  shares      int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  edited_at   timestamptz,
  deleted_at  timestamptz
);
CREATE INDEX channel_posts_channel ON channel_posts(channel_id, created_at DESC);

CREATE TABLE channel_post_reactions (
  post_id uuid NOT NULL REFERENCES channel_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji   text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE channel_poll_votes (
  post_id uuid NOT NULL REFERENCES channel_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  options int[] NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE channel_answers (
  post_id uuid NOT NULL REFERENCES channel_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE channel_post_views (
  post_id uuid NOT NULL REFERENCES channel_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE verification_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type text NOT NULL CHECK (target_type IN ('channel','business')),
  target_id   uuid NOT NULL,
  submitted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  legal_name  text NOT NULL,
  website     text,
  contact_email text,
  evidence    text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewer_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewer_note text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz
);

-- ───────────────────────────── Notifications / push ─────────────────────────────
CREATE TABLE push_subscriptions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  uuid REFERENCES devices(id) ON DELETE CASCADE,
  provider   text NOT NULL CHECK (provider IN ('webpush','fcm','apns','apns_voip')),
  token      text NOT NULL,          -- FCM/APNs token or WebPush endpoint
  keys       jsonb,                  -- WebPush p256dh/auth
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, token)
);
CREATE INDEX push_user ON push_subscriptions(user_id);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,   -- NULL = system-wide
  type       text NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL DEFAULT '',
  data       jsonb NOT NULL DEFAULT '{}',
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications(user_id, created_at DESC);

-- ───────────────────────────── Backups ─────────────────────────────
CREATE TABLE backups (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  media_id   uuid NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  size       bigint NOT NULL,
  hint       text,                       -- non-secret info (e.g. "passphrase" | "recovery key")
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────────── AI assistant ─────────────────────────────
CREATE TABLE ai_conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      text NOT NULL DEFAULT 'Neue Unterhaltung',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_conversations_user ON ai_conversations(user_id, updated_at DESC);

CREATE TABLE ai_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('user','assistant')),
  content         jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_messages_conv ON ai_messages(conversation_id, created_at);

CREATE TABLE ai_usage (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        date NOT NULL DEFAULT current_date,
  requests   int NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

-- ───────────────────────────── Business ─────────────────────────────
CREATE TABLE business_profiles (
  user_id      uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  category     text NOT NULL DEFAULT '',
  description  text NOT NULL DEFAULT '',
  address      text NOT NULL DEFAULT '',
  latitude     double precision,
  longitude    double precision,
  hours        jsonb NOT NULL DEFAULT '{}',     -- {"mon":[["09:00","18:00"]], ... , "timezone":"Europe/Berlin"}
  website      text,
  email        text,
  verified     boolean NOT NULL DEFAULT false,
  greeting     jsonb NOT NULL DEFAULT '{"enabled":false,"text":""}',
  away         jsonb NOT NULL DEFAULT '{"enabled":false,"text":"","mode":"outside_hours"}',
  quick_replies jsonb NOT NULL DEFAULT '[]',     -- [{shortcut, text}]
  payments     jsonb NOT NULL DEFAULT '{"enabled":false}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE business_staff (
  business_id uuid NOT NULL REFERENCES business_profiles(user_id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        text NOT NULL DEFAULT 'agent' CHECK (role IN ('manager','agent')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, user_id)
);

CREATE TABLE products (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  uuid NOT NULL REFERENCES business_profiles(user_id) ON DELETE CASCADE,
  name         text NOT NULL,
  description  text NOT NULL DEFAULT '',
  price_cents  int NOT NULL CHECK (price_cents >= 0),
  currency     text NOT NULL DEFAULT 'EUR',
  images       text[] NOT NULL DEFAULT '{}',
  variants     jsonb NOT NULL DEFAULT '[]',   -- [{name, options:[{label, priceDeltaCents}]}]
  sku          text,
  url          text,
  available    boolean NOT NULL DEFAULT true,
  hidden       boolean NOT NULL DEFAULT false,
  position     int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX products_business ON products(business_id, position);

CREATE TABLE orders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number       bigserial UNIQUE,
  business_id  uuid NOT NULL REFERENCES business_profiles(user_id) ON DELETE CASCADE,
  customer_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  items        jsonb NOT NULL,       -- [{productId, name, variant, qty, unitPriceCents}]
  total_cents  int NOT NULL,
  currency     text NOT NULL DEFAULT 'EUR',
  note         text NOT NULL DEFAULT '',
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','preparing','shipped','completed','cancelled')),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','pending','paid','refunded')),
  payment_ref  text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_business ON orders(business_id, created_at DESC);
CREATE INDEX orders_customer ON orders(customer_id, created_at DESC);

CREATE TABLE business_labels (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES business_profiles(user_id) ON DELETE CASCADE,
  name        text NOT NULL,
  color       text NOT NULL DEFAULT '#25a36f'
);

CREATE TABLE business_customer_labels (
  business_id uuid NOT NULL REFERENCES business_profiles(user_id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label_id    uuid NOT NULL REFERENCES business_labels(id) ON DELETE CASCADE,
  PRIMARY KEY (business_id, customer_id, label_id)
);

CREATE TABLE business_customers (
  business_id uuid NOT NULL REFERENCES business_profiles(user_id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note        text NOT NULL DEFAULT '',
  first_contact_at timestamptz NOT NULL DEFAULT now(),
  last_contact_at  timestamptz NOT NULL DEFAULT now(),
  greeted_at  timestamptz,
  away_sent_at timestamptz,
  PRIMARY KEY (business_id, customer_id)
);

CREATE TABLE business_stats (
  business_id uuid NOT NULL REFERENCES business_profiles(user_id) ON DELETE CASCADE,
  day         date NOT NULL DEFAULT current_date,
  messages_in int NOT NULL DEFAULT 0,
  messages_out int NOT NULL DEFAULT 0,
  catalog_views int NOT NULL DEFAULT 0,
  orders      int NOT NULL DEFAULT 0,
  revenue_cents bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, day)
);

-- ───────────────────────────── Support, admin, audit ─────────────────────────────
CREATE TABLE support_tickets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  kind        text NOT NULL DEFAULT 'support' CHECK (kind IN ('support','bug','complaint','feedback')),
  subject     text NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','answered','closed')),
  priority    text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assigned_to uuid REFERENCES users(id) ON DELETE SET NULL,
  meta        jsonb NOT NULL DEFAULT '{}',     -- app version, platform, ...
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_status ON support_tickets(status, updated_at DESC);

CREATE TABLE support_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id  uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  is_staff   boolean NOT NULL DEFAULT false,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE announcements (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL DEFAULT 'info' CHECK (kind IN ('info','warning','update','maintenance','feature')),
  title      text NOT NULL,
  body       text NOT NULL DEFAULT '',
  version    text,
  url        text,
  active     boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);

CREATE TABLE feature_flags (
  key         text PRIMARY KEY,
  enabled     boolean NOT NULL DEFAULT true,
  description text NOT NULL DEFAULT '',
  rollout     int NOT NULL DEFAULT 100 CHECK (rollout BETWEEN 0 AND 100),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE system_settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE audit_logs (
  id         bigserial PRIMARY KEY,
  actor_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  action     text NOT NULL,
  target_type text,
  target_id  text,
  details    jsonb NOT NULL DEFAULT '{}',
  ip         text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created ON audit_logs(created_at DESC);

CREATE TABLE security_events (
  id         bigserial PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL,     -- login, login_failed, otp_failed, pin_failed, device_linked, device_revoked, ...
  ip         text,
  user_agent text,
  details    jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_events_user ON security_events(user_id, created_at DESC);
CREATE INDEX security_events_created ON security_events(created_at DESC);

-- phishing / spam protection: admin-maintained domain blocklist, checked on the client
CREATE TABLE blocked_domains (
  domain     text PRIMARY KEY,
  reason     text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- daily aggregated metadata (no content) for the admin dashboard
CREATE TABLE stats_daily (
  day        date PRIMARY KEY,
  messages   bigint NOT NULL DEFAULT 0,
  media_bytes bigint NOT NULL DEFAULT 0,
  calls      int NOT NULL DEFAULT 0,
  signups    int NOT NULL DEFAULT 0
);

INSERT INTO feature_flags (key, description) VALUES
  ('ai', 'KI-Assistent'),
  ('channels', 'Kanäle'),
  ('communities', 'Communitys'),
  ('status', 'Status'),
  ('business', 'Business-Funktionen'),
  ('group_calls', 'Gruppenanrufe'),
  ('call_links', 'Anruflinks & Gastanrufe'),
  ('gifs', 'GIF-Suche'),
  ('link_previews', 'Linkvorschauen'),
  ('backups', 'Cloud-Backups');

INSERT INTO system_settings (key, value) VALUES
  ('maintenance', '{"enabled":false,"message":""}');
