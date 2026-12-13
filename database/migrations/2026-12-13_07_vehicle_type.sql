-- Trucks and tricycles (2026-12-13). Run once on an existing water_station database
-- (a fresh import of schema.sql already has this):
--   C:\xampp\mysql\bin\mysql.exe -uroot water_station < database\migrations\2026-12-13_07_vehicle_type.sql
-- Back up first:
--   C:\xampp\mysql\bin\mysqldump.exe -uroot water_station > database\backup_before_07.sql
--
-- What it adds (no existing rows are changed or deleted):
--   trips.vehicle_type: the trip goes out on a truck or a tricycle. Existing trips become 'truck'.

ALTER TABLE trips
  ADD COLUMN vehicle_type ENUM('truck','tricycle') NOT NULL DEFAULT 'truck' AFTER trip_type;
