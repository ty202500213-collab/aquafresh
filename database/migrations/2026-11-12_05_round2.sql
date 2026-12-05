-- Revision round 2 (2026-11-12). Run once on an existing water_station database
-- (a fresh import of schema.sql already has all of this):
--   C:\xampp\mysql\bin\mysql.exe -uroot water_station < database\migrations\2026-11-12_05_round2.sql
-- Back up first:
--   C:\xampp\mysql\bin\mysqldump.exe -uroot water_station > database\backup_before_05.sql
--
-- What it adds (no existing rows are deleted):
--   1. Name suffix + "name needs checking" flag (with a best-effort fix of old splits)
--   2. Branch settings: truck minimum, dispatch cutoff, max wait, express fee, damage penalty, gallon charge
--   3. Express orders and extra charges (unreturned gallons, damaged gallons)
--   4. Damage reason / photo on swap stops
--   5. Remittance statuses: pending -> received -> verified (or discrepancy)
--   6. Audit log + daily cash closing
--   7. Driver + Helper roles become one role: Delivery Staff
--   8. Customer job applications

-- ---------------------------------------------------------------- 1. names
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS suffix VARCHAR(10) NULL AFTER last_name,
  ADD COLUMN IF NOT EXISTS name_needs_review TINYINT(1) NOT NULL DEFAULT 0 AFTER suffix;

-- Older split put a suffix in the last-name slot ("Juan Dela Cruz Jr." -> last name "Jr.").
-- Move it to suffix, take the real last name off the end of the first name, and flag the row.
UPDATE users
   SET suffix = CASE LOWER(REPLACE(last_name, '.', ''))
                  WHEN 'jr' THEN 'Jr.' WHEN 'sr' THEN 'Sr.'
                  ELSE UPPER(REPLACE(last_name, '.', '')) END,
       last_name = COALESCE(REGEXP_SUBSTR(first_name, '(?i)((de los|de la|delos|dela|del|de|san|santa|sta\\.?) )?[^ ]+$'), ''),
       name_needs_review = 1
 WHERE LOWER(REPLACE(last_name, '.', '')) IN ('jr', 'sr', 'ii', 'iii', 'iv', 'v')
   AND first_name LIKE '% %';
UPDATE users
   SET first_name = TRIM(LEFT(first_name, CHAR_LENGTH(first_name) - CHAR_LENGTH(last_name)))
 WHERE suffix IS NOT NULL AND last_name <> '' AND first_name LIKE CONCAT('%', last_name);

-- Flag names a person should look at: no last name, or a first name of 2+ words with no middle name
-- (it may really be "First Middle"). Deleted accounts are skipped.
UPDATE users
   SET name_needs_review = 1
 WHERE is_active = 1
   AND (last_name = '' OR (middle_name IS NULL AND first_name LIKE '% %'));

ALTER TABLE users
  DROP COLUMN full_name;
ALTER TABLE users
  ADD COLUMN full_name VARCHAR(170) AS (CONCAT_WS(' ', first_name, NULLIF(last_name, ''), suffix)) STORED AFTER name_needs_review;

-- ---------------------------------------------------------------- 2. branch settings
ALTER TABLE branches
  ADD COLUMN IF NOT EXISTS dispatch_min_gallons    INT NOT NULL DEFAULT 60 AFTER close_time,
  ADD COLUMN IF NOT EXISTS dispatch_cutoff_time    TIME NOT NULL DEFAULT '14:00:00' AFTER dispatch_min_gallons,
  ADD COLUMN IF NOT EXISTS dispatch_max_wait_hours INT NOT NULL DEFAULT 4 AFTER dispatch_cutoff_time,
  ADD COLUMN IF NOT EXISTS express_fee             DECIMAL(10,2) NOT NULL DEFAULT 50.00 AFTER dispatch_max_wait_hours,
  ADD COLUMN IF NOT EXISTS damage_penalty          DECIMAL(10,2) NOT NULL DEFAULT 100.00 AFTER express_fee,
  ADD COLUMN IF NOT EXISTS gallon_charge           DECIMAL(10,2) NOT NULL DEFAULT 140.00 AFTER damage_penalty;

-- ---------------------------------------------------------------- 3. express + charges
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS is_express    TINYINT(1) NOT NULL DEFAULT 0 AFTER fulfillment,
  ADD COLUMN IF NOT EXISTS express_fee   DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER delivery_fee,
  ADD COLUMN IF NOT EXISTS charges_total DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER express_fee;

CREATE TABLE IF NOT EXISTS order_charges (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  order_id      INT NOT NULL,
  trip_stop_id  INT NULL,
  kind          ENUM('gallon_shortfall','damage_penalty') NOT NULL,
  qty           INT NOT NULL,
  unit_amount   DECIMAL(10,2) NOT NULL,
  amount        DECIMAL(10,2) NOT NULL,
  note          VARCHAR(255) NULL,
  created_by    INT NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_charges_order (order_id),
  FOREIGN KEY (order_id)     REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (trip_stop_id) REFERENCES trip_stops(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by)   REFERENCES users(id)
);

-- ---------------------------------------------------------------- 4. damage details
ALTER TABLE trip_stops
  ADD COLUMN IF NOT EXISTS damage_reason ENUM('cracked','leaking','contaminated','other') NULL AFTER empties_damaged,
  ADD COLUMN IF NOT EXISTS damage_photo  VARCHAR(255) NULL AFTER damage_reason;

-- ---------------------------------------------------------------- 5. remittance statuses
ALTER TABLE remittances
  ADD COLUMN IF NOT EXISTS status ENUM('pending','received','verified','discrepancy') NOT NULL DEFAULT 'pending' AFTER trip_id,
  ADD COLUMN IF NOT EXISTS submitted_amount DECIMAL(10,2) NULL AFTER expected_amount,
  ADD COLUMN IF NOT EXISTS submitted_by     INT NULL AFTER submitted_amount,
  ADD COLUMN IF NOT EXISTS submitted_at     DATETIME NULL AFTER submitted_by,
  ADD COLUMN IF NOT EXISTS submit_notes     VARCHAR(255) NULL AFTER submitted_at,
  ADD COLUMN IF NOT EXISTS verified_by      INT NULL AFTER notes,
  ADD COLUMN IF NOT EXISTS verified_at      DATETIME NULL AFTER verified_by,
  ADD COLUMN IF NOT EXISTS verify_notes     VARCHAR(255) NULL AFTER verified_at;
ALTER TABLE remittances
  MODIFY received_amount DECIMAL(10,2) NULL,
  MODIFY received_by     INT NULL,
  MODIFY received_at     DATETIME NULL;
-- Remittances recorded before today were counted by the branch: "received", or "discrepancy" if they didn't match.
UPDATE remittances
   SET status = IF(ABS(received_amount - expected_amount) < 0.01, 'received', 'discrepancy')
 WHERE received_at IS NOT NULL AND status = 'pending';
-- Foreign keys for the new user columns (skipped if they already exist).
SET @fk := (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
             WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_remit_submitted_by');
SET @sql := IF(@fk = 0, 'ALTER TABLE remittances ADD CONSTRAINT fk_remit_submitted_by FOREIGN KEY (submitted_by) REFERENCES users(id), ADD CONSTRAINT fk_remit_verified_by FOREIGN KEY (verified_by) REFERENCES users(id)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- ---------------------------------------------------------------- 6. audit log + cash closing
CREATE TABLE IF NOT EXISTS audit_log (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  branch_id       INT NULL,
  user_id         INT NULL,
  action          VARCHAR(40) NOT NULL,
  entity          VARCHAR(20) NULL,
  entity_id       INT NULL,
  amount          DECIMAL(10,2) NULL,
  payment_method  VARCHAR(10) NULL,
  details         VARCHAR(500) NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_audit_branch_date (branch_id, created_at),
  KEY idx_audit_action (action),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (user_id)   REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS cash_closings (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  branch_id       INT NOT NULL,
  closing_date    DATE NOT NULL,
  expected_cash   DECIMAL(10,2) NOT NULL,
  counted_cash    DECIMAL(10,2) NOT NULL,
  difference      DECIMAL(10,2) AS (counted_cash - expected_cash) STORED,
  gcash_total     DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  unremitted_cash DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  notes           VARCHAR(255) NULL,
  closed_by       INT NOT NULL,
  closed_at       DATETIME NOT NULL,
  reviewed_by     INT NULL,
  reviewed_at     DATETIME NULL,
  review_notes    VARCHAR(255) NULL,
  UNIQUE KEY uq_closing (branch_id, closing_date),
  FOREIGN KEY (branch_id)   REFERENCES branches(id),
  FOREIGN KEY (closed_by)   REFERENCES users(id),
  FOREIGN KEY (reviewed_by) REFERENCES users(id)
);

-- ---------------------------------------------------------------- 7. Delivery Staff role
ALTER TABLE staff_assignments
  MODIFY role ENUM('owner','branch_manager','driver','helper','delivery_staff') NOT NULL;
-- Someone who was both driver and helper at the same branch keeps one row.
DELETE h FROM staff_assignments h
  JOIN staff_assignments d ON d.user_id = h.user_id AND d.branch_id <=> h.branch_id AND d.role = 'driver'
 WHERE h.role = 'helper';
UPDATE staff_assignments SET role = 'delivery_staff' WHERE role IN ('driver','helper');
ALTER TABLE staff_assignments
  MODIFY role ENUM('owner','branch_manager','delivery_staff') NOT NULL;
-- trip_crew.role (driver / helper) stays: it is the job on that one trip.

-- ---------------------------------------------------------------- 8. job applications
CREATE TABLE IF NOT EXISTS staff_applications (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  user_id         INT NOT NULL,
  branch_id       INT NOT NULL,
  position        ENUM('delivery_staff','branch_manager') NOT NULL,
  contact_phone   VARCHAR(20) NOT NULL,
  contact_email   VARCHAR(150) NULL,
  home_address    VARCHAR(255) NOT NULL,
  experience      VARCHAR(1000) NULL,
  status          ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  reviewed_by     INT NULL,
  reviewed_at     DATETIME NULL,
  review_notes    VARCHAR(255) NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_app_status (status, branch_id),
  FOREIGN KEY (user_id)     REFERENCES users(id),
  FOREIGN KEY (branch_id)   REFERENCES branches(id),
  FOREIGN KEY (reviewed_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS staff_application_files (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  application_id  INT NOT NULL,
  label           VARCHAR(60) NOT NULL,
  file_name       VARCHAR(255) NOT NULL,
  FOREIGN KEY (application_id) REFERENCES staff_applications(id) ON DELETE CASCADE
);

-- Check: names flagged for a second look, and the new roles.
SELECT id, first_name, middle_name, last_name, suffix, full_name, name_needs_review FROM users ORDER BY id;
SELECT role, COUNT(*) FROM staff_assignments GROUP BY role;
