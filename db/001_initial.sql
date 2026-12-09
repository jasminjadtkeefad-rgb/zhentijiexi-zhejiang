CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  username varchar(32) NOT NULL CHECK (username ~ '^[A-Za-z0-9_-]{3,32}$'),
  username_key varchar(32) GENERATED ALWAYS AS (lower(username COLLATE "C")) STORED UNIQUE,
  password_hash text NOT NULL,
  email text,
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS wordbook (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word varchar(256) NOT NULL,
  label varchar(256) NOT NULL,
  lemma varchar(256) NOT NULL DEFAULT '',
  pos varchar(64) NOT NULL DEFAULT '',
  gloss text NOT NULL DEFAULT '',
  zh_context text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, word)
);
CREATE INDEX IF NOT EXISTS wordbook_user_order_idx ON wordbook(user_id, id DESC);
