-- Text messages + forgot password (2026-12-06). Run once on an existing water_station database
-- (a fresh import of schema.sql already has all of this):
--   C:\xampp\mysql\bin\mysql.exe -uroot water_station < database\migrations\2026-12-06_06_sms_and_password_reset.sql
-- Back up first:
--   C:\xampp\mysql\bin\mysqldump.exe -uroot water_station > database\backup_before_06.sql
--
-- What it adds (no existing rows are changed or deleted):
--   1. users.sms_updates: customers can turn order text messages off (on by default)
--   2. sms_messages: every text the system sends, with its delivery status
--   3. password_resets: one-time codes for "Forgot password"

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS sms_updates TINYINT(1) NOT NULL DEFAULT 1 AFTER privacy_consent_at;

CREATE TABLE IF NOT EXISTS sms_messages (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  user_id       INT NULL,
  order_id      INT NULL,
  phone         VARCHAR(20)  NOT NULL,
  purpose       ENUM('order_update','password_reset') NOT NULL,
  body          VARCHAR(480) NOT NULL,              -- reset codes are stored masked
  status        ENUM('queued','sent','logged','failed') NOT NULL DEFAULT 'queued',
  provider_ref  VARCHAR(100) NULL,
  error         VARCHAR(255) NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at       DATETIME NULL,
  KEY idx_sms_created (created_at),
  FOREIGN KEY (user_id)  REFERENCES users(id)  ON DELETE SET NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  code_hash   VARCHAR(255) NOT NULL,                -- the 6-digit code, hashed like a password
  expires_at  DATETIME NOT NULL,
  attempts    INT NOT NULL DEFAULT 0,
  used_at     DATETIME NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_reset_user (user_id, created_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
