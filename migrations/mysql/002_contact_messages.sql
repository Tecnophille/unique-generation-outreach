CREATE TABLE IF NOT EXISTS contact_messages (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL DEFAULT '',
  email VARCHAR(180) NOT NULL DEFAULT '',
  phone VARCHAR(40) NOT NULL DEFAULT '',
  subject VARCHAR(160) NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  source VARCHAR(40) NOT NULL DEFAULT 'website',
  status VARCHAR(20) NOT NULL DEFAULT 'new',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TIMESTAMP NULL DEFAULT NULL,
  KEY contact_messages_created_at_idx (created_at),
  KEY contact_messages_status_idx (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
