-- Revision: shared gallon pool per branch (Filled / Empty / Damaged), customer gallon balance,
-- and damaged empties at the swap.
--   C:\xampp\mysql\bin\mysql.exe -uroot water_station < database\migrations\2026-11-11_03_gallon_pool.sql
-- After running: open Inventory and use "Correct counts" to enter how many filled / empty / damaged
-- gallons each branch really has. Trips can't start until there are enough filled gallons.

CREATE TABLE IF NOT EXISTS branch_gallons (
  branch_id   INT PRIMARY KEY,
  filled      INT NOT NULL DEFAULT 0,
  empty       INT NOT NULL DEFAULT 0,
  damaged     INT NOT NULL DEFAULT 0,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);

CREATE TABLE IF NOT EXISTS gallon_movements (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  branch_id       INT NOT NULL,
  kind            ENUM('load','swap','return_full','refill','add_new','damaged','dispose','correction') NOT NULL,
  filled_change   INT NOT NULL DEFAULT 0,
  empty_change    INT NOT NULL DEFAULT 0,
  damaged_change  INT NOT NULL DEFAULT 0,
  owed_change     INT NOT NULL DEFAULT 0,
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

-- Every branch starts at zero; enter the real counts from the Inventory page.
INSERT IGNORE INTO branch_gallons (branch_id) SELECT id FROM branches;

ALTER TABLE users
  ADD COLUMN gallons_owed INT NOT NULL DEFAULT 0 AFTER privacy_consent_at;

ALTER TABLE trip_stops
  ADD COLUMN empties_damaged INT NOT NULL DEFAULT 0 AFTER empties_collected;
