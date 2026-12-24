CREATE TABLE IF NOT EXISTS user_settings (
  user_id {{USER_ID_TYPE}} NOT NULL PRIMARY KEY,
  sidebar ENUM('expanded','collapsed') NULL,
  pos ENUM('off','on') NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT settings_owner_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
