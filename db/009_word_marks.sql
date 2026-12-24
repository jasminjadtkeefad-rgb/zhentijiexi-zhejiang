CREATE TABLE IF NOT EXISTS word_marks (
  user_id {{USER_ID_TYPE}} NOT NULL,
  word VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  color ENUM('yellow','green','blue','purple','pink') NOT NULL,
  PRIMARY KEY (user_id, word),
  CONSTRAINT word_marks_owner_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
