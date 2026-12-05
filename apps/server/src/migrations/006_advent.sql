-- The Advent calendar (lib/advent.ts): the doors each user has opened, per year, and what a door's gift brought
CREATE TABLE IF NOT EXISTS advent_doors (
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year      int  NOT NULL,
  day       int  NOT NULL CHECK (day BETWEEN 1 AND 24),
  opened_at timestamptz NOT NULL DEFAULT now(),
  gift      jsonb,
  PRIMARY KEY (user_id, year, day)
);
