CREATE TABLE IF NOT EXISTS d1_accounts (
  legacy_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id {{USER_ID_TYPE}} NOT NULL UNIQUE,
  username VARCHAR(96) NOT NULL,
  username_norm VARCHAR(96) COLLATE utf8mb4_0900_bin NOT NULL UNIQUE,
  source_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_updated_at DATETIME NOT NULL,
  last_login_at DATETIME NULL,
  email VARCHAR(254) NULL,
  email_verified_at DATETIME NULL,
  data_revision INT UNSIGNED NULL,
  data_updated_at DATETIME NULL,
  CONSTRAINT d1_account_owner_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
