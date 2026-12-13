-- Server-side login throttle (2026-12-13). Run once on an existing water_station database
-- (a fresh import of schema.sql already has this):
--   C:\xampp\mysql\bin\mysql.exe -uroot water_station < database\migrations\2026-12-13_08_login_attempts.sql
-- Back up first:
--   C:\xampp\mysql\bin\mysqldump.exe -uroot water_station > database\backup_before_08.sql
--
-- What it adds (no existing rows are changed or deleted):
--   login_attempts: failed logins, so the brute-force brake can't be skipped by starting a new
--   session. Rows older than a day are removed automatically.

CREATE TABLE IF NOT EXISTS login_attempts (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  throttle_key  CHAR(64)    NOT NULL,                -- sha256 of the account (or of the unknown login typed)
  ip            VARCHAR(45) NOT NULL,
  created_at    TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_login_attempts_key (throttle_key, created_at),
  KEY idx_login_attempts_created (created_at)
);
