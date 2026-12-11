CREATE TABLE spaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  color text NOT NULL DEFAULT 'mint' CHECK (color IN ('mint','violet','amber','blue','rose')),
  discoverable boolean NOT NULL DEFAULT false,
  invite_code text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex'),
  filtered_words text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE space_members (
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','moderator','member')),
  notifications text NOT NULL DEFAULT 'all' CHECK (notifications IN ('all','mentions','muted')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);
CREATE UNIQUE INDEX space_owner ON space_members (space_id) WHERE role='owner';
CREATE INDEX space_members_user ON space_members (user_id, space_id);

CREATE TABLE space_bans (
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);

CREATE TABLE space_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  topic text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'Textkanäle',
  kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','announcement','forum','voice')),
  staff_only boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, name)
);
CREATE INDEX space_channels_space ON space_channels (space_id, position, created_at);

CREATE TABLE space_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  channel_id uuid NOT NULL REFERENCES space_channels(id) ON DELETE CASCADE,
  author_id uuid REFERENCES users(id) ON DELETE SET NULL,
  client_id uuid NOT NULL,
  body text NOT NULL,
  parent_id uuid REFERENCES space_messages(id) ON DELETE CASCADE,
  reply_id uuid REFERENCES space_messages(id) ON DELETE SET NULL,
  poll_options text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  pinned_at timestamptz,
  deleted_at timestamptz,
  UNIQUE (channel_id, author_id, client_id)
);
CREATE INDEX space_messages_history ON space_messages (channel_id, parent_id, seq DESC);
CREATE INDEX space_messages_search ON space_messages USING gin (body gin_trgm_ops) WHERE deleted_at IS NULL;

CREATE TABLE space_reactions (
  message_id uuid NOT NULL REFERENCES space_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji text NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);

CREATE TABLE space_poll_votes (
  message_id uuid NOT NULL REFERENCES space_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  choice integer NOT NULL,
  PRIMARY KEY (message_id, user_id)
);

CREATE TABLE space_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id uuid REFERENCES space_channels(id) ON DELETE SET NULL,
  uploader_id uuid REFERENCES users(id) ON DELETE SET NULL,
  message_id uuid UNIQUE REFERENCES space_messages(id) ON DELETE SET NULL,
  filename text NOT NULL,
  size integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX space_files_unattached ON space_files (created_at) WHERE message_id IS NULL;

CREATE TABLE space_reads (
  channel_id uuid NOT NULL REFERENCES space_channels(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seq bigint NOT NULL,
  PRIMARY KEY (channel_id, user_id)
);

CREATE TABLE space_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  message_id uuid NOT NULL REFERENCES space_messages(id) ON DELETE CASCADE,
  mentioned boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (space_id, user_id) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE,
  UNIQUE (message_id, user_id)
);
CREATE INDEX space_notifications_user ON space_notifications (user_id, created_at DESC);

ALTER TABLE calls ADD COLUMN space_channel_id uuid REFERENCES space_channels(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX space_voice_active ON calls (space_channel_id) WHERE space_channel_id IS NOT NULL AND status='active';
