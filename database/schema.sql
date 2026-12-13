-- =====================================================================
-- AquaFresh — Water Refilling Station Ordering & Delivery System
-- MySQL 8 / MariaDB 10.4+ (XAMPP)  ·  27 tables + seed data
-- Import: MySQL Workbench > File > Open SQL Script > Run   (or: mysql -u root < schema.sql)
-- WARNING: re-running this file DROPS and recreates the database.
-- =====================================================================

DROP DATABASE IF EXISTS water_station;
CREATE DATABASE water_station CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE water_station;

-- 1. BRANCHES ---------------------------------------------------------
CREATE TABLE branches (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  name                VARCHAR(100) NOT NULL,
  street_address      VARCHAR(255) NOT NULL,
  barangay            VARCHAR(100) NOT NULL,
  city                VARCHAR(100) NOT NULL,
  province            VARCHAR(100) NOT NULL,
  lat                 DECIMAL(10,7) NOT NULL,
  lng                 DECIMAL(10,7) NOT NULL,
  contact_number      VARCHAR(20)  NOT NULL,
  gcash_name          VARCHAR(100) NULL,
  gcash_number        VARCHAR(20)  NULL,
  delivery_radius_km  DECIMAL(5,2) NOT NULL DEFAULT 5.00,
  order_cutoff_time   TIME NOT NULL DEFAULT '21:00:00',
  first_trip_time     TIME NOT NULL DEFAULT '04:00:00',
  open_time           TIME NOT NULL DEFAULT '04:00:00',
  close_time          TIME NOT NULL DEFAULT '21:00:00',
  dispatch_min_gallons    INT NOT NULL DEFAULT 60,               -- truck leaves when an area's queue reaches this
  dispatch_cutoff_time    TIME NOT NULL DEFAULT '14:00:00',      -- ...or at this time of day
  dispatch_max_wait_hours INT NOT NULL DEFAULT 4,                -- ...or when the oldest order waited this long (0 = off)
  express_fee             DECIMAL(10,2) NOT NULL DEFAULT 50.00,  -- per order, skips the queue
  damage_penalty          DECIMAL(10,2) NOT NULL DEFAULT 100.00, -- per damaged gallon returned
  gallon_charge           DECIMAL(10,2) NOT NULL DEFAULT 140.00, -- per gallon kept without an empty (0 = don't charge)
  is_active           TINYINT(1) NOT NULL DEFAULT 1,
  created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. USERS (customers and staff share one login table) -----------------
CREATE TABLE users (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  first_name          VARCHAR(60)  NOT NULL,
  middle_name         VARCHAR(60)  NULL,
  last_name           VARCHAR(60)  NOT NULL,
  suffix              VARCHAR(10)  NULL,               -- Jr., Sr., II, III, IV, V
  name_needs_review   TINYINT(1)   NOT NULL DEFAULT 0, -- set when an old full name was split by guesswork
  full_name           VARCHAR(170) AS (CONCAT_WS(' ', first_name, NULLIF(last_name, ''), suffix)) STORED,  -- display name, read-only
  email               VARCHAR(150) UNIQUE,
  phone               VARCHAR(20)  UNIQUE,
  password_hash       VARCHAR(255) NULL,          -- NULL = no login (helper, or phone-order customer)
  privacy_consent_at  DATETIME NULL,              -- Data Privacy Act consent
  sms_updates         TINYINT(1) NOT NULL DEFAULT 1, -- 0 = no order text messages
  gallons_owed        INT NOT NULL DEFAULT 0,      -- refill gallons kept without returning an empty
  is_active           TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at       DATETIME NULL,
  created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. STAFF ASSIGNMENTS (role per branch; customers have no row) ---------
CREATE TABLE staff_assignments (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  branch_id   INT NULL,                           -- NULL = all branches (owner)
  role        ENUM('owner','branch_manager','delivery_staff') NOT NULL,  -- driver/helper is chosen per trip
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_staff (user_id, branch_id, role),
  FOREIGN KEY (user_id)   REFERENCES users(id),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);

-- 4. ADDRESSES ----------------------------------------------------------
CREATE TABLE addresses (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  user_id             INT NOT NULL,
  label               ENUM('home','office','other') NOT NULL DEFAULT 'home',
  recipient_name      VARCHAR(150) NOT NULL,
  contact_number      VARCHAR(20)  NOT NULL,
  alt_contact_number  VARCHAR(20)  NULL,
  province            VARCHAR(100) NOT NULL,
  city                VARCHAR(100) NOT NULL,
  barangay            VARCHAR(100) NOT NULL,
  street_house        VARCHAR(255) NOT NULL,
  landmark            VARCHAR(255) NULL,
  delivery_notes      VARCHAR(255) NULL,
  lat                 DECIMAL(10,7) NOT NULL,
  lng                 DECIMAL(10,7) NOT NULL,
  is_default          TINYINT(1) NOT NULL DEFAULT 0,
  is_deleted          TINYINT(1) NOT NULL DEFAULT 0, -- soft delete: old orders keep their address
  created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 5. PRODUCTS (same price at every branch) -------------------------------
CREATE TABLE products (
  id                     INT AUTO_INCREMENT PRIMARY KEY,
  name                   VARCHAR(100) NOT NULL,
  description            VARCHAR(255) NULL,
  price                  DECIMAL(10,2) NOT NULL,
  delivery_fee_per_unit  DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  needs_empty_return     TINYINT(1) NOT NULL DEFAULT 0,  -- 1 = refill (collect empty first)
  tracks_stock           TINYINT(1) NOT NULL DEFAULT 0,  -- 1 = deduct from branch_inventory
  sort_order             INT NOT NULL DEFAULT 0,
  is_active              TINYINT(1) NOT NULL DEFAULT 1
);

-- 6. BRANCH INVENTORY (stock of items for sale, e.g. new gallons) --------
CREATE TABLE branch_inventory (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  branch_id       INT NOT NULL,
  product_id      INT NOT NULL,
  stock_qty       INT NOT NULL DEFAULT 0,
  low_stock_level INT NOT NULL DEFAULT 10,
  updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_inventory (branch_id, product_id),
  FOREIGN KEY (branch_id)  REFERENCES branches(id),
  FOREIGN KEY (product_id) REFERENCES products(id)
);

-- 7. ORDERS -------------------------------------------------------------
CREATE TABLE orders (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  order_no          VARCHAR(20) NOT NULL UNIQUE,
  branch_id         INT NOT NULL,
  customer_id       INT NULL,                    -- NULL = anonymous walk-in
  customer_name     VARCHAR(150) NULL,           -- name typed for walk-ins without an account
  address_id        INT NULL,                    -- NULL for walk-in / pick-up
  source            ENUM('online','phone','walk_in') NOT NULL,
  fulfillment       ENUM('delivery','pickup','walk_in') NOT NULL,
  is_express        TINYINT(1) NOT NULL DEFAULT 0,  -- skips the dispatch queue minimum
  status            ENUM('pending','scheduled','collected','refilling','ready_for_pickup',
                         'out_for_delivery','delivered','completed','cancelled')
                    NOT NULL DEFAULT 'pending',
  preferred_date    DATE NOT NULL,               -- trip day (cutoff rule)
  distance_km       DECIMAL(6,2) NULL,           -- address to branch, straight line
  subtotal          DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  delivery_fee      DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  express_fee       DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  charges_total     DECIMAL(10,2) NOT NULL DEFAULT 0.00, -- added at the door (unreturned / damaged gallons)
  total             DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  payment_method    ENUM('cash','cod','gcash') NOT NULL,
  payment_status    ENUM('unpaid','for_verification','paid') NOT NULL DEFAULT 'unpaid',
  gcash_ref_no      VARCHAR(50)  NULL,
  gcash_screenshot  VARCHAR(255) NULL,
  verified_by       INT NULL,
  cancel_reason     VARCHAR(255) NULL,
  notes             VARCHAR(255) NULL,
  created_by        INT NULL,                    -- staff who encoded a phone/walk-in order
  completed_at      DATETIME NULL,
  created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_orders_branch_status (branch_id, status),
  KEY idx_orders_customer (customer_id),
  KEY idx_orders_created (created_at),
  FOREIGN KEY (branch_id)   REFERENCES branches(id),
  FOREIGN KEY (customer_id) REFERENCES users(id),
  FOREIGN KEY (address_id)  REFERENCES addresses(id),
  FOREIGN KEY (verified_by) REFERENCES users(id),
  FOREIGN KEY (created_by)  REFERENCES users(id)
);

-- 8. ORDER ITEMS (prices copied at order time) ---------------------------
CREATE TABLE order_items (
  id                     INT AUTO_INCREMENT PRIMARY KEY,
  order_id               INT NOT NULL,
  product_id             INT NOT NULL,
  product_name           VARCHAR(100) NOT NULL,
  qty                    INT NOT NULL CHECK (qty > 0),
  unit_price             DECIMAL(10,2) NOT NULL,
  delivery_fee_per_unit  DECIMAL(10,2) NOT NULL DEFAULT 0.00,  -- 0 for walk-in / pick-up
  needs_empty_return     TINYINT(1) NOT NULL DEFAULT 0,
  line_total             DECIMAL(10,2) NOT NULL,               -- qty * (unit_price + fee)
  FOREIGN KEY (order_id)   REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id)
);

-- 9. ORDER STATUS HISTORY (Shopee-style timeline) ------------------------
CREATE TABLE order_status_history (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  order_id    INT NOT NULL,
  status      VARCHAR(30) NOT NULL,
  note        VARCHAR(255) NULL,
  changed_by  INT NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id)   REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (changed_by) REFERENCES users(id)
);

-- 10. TRIPS (one truckload) ---------------------------------------------
CREATE TABLE trips (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  branch_id         INT NOT NULL,
  trip_date         DATE NOT NULL,
  trip_no           INT NOT NULL,                -- 1 = first trip of the day
  departure_time    TIME NULL,
  trip_type         ENUM('collection','delivery','mixed') NOT NULL DEFAULT 'mixed',
  vehicle_type      ENUM('truck','tricycle') NOT NULL DEFAULT 'truck',
  truck_name        VARCHAR(50) NOT NULL,           -- vehicle name or plate (truck or tricycle)
  gallons_capacity  INT NOT NULL DEFAULT 50,
  status            ENUM('planned','on_the_way','completed','cancelled') NOT NULL DEFAULT 'planned',
  started_at        DATETIME NULL,
  ended_at          DATETIME NULL,
  route_polyline    TEXT NULL,
  created_by        INT NOT NULL,
  created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_trip (branch_id, trip_date, trip_no),
  FOREIGN KEY (branch_id)  REFERENCES branches(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- 11. TRIP CREW (driver + helpers) --------------------------------------
CREATE TABLE trip_crew (
  id       INT AUTO_INCREMENT PRIMARY KEY,
  trip_id  INT NOT NULL,
  user_id  INT NOT NULL,
  role     ENUM('driver','helper') NOT NULL,
  UNIQUE KEY uq_crew (trip_id, user_id),
  FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 12. TRIP STOPS (collect empties / deliver filled) ----------------------
CREATE TABLE trip_stops (
  id                 INT AUTO_INCREMENT PRIMARY KEY,
  trip_id            INT NOT NULL,
  order_id           INT NOT NULL,
  stop_type          ENUM('collect_empty','deliver_full') NOT NULL,  -- deliver_full = deliver + swap empties (one visit)
  stop_no            INT NOT NULL,
  qty                INT NOT NULL,                    -- full gallons handed over
  empties_expected   INT NOT NULL DEFAULT 0,          -- empty gallons to take back in the swap
  status             ENUM('pending','done','failed') NOT NULL DEFAULT 'pending',
  failed_reason      ENUM('not_home','wrong_address','refused','other') NULL,
  notes              VARCHAR(255) NULL,
  cash_collected     DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  empties_collected  INT NOT NULL DEFAULT 0,        -- all empties taken back (incl. damaged)
  empties_damaged    INT NOT NULL DEFAULT 0,        -- of those, cracked / unusable
  damage_reason      ENUM('cracked','leaking','contaminated','other') NULL,
  damage_photo       VARCHAR(255) NULL,
  proof_photo        VARCHAR(255) NULL,
  done_at            DATETIME NULL,
  FOREIGN KEY (trip_id)  REFERENCES trips(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

-- 13. REMITTANCES (trip driver -> branch manager) ------------------------
-- pending (driver submitted) -> received (manager counted) -> verified; discrepancy when counts differ.
CREATE TABLE remittances (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  trip_id          INT NOT NULL UNIQUE,
  status           ENUM('pending','received','verified','discrepancy') NOT NULL DEFAULT 'pending',
  expected_amount  DECIMAL(10,2) NOT NULL,         -- cash recorded at the trip's stops
  submitted_amount DECIMAL(10,2) NULL,             -- what the driver says they hand over
  submitted_by     INT NULL,
  submitted_at     DATETIME NULL,
  submit_notes     VARCHAR(255) NULL,
  received_amount  DECIMAL(10,2) NULL,             -- what the manager counted
  difference       DECIMAL(10,2) AS (received_amount - expected_amount) STORED,
  received_by      INT NULL,
  received_at      DATETIME NULL,
  notes            VARCHAR(255) NULL,
  verified_by      INT NULL,
  verified_at      DATETIME NULL,
  verify_notes     VARCHAR(255) NULL,
  FOREIGN KEY (trip_id)     REFERENCES trips(id),
  FOREIGN KEY (received_by) REFERENCES users(id),
  CONSTRAINT fk_remit_submitted_by FOREIGN KEY (submitted_by) REFERENCES users(id),
  CONSTRAINT fk_remit_verified_by  FOREIGN KEY (verified_by)  REFERENCES users(id)
);

-- 13b. ORDER CHARGES (added at the door) ---------------------------------
CREATE TABLE order_charges (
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

-- 14. NOTIFICATIONS -----------------------------------------------------
CREATE TABLE notifications (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  order_id    INT NULL,
  trip_id     INT NULL,
  title       VARCHAR(100) NOT NULL,
  message     VARCHAR(255) NOT NULL,
  is_read     TINYINT(1) NOT NULL DEFAULT 0,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_notif_user (user_id, is_read),
  FOREIGN KEY (user_id)  REFERENCES users(id),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (trip_id)  REFERENCES trips(id) ON DELETE CASCADE
);

-- 15. FEEDBACK (one rating per order) -----------------------------------
CREATE TABLE feedback (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  order_id     INT NOT NULL UNIQUE,
  customer_id  INT NOT NULL,
  rating       TINYINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment      VARCHAR(500) NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id)    REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (customer_id) REFERENCES users(id)
);

-- 16. INVENTORY MOVEMENTS (audit trail for every stock change) -----------
CREATE TABLE inventory_movements (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  branch_id   INT NOT NULL,
  product_id  INT NOT NULL,
  change_qty  INT NOT NULL,                       -- + restock / return, - sale / damage
  reason      ENUM('restock','sale','cancelled_order','damaged','correction') NOT NULL,
  order_id    INT NULL,
  note        VARCHAR(255) NULL,
  created_by  INT NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (branch_id)  REFERENCES branches(id),
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (order_id)   REFERENCES orders(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- 15b. GALLON POOL (refill containers per branch; shared, not tied to one customer) ----
-- Flow: Filled --(trip loads)--> truck --(swap at door)--> customer; customer's empty --> Empty
--       Empty --(Refill button)--> Filled.  Broken containers go to Damaged.
CREATE TABLE branch_gallons (
  branch_id   INT PRIMARY KEY,
  filled      INT NOT NULL DEFAULT 0,             -- ready to deliver
  empty       INT NOT NULL DEFAULT 0,             -- returned, waiting to be refilled
  damaged     INT NOT NULL DEFAULT 0,             -- cracked / leaking, kept out of use
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);

CREATE TABLE gallon_movements (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  branch_id       INT NOT NULL,
  kind            ENUM('load','swap','return_full','refill','add_new','damaged','dispose','correction') NOT NULL,
  filled_change   INT NOT NULL DEFAULT 0,
  empty_change    INT NOT NULL DEFAULT 0,
  damaged_change  INT NOT NULL DEFAULT 0,
  owed_change     INT NOT NULL DEFAULT 0,         -- + customer kept more gallons than they returned
  trip_id         INT NULL,
  order_id        INT NULL,
  note            VARCHAR(255) NULL,
  created_by      INT NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_gm_branch (branch_id, created_at),
  FOREIGN KEY (branch_id)  REFERENCES branches(id),
  FOREIGN KEY (trip_id)    REFERENCES trips(id) ON DELETE SET NULL,
  FOREIGN KEY (order_id)   REFERENCES orders(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- 17. ORDER MESSAGES (in-app chat between customer and branch / crew) ----
CREATE TABLE order_messages (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  order_id          INT NOT NULL,
  sender_id         INT NOT NULL,
  sender_side       ENUM('customer','station') NOT NULL,   -- station = branch staff or crew
  body              VARCHAR(1000) NOT NULL,
  seen_by_customer  TINYINT(1) NOT NULL DEFAULT 0,
  seen_by_station   TINYINT(1) NOT NULL DEFAULT 0,
  created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_msg_order (order_id, id),
  FOREIGN KEY (order_id)  REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (sender_id) REFERENCES users(id)
);

-- 18. AUDIT LOG (money and inventory actions) ---------------------------
CREATE TABLE audit_log (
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

-- 19. DAILY CASH CLOSING (manager counts the drawer, owner reviews) -------
CREATE TABLE cash_closings (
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

-- 20. JOB APPLICATIONS (customer applies to work at a branch) ------------
CREATE TABLE staff_applications (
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

CREATE TABLE staff_application_files (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  application_id  INT NOT NULL,
  label           VARCHAR(60) NOT NULL,
  file_name       VARCHAR(255) NOT NULL,
  FOREIGN KEY (application_id) REFERENCES staff_applications(id) ON DELETE CASCADE
);

-- 21. TEXT MESSAGES (every SMS the system sends) -------------------------
CREATE TABLE sms_messages (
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

-- 22. PASSWORD RESETS (one-time codes for "Forgot password") -------------
CREATE TABLE password_resets (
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

-- 23. LOGIN ATTEMPTS (failed logins for the brute-force brake) ----------
CREATE TABLE login_attempts (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  throttle_key  CHAR(64)    NOT NULL,                -- sha256 of the account (or of the unknown login typed)
  ip            VARCHAR(45) NOT NULL,
  created_at    TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_login_attempts_key (throttle_key, created_at),
  KEY idx_login_attempts_created (created_at)
);

-- =====================================================================
-- SEED DATA (sample only — change names, coordinates and passwords)
-- All seeded accounts use the password: password123. Change before any real use.
-- Branches: Zone 1, Bunguiao and Manicahan, Zamboanga City. Fine-tune the pins in
-- Admin > Branches to your real locations.
-- =====================================================================
INSERT INTO products (name, description, price, delivery_fee_per_unit, needs_empty_return, tracks_stock, sort_order) VALUES
  ('5-Gallon Refill', 'We bring a full gallon and swap it for your empty one at your door.', 20.00, 5.00, 1, 0, 1),
  ('New Gallon + Water', 'A brand-new 5-gallon round container, filled and sealed. Get this if you have no empty gallon to swap.', 160.00, 0.00, 0, 1, 2);

INSERT INTO branches (name, street_address, barangay, city, province, lat, lng, contact_number,
                      gcash_name, gcash_number, delivery_radius_km) VALUES
  ('AquaFresh - Main',      'Zone 1', 'Bunguiao',  'Zamboanga City', 'Zamboanga del Sur', 7.1044347, 122.1950507, '09170000001', 'AquaFresh Main', '09170000001', 5.00),
  ('AquaFresh - Manicahan', 'Zone 1', 'Manicahan', 'Zamboanga City', 'Zamboanga del Sur', 7.0232398, 122.1883622, '09170000002', 'AquaFresh Manicahan', '09170000002', 5.00);

INSERT INTO branch_inventory (branch_id, product_id, stock_qty, low_stock_level) VALUES
  (1, 2, 40, 10), (2, 2, 25, 10);

INSERT INTO branch_gallons (branch_id, filled, empty, damaged) VALUES
  (1, 60, 20, 0), (2, 40, 10, 0);

SET @pw = '$2y$10$LBu.ST0xYfQD5TdOCqmrH.PCUMzIO4ud5hEY3aSDw5clXQzljkg5y';  -- password123

INSERT INTO users (id, first_name, last_name, email, phone, password_hash, privacy_consent_at) VALUES
  (1, 'Owner',     'Account',   'owner@aquafresh.test',    '09171111111', @pw, NOW()),
  (2, 'Main',      'Admin',     'admin1@aquafresh.test',   '09172222222', @pw, NOW()),
  (3, 'Main',      'Cashier',   'cashier1@aquafresh.test', '09173333333', @pw, NOW()),
  (4, 'Jun',       'Dela Cruz', 'driver1@aquafresh.test',  '09174444444', @pw, NOW()),
  (5, 'Paolo',     'Garcia',    NULL,                      NULL,          NULL, NULL),
  (6, 'Rosa',      'Dela Cruz', 'rosa@example.test',       '09175555555', @pw, NOW()),
  (7, 'Manicahan', 'Admin',     'admin2@aquafresh.test',   '09176666666', @pw, NOW()),
  (8, 'Marco',     'Reyes',     'driver2@aquafresh.test',  '09177777777', @pw, NOW()),
  (9, 'Ben',       'Cruz',      'ben@example.test',        '09178888888', @pw, NOW()),
  (10,'Carla',     'Reyes',     'carla@example.test',      '09179999999', @pw, NOW()),
  (11,'Manicahan', 'Cashier',   'cashier2@aquafresh.test', '09180000011', @pw, NOW()),
  (12,'Ramil',     'Santos',    NULL,                      NULL,          NULL, NULL);

INSERT INTO staff_assignments (user_id, branch_id, role) VALUES
  (1, NULL, 'owner'),
  (2, 1, 'branch_manager'),
  (3, 1, 'branch_manager'),
  (4, 1, 'delivery_staff'),
  (5, 1, 'delivery_staff'),
  (7, 2, 'branch_manager'),
  (11, 2, 'branch_manager'),
  (8, 2, 'delivery_staff'),
  (12, 2, 'delivery_staff');

INSERT INTO addresses (id, user_id, label, recipient_name, contact_number, province, city, barangay,
                       street_house, landmark, delivery_notes, lat, lng, is_default) VALUES
  (1, 6,  'home', 'Rosa Dela Cruz', '09175555555', 'Zamboanga del Sur', 'Zamboanga City', 'Bunguiao',
   'Zone 2, Purok 3', 'Blue gate beside sari-sari store', 'Call when near', 7.1080000, 122.1990000, 1),
  (2, 9,  'home', 'Ben Cruz',       '09178888888', 'Zamboanga del Sur', 'Zamboanga City', 'Bunguiao',
   'Zone 3', 'Across the chapel', NULL, 7.0995000, 122.1905000, 1),
  (3, 10, 'office', 'Carla Reyes',  '09179999999', 'Zamboanga del Sur', 'Zamboanga City', 'Manicahan',
   'Reyes Hardware, Zone 2', 'Green building', 'Leave with the guard', 7.0270000, 122.1860000, 1);

-- A few orders so the dashboards are not empty on first run.
INSERT INTO orders (id, order_no, branch_id, customer_id, address_id, source, fulfillment, status, preferred_date,
                    distance_km, subtotal, delivery_fee, total, payment_method, payment_status, created_at, completed_at) VALUES
  (1, 'AF-000001', 1, 6,  1,    'online',  'delivery', 'pending',   CURDATE() + INTERVAL 1 DAY, 0.49, 180.00, 15.00, 195.00, 'cod',   'unpaid',  NOW() - INTERVAL 2 HOUR, NULL),
  (2, 'AF-000002', 1, 9,  2,    'phone',   'delivery', 'pending',   CURDATE() + INTERVAL 1 DAY, 0.75, 100.00, 25.00, 125.00, 'cod',   'unpaid',  NOW() - INTERVAL 1 HOUR, NULL),
  (3, 'AF-000003', 2, 10, 3,    'online',  'delivery', 'pending',   CURDATE() + INTERVAL 1 DAY, 0.36, 320.00,  0.00, 320.00, 'gcash', 'for_verification', NOW() - INTERVAL 30 MINUTE, NULL),
  (4, 'AF-000004', 1, NULL, NULL,'walk_in','walk_in',  'completed', CURDATE(),                  NULL,  60.00,  0.00,  60.00, 'cash',  'paid',    NOW() - INTERVAL 3 HOUR, NOW() - INTERVAL 3 HOUR),
  (5, 'AF-000005', 1, 6,  1,    'online',  'delivery', 'completed', CURDATE() - INTERVAL 3 DAY, 0.49,  60.00, 15.00,  75.00, 'cod',   'paid',    NOW() - INTERVAL 4 DAY, NOW() - INTERVAL 3 DAY);

UPDATE orders SET customer_name = 'Walk-in customer', created_by = 3 WHERE id = 4;
UPDATE orders SET created_by = 3 WHERE id = 2;
UPDATE orders SET gcash_ref_no = '1029384756' WHERE id = 3;

INSERT INTO order_items (order_id, product_id, product_name, qty, unit_price, delivery_fee_per_unit, needs_empty_return, line_total) VALUES
  (1, 1, '5-Gallon Refill',     3,  20.00, 5.00, 1,  75.00),
  (1, 2, 'New Gallon + Water',  1, 160.00, 0.00, 0, 160.00),
  (2, 1, '5-Gallon Refill',     5,  20.00, 5.00, 1, 125.00),
  (3, 2, 'New Gallon + Water',  2, 160.00, 0.00, 0, 320.00),
  (4, 1, '5-Gallon Refill',     3,  20.00, 0.00, 1,  60.00),
  (5, 1, '5-Gallon Refill',     3,  20.00, 5.00, 1,  75.00);
-- order 1 totals: refill 3*(20+5)=75 + new 160 = 235
UPDATE orders SET subtotal = 220.00, delivery_fee = 15.00, total = 235.00 WHERE id = 1;

INSERT INTO order_status_history (order_id, status, note, changed_by, created_at) VALUES
  (1, 'pending',   'Order placed online',          6, NOW() - INTERVAL 2 HOUR),
  (2, 'pending',   'Phone order encoded by branch manager', 3, NOW() - INTERVAL 1 HOUR),
  (3, 'pending',   'Order placed online',          10, NOW() - INTERVAL 30 MINUTE),
  (4, 'completed', 'Walk-in sale',                 3, NOW() - INTERVAL 3 HOUR),
  (5, 'pending',   'Order placed online',          6, NOW() - INTERVAL 4 DAY),
  (5, 'completed', 'Delivered and paid',           4, NOW() - INTERVAL 3 DAY);

INSERT INTO feedback (order_id, customer_id, rating, comment) VALUES
  (5, 6, 5, 'Fast delivery, very friendly crew!');

-- =====================================================================
-- USEFUL QUERIES
-- =====================================================================
-- Gallons a customer still holds (delivered refills minus empties returned):
--   SELECT o.customer_id,
--          SUM((SELECT COALESCE(SUM(oi.qty),0) FROM order_items oi
--               WHERE oi.order_id = o.id AND oi.needs_empty_return = 1))
--        - SUM((SELECT COALESCE(SUM(s.empties_collected),0) FROM trip_stops s
--               WHERE s.order_id = o.id AND s.status = 'done')) AS gallons_out
--   FROM orders o WHERE o.status IN ('delivered','completed') GROUP BY o.customer_id;
--
-- Expected cash for a trip's remittance:
--   SELECT SUM(cash_collected) FROM trip_stops WHERE trip_id = ? AND status = 'done';
--
-- Nearest active branch to a pin (Haversine, km):
--   SELECT id, name, delivery_radius_km, 6371 * ACOS(COS(RADIANS(?)) * COS(RADIANS(lat)) * COS(RADIANS(lng) - RADIANS(?))
--          + SIN(RADIANS(?)) * SIN(RADIANS(lat))) AS km
--   FROM branches WHERE is_active = 1 HAVING km <= delivery_radius_km ORDER BY km LIMIT 1;
