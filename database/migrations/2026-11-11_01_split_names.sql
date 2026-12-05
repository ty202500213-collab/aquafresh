-- Revision: split users.full_name into first / middle / last name.
-- Run once on an existing water_station database (a fresh import of schema.sql already has this):
--   C:\xampp\mysql\bin\mysql.exe -uroot water_station < database\migrations\2026-11-11_01_split_names.sql
-- full_name stays as a read-only computed column ("First Last") so existing screens and reports keep working.

ALTER TABLE users
  ADD COLUMN first_name  VARCHAR(60) NOT NULL DEFAULT '' AFTER id,
  ADD COLUMN middle_name VARCHAR(60) NULL AFTER first_name,
  ADD COLUMN last_name   VARCHAR(60) NOT NULL DEFAULT '' AFTER middle_name;

-- Best-guess split: the last word is the last name, keeping Filipino particles with it
-- ("Jun Dela Cruz" -> "Jun" + "Dela Cruz", "Ana De los Santos" -> "Ana" + "De los Santos").
-- Two-word first names come out right too ("Maria Clara Reyes" -> "Maria Clara" + "Reyes").
UPDATE users
   SET last_name = REGEXP_SUBSTR(TRIM(full_name), '(?i)((de los|de la|delos|dela|del|de|san|santa|sta\\.?) )?[^ ]+$');
UPDATE users
   SET first_name = TRIM(LEFT(TRIM(full_name), CHAR_LENGTH(TRIM(full_name)) - CHAR_LENGTH(last_name)));
-- One-word names: keep it as the first name.
UPDATE users SET first_name = last_name, last_name = '' WHERE first_name = '';

ALTER TABLE users
  DROP COLUMN full_name,
  ADD COLUMN full_name VARCHAR(150) AS (CONCAT_WS(' ', first_name, NULLIF(last_name, ''))) STORED AFTER last_name,
  ALTER COLUMN first_name DROP DEFAULT,
  ALTER COLUMN last_name DROP DEFAULT;

-- Check the result; fix any odd split from the People / Account screens.
SELECT id, first_name, middle_name, last_name, full_name FROM users ORDER BY id;
