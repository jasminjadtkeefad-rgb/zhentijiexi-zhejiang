CREATE TABLE IF NOT EXISTS wordbook_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id {{USER_ID_TYPE}} NOT NULL,
  word VARCHAR(80) COLLATE utf8mb4_0900_bin NOT NULL,
  label VARCHAR(120) NOT NULL,
  lemma VARCHAR(256) NOT NULL DEFAULT '',
  pos VARCHAR(64) NOT NULL DEFAULT '',
  gloss VARCHAR(255) NULL,
  zh_context MEDIUMTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY wordbook_user_word_unique (user_id, word),
  KEY wordbook_user_order_idx (user_id, id DESC),
  CONSTRAINT wordbook_owner_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
