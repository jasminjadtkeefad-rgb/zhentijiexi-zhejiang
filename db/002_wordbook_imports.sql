CREATE TABLE IF NOT EXISTS wordbook_imports (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  import_id uuid NOT NULL,
  added integer NOT NULL CHECK (added >= 0),
  PRIMARY KEY (user_id, import_id)
);
