CREATE TABLE IF NOT EXISTS sessions (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id {{USER_ID_TYPE}} NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  KEY sessions_expires_at_idx (expires_at),
  CONSTRAINT sessions_owner_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
