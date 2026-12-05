-- Revision: one trip, one visit. Each delivery stop now delivers full gallons AND takes the
-- customer's empties in the same visit (no separate empties-pickup trip).
--   C:\xampp\mysql\bin\mysql.exe -uroot water_station < database\migrations\2026-11-11_02_one_visit_swap.sql

ALTER TABLE trip_stops
  ADD COLUMN empties_expected INT NOT NULL DEFAULT 0 AFTER qty;

-- Older two-trip stops: a pickup stop expected all of its gallons back as empties.
UPDATE trip_stops SET empties_expected = qty WHERE stop_type = 'collect_empty';

-- Not-yet-delivered stops on planned/ongoing trips become swaps (refill gallons come back as empties),
-- unless the order's empties were already picked up on an earlier trip.
UPDATE trip_stops s
  JOIN trips t ON t.id = s.trip_id
   SET s.empties_expected = (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi
                              WHERE oi.order_id = s.order_id AND oi.needs_empty_return = 1)
 WHERE s.stop_type = 'deliver_full' AND s.status = 'pending' AND t.status IN ('planned','on_the_way')
   AND s.order_id NOT IN (SELECT order_id FROM (SELECT order_id FROM trip_stops
                            WHERE stop_type = 'collect_empty' AND status = 'done') AS done_pickups);

-- Empties-pickup stops not yet done on planned trips become full swap stops, so those orders finish in one visit.
UPDATE trip_stops s
  JOIN trips t ON t.id = s.trip_id
   SET s.stop_type = 'deliver_full',
       s.qty = (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi WHERE oi.order_id = s.order_id)
 WHERE s.stop_type = 'collect_empty' AND s.status = 'pending' AND t.status = 'planned';

UPDATE products SET description = 'We bring a full gallon and swap it for your empty one at your door.'
 WHERE name = '5-Gallon Refill';
UPDATE products SET description = 'A brand-new 5-gallon round container, filled and sealed. Get this if you have no empty gallon to swap.'
 WHERE name = 'New Gallon + Water';
