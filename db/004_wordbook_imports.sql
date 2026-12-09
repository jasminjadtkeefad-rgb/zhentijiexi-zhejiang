CREATE TABLE IF NOT EXISTS wordbook_imports (
  user_id {{USER_ID_TYPE}} NOT NULL,
  import_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  added INT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, import_id),
  CONSTRAINT wordbook_import_owner_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
