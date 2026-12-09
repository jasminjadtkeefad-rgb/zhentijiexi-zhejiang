CREATE TABLE IF NOT EXISTS auth_throttle (
  bucket BINARY(32) NOT NULL PRIMARY KEY,
  window_start DATETIME(3) NOT NULL,
  attempts INT UNSIGNED NOT NULL,
  KEY throttle_expiry (window_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
