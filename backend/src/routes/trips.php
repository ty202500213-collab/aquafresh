<?php
// Trips (truckloads): builder, crew, stops, start/finish, remittance — plus the driver view.
//
// Order flow on trips (one trip, one visit):
//   every delivery order: pending -> scheduled -> out_for_delivery -> delivered -> completed
//   The single stop is a SWAP: the crew hands over full gallons and takes the customer's empties
//   (trip_stops.empties_expected = refill gallons) in the same visit.
//   COD orders become paid/completed when the branch receives the trip's cash (remittance).
//   Remittance: the trip's driver hands over the cash (pending) -> the manager counts it (received,
//   or discrepancy when it doesn't match) -> a manager verifies it (verified).
// Charges at the door: gallons kept without an empty (after any gallon credit) cost the branch's
//   gallon charge; damaged empties cost the damage penalty. Both are added to the order total.
// Gallon pool (branch_gallons): starting a trip takes the swap gallons out of Filled; each swap puts the
//   empties into Empty (cracked ones into Damaged) and updates the customer's gallons_owed; a failed stop or
//   a trip cancelled on the road puts the full gallons back into Filled.
//   Older orders made under the two-trip flow ('collect_empty' stops, 'collected'/'refilling')
//   still finish normally: they just get their delivery stop.

function load_trip(int $id, bool $lock = false): array
{
    $stmt = db()->prepare('SELECT * FROM trips WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''));
    $stmt->execute([$id]);
    $t = $stmt->fetch();
    if (!$t) {
        throw new HttpError(404, 'Trip not found.');
    }
    return $t;
}

function trip_summary(array $t): array
{
    $id = (int) $t['id'];
    $crew = db()->prepare(
        'SELECT c.user_id, c.role, u.full_name, u.phone FROM trip_crew c JOIN users u ON u.id = c.user_id
          WHERE c.trip_id = ? ORDER BY c.role, u.full_name'
    );
    $crew->execute([$id]);
    $stats = db()->prepare(
        "SELECT COUNT(*) AS stops,
                COUNT(CASE WHEN status = 'done' THEN 1 END) AS done,
                COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
                COALESCE(SUM(qty), 0) AS load_qty,
                COALESCE(SUM(empties_expected), 0) AS empties_qty,
                COALESCE(SUM(CASE WHEN stop_type = 'deliver_full' AND status <> 'failed' THEN empties_expected END), 0) AS pool_qty,
                COALESCE(SUM(CASE WHEN stop_type = 'deliver_full' THEN qty END), 0) AS deliver_qty,
                COALESCE(SUM(CASE WHEN status = 'done' THEN cash_collected END), 0) AS cash
           FROM trip_stops WHERE trip_id = ?"
    );
    $stats->execute([$id]);
    $s = $stats->fetch();
    $r = load_remittance($id);

    $crewRows = $crew->fetchAll();
    $driver = null;
    foreach ($crewRows as $c) {
        if ($c['role'] === 'driver') {
            $driver = $c;
        }
    }
    return [
        'id' => $id,
        'branch_id' => (int) $t['branch_id'],
        'branch_name' => $t['branch_name'] ?? null,
        'trip_date' => $t['trip_date'],
        'trip_no' => (int) $t['trip_no'],
        'label' => 'Trip ' . $t['trip_no'] . ' · ' . date('M j', strtotime($t['trip_date'])),
        'departure_time' => $t['departure_time'] ? substr($t['departure_time'], 0, 5) : null,
        'trip_type' => $t['trip_type'],
        'vehicle_type' => $t['vehicle_type'] ?? 'truck',
        'truck_name' => $t['truck_name'],
        'gallons_capacity' => (int) $t['gallons_capacity'],
        'status' => $t['status'],
        'started_at' => $t['started_at'],
        'ended_at' => $t['ended_at'],
        'driver' => $driver ? ['id' => (int) $driver['user_id'], 'full_name' => $driver['full_name'], 'phone' => $driver['phone']] : null,
        'crew' => array_map(static fn ($c) => [
            'id' => (int) $c['user_id'], 'full_name' => $c['full_name'], 'role' => $c['role'], 'phone' => $c['phone'],
        ], $crewRows),
        'stops_count' => (int) $s['stops'],
        'stops_done' => (int) $s['done'],
        'stops_failed' => (int) $s['failed'],
        'load_qty' => (int) $s['load_qty'],
        'empties_qty' => (int) $s['empties_qty'],
        'deliver_qty' => (int) $s['deliver_qty'],
        // Each empty takes the place of a full gallon handed over, so only the full load counts.
        'over_capacity' => (int) $s['deliver_qty'] > (int) $t['gallons_capacity'],
        // Shared-pool gallons this trip takes out of Filled stock (one per empty to swap).
        'pool_qty' => (int) $s['pool_qty'],
        'cash_collected' => money($s['cash']),
        'remittance' => $r ? remittance_payload($r) : null,
    ];
}

const REMIT_STATUS_LABELS = ['pending' => 'Handed over', 'received' => 'Received', 'verified' => 'Verified', 'discrepancy' => 'Discrepancy'];

function load_remittance(int $tripId, bool $lock = false): ?array
{
    $stmt = db()->prepare(
        'SELECT r.*, ru.full_name AS received_by_name, su.full_name AS submitted_by_name, vu.full_name AS verified_by_name
           FROM remittances r
           LEFT JOIN users ru ON ru.id = r.received_by
           LEFT JOIN users su ON su.id = r.submitted_by
           LEFT JOIN users vu ON vu.id = r.verified_by
          WHERE r.trip_id = ?' . ($lock ? ' FOR UPDATE' : '')
    );
    $stmt->execute([$tripId]);
    return $stmt->fetch() ?: null;
}

function remittance_payload(array $r): array
{
    $num = static fn ($v) => $v === null ? null : (float) $v;
    return [
        'status' => $r['status'],
        'status_label' => REMIT_STATUS_LABELS[$r['status']],
        'expected_amount' => (float) $r['expected_amount'],
        'submitted_amount' => $num($r['submitted_amount']),
        'submitted_by' => $r['submitted_by_name'] ?? null,
        'submitted_at' => $r['submitted_at'],
        'submit_notes' => $r['submit_notes'],
        'received_amount' => $num($r['received_amount']),
        'difference' => $num($r['difference']),
        'received_by' => $r['received_by_name'] ?? null,
        'received_by_id' => isset($r['received_by']) ? (int) $r['received_by'] : null,
        'received_at' => $r['received_at'],
        'notes' => $r['notes'],
        'verified_by' => $r['verified_by_name'] ?? null,
        'verified_at' => $r['verified_at'],
        'verify_notes' => $r['verify_notes'],
    ];
}

/** Cash recorded at a trip's finished stops (what the driver should hand over). */
function trip_cash(int $tripId): float
{
    $cash = db()->prepare("SELECT COALESCE(SUM(cash_collected), 0) FROM trip_stops WHERE trip_id = ? AND status = 'done'");
    $cash->execute([$tripId]);
    return money($cash->fetchColumn());
}

function trip_detail(int $id): array
{
    $stmt = db()->prepare(
        'SELECT t.*, b.name AS branch_name, b.lat AS branch_lat, b.lng AS branch_lng, b.street_address, b.barangay, b.city,
                b.gallon_charge, b.damage_penalty
           FROM trips t JOIN branches b ON b.id = t.branch_id WHERE t.id = ?'
    );
    $stmt->execute([$id]);
    $t = $stmt->fetch();
    if (!$t) {
        throw new HttpError(404, 'Trip not found.');
    }
    $stops = db()->prepare(
        'SELECT s.*, o.order_no, o.status AS order_status, o.total, o.charges_total, o.is_express, o.payment_method, o.payment_status, o.notes AS order_notes,
                (SELECT COALESCE(SUM(c.amount), 0) FROM order_charges c WHERE c.trip_stop_id = s.id) AS stop_charges,
                COALESCE(u.full_name, o.customer_name) AS customer_name, u.phone AS customer_phone, u.gallons_owed,
                a.recipient_name, a.contact_number, a.alt_contact_number, a.street_house, a.barangay, a.city, a.province,
                a.landmark, a.delivery_notes, a.lat, a.lng, ' . items_text_sql() . ',
                (SELECT COALESCE(SUM(s2.cash_collected), 0) FROM trip_stops s2
                  WHERE s2.order_id = o.id AND s2.status = \'done\' AND s2.id <> s.id) AS cash_other_stops
           FROM trip_stops s
           JOIN orders o ON o.id = s.order_id
           LEFT JOIN users u ON u.id = o.customer_id
           LEFT JOIN addresses a ON a.id = o.address_id
          WHERE s.trip_id = ? ORDER BY s.stop_no, s.id'
    );
    $stops->execute([$id]);

    $out = trip_summary($t);
    $out['gallon_stock'] = gallon_pool((int) $t['branch_id']);
    // Used by the "Delivered & swapped" form to show charges before saving.
    $out['fees'] = ['gallon_charge' => (float) $t['gallon_charge'], 'damage_penalty' => (float) $t['damage_penalty']];
    $out['branch'] = [
        'name' => $t['branch_name'], 'lat' => (float) $t['branch_lat'], 'lng' => (float) $t['branch_lng'],
        'address' => "{$t['street_address']}, {$t['barangay']}, {$t['city']}",
    ];
    $stopRows = $stops->fetchAll();
    $unread = unread_message_counts(['role' => 'delivery_staff'], array_column($stopRows, 'order_id'));
    $out['stops'] = array_map(static function ($s) use ($unread) {
        $amountDue = amount_due($s['payment_method'], $s['payment_status'], (float) $s['total'], (float) $s['charges_total'], (float) $s['cash_other_stops']);
        return [
            'id' => (int) $s['id'],
            'stop_no' => (int) $s['stop_no'],
            'stop_type' => $s['stop_type'],
            'qty' => (int) $s['qty'],
            'empties_expected' => (int) $s['empties_expected'],
            'status' => $s['status'],
            'failed_reason' => $s['failed_reason'],
            'notes' => $s['notes'],
            'cash_collected' => (float) $s['cash_collected'],
            'empties_collected' => (int) $s['empties_collected'],
            'empties_damaged' => (int) $s['empties_damaged'],
            'damage_reason' => $s['damage_reason'],
            'damage_photo_url' => upload_url($s['damage_photo']),
            'charges' => (float) $s['stop_charges'],
            'customer_gallons_owed' => $s['gallons_owed'] === null ? null : (int) $s['gallons_owed'],
            'proof_photo_url' => upload_url($s['proof_photo']),
            'done_at' => $s['done_at'],
            'amount_due' => $amountDue,
            'unread_messages' => $unread[(int) $s['order_id']] ?? 0,
            'order' => [
                'id' => (int) $s['order_id'],
                'order_no' => $s['order_no'],
                'status' => $s['order_status'],
                'status_label' => ORDER_STATUS_LABELS[$s['order_status']],
                'total' => (float) $s['total'],
                'charges_total' => (float) $s['charges_total'],
                'is_express' => (bool) $s['is_express'],
                'payment_method' => $s['payment_method'],
                'payment_status' => $s['payment_status'],
                'items_text' => $s['items_text'],
                'notes' => $s['order_notes'],
            ],
            'customer_name' => $s['recipient_name'] ?: $s['customer_name'],
            'phone' => $s['contact_number'] ?: $s['customer_phone'],
            'alt_phone' => $s['alt_contact_number'],
            'address' => format_address($s),
            'landmark' => $s['landmark'],
            'delivery_notes' => $s['delivery_notes'],
            'lat' => $s['lat'] === null ? null : (float) $s['lat'],
            'lng' => $s['lng'] === null ? null : (float) $s['lng'],
        ];
    }, $stopRows);
    return $out;
}

/**
 * The one stop an order needs: deliver all full gallons and swap in the empties.
 * Null if it can't go on a trip.
 */
function next_stop_for(array $o): ?array
{
    if ($o['fulfillment'] !== 'delivery') {
        return null;
    }
    if ($o['status'] === 'pending') {
        $empties = has_collected_empties((int) $o['id']) ? 0 : refill_qty((int) $o['id']);
        return ['type' => 'deliver_full', 'qty' => total_qty((int) $o['id']), 'empties' => $empties];
    }
    if (in_array($o['status'], ['collected', 'refilling'], true)) {
        // Older two-trip order: empties were already picked up.
        return ['type' => 'deliver_full', 'qty' => total_qty((int) $o['id']), 'empties' => 0];
    }
    return null;
}

/** True when an older two-trip order already had its empties picked up. */
function has_collected_empties(int $orderId): bool
{
    $stmt = db()->prepare("SELECT 1 FROM trip_stops WHERE order_id = ? AND stop_type = 'collect_empty' AND status = 'done'");
    $stmt->execute([$orderId]);
    return (bool) $stmt->fetchColumn();
}

function order_has_open_stop(int $orderId): bool
{
    $stmt = db()->prepare(
        "SELECT 1 FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE s.order_id = ? AND s.status = 'pending' AND t.status IN ('planned','on_the_way')"
    );
    $stmt->execute([$orderId]);
    return (bool) $stmt->fetchColumn();
}

// ---------------------------------------------------------------- admin: trips

function route_admin_trips(): void
{
    $user = require_staff();
    $p = [];
    $where = branch_scope_sql($user, 't.branch_id', $p, query_int('branch_id'));
    $date = query_date('date');
    if (query_param('status') === 'unremitted' && !$date) {
        // Cash waiting to be handed over must always show, whatever the trip's scheduled date.
    } elseif ($date) {
        $where .= ' AND t.trip_date = ?';
        $p[] = $date;
    } else {
        $from = query_date('from', date('Y-m-d', strtotime('-7 days')));
        $to = query_date('to', date('Y-m-d', strtotime('+7 days')));
        $where .= ' AND t.trip_date BETWEEN ? AND ?';
        array_push($p, $from, $to);
    }
    $status = query_param('status');
    if (in_array($status, ['planned', 'on_the_way', 'completed', 'cancelled'], true)) {
        $where .= ' AND t.status = ?';
        $p[] = $status;
    } elseif ($status === 'unremitted') {
        // Cash not yet counted by the branch (driver may have handed it over already: "pending").
        // Only trips that actually brought cash back need a remittance.
        $where .= " AND t.status = 'completed' AND NOT EXISTS (SELECT 1 FROM remittances r WHERE r.trip_id = t.id AND r.status <> 'pending')
                    AND EXISTS (SELECT 1 FROM trip_stops cs WHERE cs.trip_id = t.id AND cs.status = 'done' AND cs.cash_collected > 0)";
    }
    $stmt = db()->prepare(
        "SELECT t.*, b.name AS branch_name FROM trips t JOIN branches b ON b.id = t.branch_id
          WHERE 1 = 1 $where ORDER BY t.trip_date DESC, t.branch_id, t.trip_no LIMIT 200"
    );
    $stmt->execute($p);
    json_response(['trips' => array_map('trip_summary', $stmt->fetchAll())]);
}

function route_admin_trip(int $id): void
{
    $user = require_staff();
    $t = load_trip($id);
    assert_branch_access($user, (int) $t['branch_id']);
    json_response(['trip' => trip_detail($id)]);
}

/** Orders that can be added to a trip at this branch. */
function route_trip_candidates(): void
{
    $user = require_staff();
    $branchId = query_int('branch_id');
    if (!$branchId) {
        throw new HttpError(422, 'Choose a branch.');
    }
    assert_branch_access($user, $branchId);
    $stmt = db()->prepare(
        "SELECT o.*, u.full_name AS customer_full_name, u.phone AS customer_phone,
                a.street_house, a.barangay, a.city, a.province, a.lat, a.lng, " . items_text_sql() . "
           FROM orders o
           LEFT JOIN users u ON u.id = o.customer_id
           LEFT JOIN addresses a ON a.id = o.address_id
          WHERE o.branch_id = ? AND o.fulfillment = 'delivery' AND o.status IN ('pending','collected','refilling')
            AND " . payment_ready_sql() . "
          ORDER BY o.preferred_date, o.created_at"
    );
    $stmt->execute([$branchId]);
    $out = [];
    foreach ($stmt->fetchAll() as $o) {
        if (order_has_open_stop((int) $o['id'])) {
            continue;
        }
        $next = next_stop_for($o);
        if (!$next) {
            continue;
        }
        $row = order_summary($o);
        $row['stop_type'] = $next['type'];
        $row['qty'] = $next['qty'];
        $row['empties_expected'] = $next['empties'];
        $row['address'] = format_address($o);
        $row['area'] = $o['barangay'] ?: null;
        $row['lat'] = $o['lat'] === null ? null : (float) $o['lat'];
        $row['lng'] = $o['lng'] === null ? null : (float) $o['lng'];
        $out[] = $row;
    }
    json_response(['orders' => $out, 'gallon_stock' => gallon_pool($branchId)]);
}

function route_crew_options(): void
{
    $user = require_staff();
    $branchId = query_int('branch_id');
    if (!$branchId) {
        throw new HttpError(422, 'Choose a branch.');
    }
    assert_branch_access($user, $branchId);
    $stmt = db()->prepare(
        "SELECT DISTINCT u.id, u.full_name, u.phone, u.password_hash IS NOT NULL AS has_login,
                (SELECT COUNT(*) FROM trip_crew c JOIN trips t ON t.id = c.trip_id
                  WHERE c.user_id = u.id AND t.status = 'on_the_way') AS on_trip,
                (SELECT COUNT(*) FROM trip_crew c JOIN trips t ON t.id = c.trip_id
                  WHERE c.user_id = u.id AND c.role = 'driver' AND t.status = 'completed') AS trips_driven
           FROM staff_assignments sa JOIN users u ON u.id = sa.user_id
          WHERE sa.branch_id = ? AND sa.is_active = 1 AND u.is_active = 1 AND sa.role = 'delivery_staff'
          ORDER BY u.full_name"
    );
    $stmt->execute([$branchId]);
    json_response(['crew' => array_map(static fn ($c) => [
        'id' => (int) $c['id'], 'full_name' => $c['full_name'], 'phone' => $c['phone'],
        'role' => 'delivery_staff', 'has_login' => (bool) $c['has_login'], 'on_trip' => (int) $c['on_trip'] > 0,
        'trips_driven' => (int) $c['trips_driven'],
    ], $stmt->fetchAll())]);
}

function validate_trip_fields(array $body, int $branchId): array
{
    $errors = [];
    $truck = mb_substr(str_field($body, 'truck_name'), 0, 50);
    if ($truck === '') {
        $errors['truck_name'] = 'Enter the vehicle name or plate.';
    }
    $capacity = int_field($body, 'gallons_capacity', 50);
    if ($capacity < 1 || $capacity > 1000) {
        $errors['gallons_capacity'] = 'Capacity must be between 1 and 1000 gallons.';
    }
    $vehicle = str_field($body, 'vehicle_type') ?: 'truck';
    if (!in_array($vehicle, ['truck', 'tricycle'], true)) {
        $errors['vehicle_type'] = 'Choose a truck or a tricycle.';
    }
    $type = str_field($body, 'trip_type') ?: 'mixed';
    if (!in_array($type, ['collection', 'delivery', 'mixed'], true)) {
        $type = 'mixed';
    }
    $time = str_field($body, 'departure_time');
    if ($time !== '' && !valid_time($time)) {
        $errors['departure_time'] = 'Enter a valid time.';
    }
    $driverId = int_field($body, 'driver_id');
    $helperIds = array_values(array_unique(array_filter(array_map('intval', is_array($body['helper_ids'] ?? null) ? $body['helper_ids'] : []))));
    if (!$driverId) {
        $errors['driver_id'] = 'Choose a driver.';
    }
    fail_if($errors);

    // Crew must be this branch's Delivery Staff. The role on this trip (driver / helper) is chosen here:
    // anyone on the crew can drive, as long as they can log in to the driver app.
    $check = db()->prepare("SELECT 1 FROM staff_assignments WHERE user_id = ? AND branch_id = ? AND is_active = 1 AND role = 'delivery_staff'");
    $check->execute([$driverId, $branchId]);
    if (!$check->fetchColumn()) {
        throw new HttpError(422, 'The selected driver is not Delivery Staff at this branch.', ['driver_id' => 'Not Delivery Staff at this branch.']);
    }
    $login = db()->prepare('SELECT password_hash IS NOT NULL FROM users WHERE id = ?');
    $login->execute([$driverId]);
    if (!(int) $login->fetchColumn()) {
        throw new HttpError(422, 'The driver needs a login to use the driver app. Set a password for them in Staff first.', ['driver_id' => 'Needs a login to drive.']);
    }
    foreach ($helperIds as $h) {
        if ($h === $driverId) {
            continue;
        }
        $check->execute([$h, $branchId]);
        if (!$check->fetchColumn()) {
            throw new HttpError(422, 'One of the helpers is not assigned to this branch.');
        }
    }
    return [
        'truck_name' => $truck, 'vehicle_type' => $vehicle, 'gallons_capacity' => $capacity, 'trip_type' => $type,
        'departure_time' => $time === '' ? null : $time, 'driver_id' => $driverId,
        'helper_ids' => array_values(array_diff($helperIds, [$driverId])),
    ];
}

function save_crew(int $tripId, int $driverId, array $helperIds): void
{
    db()->prepare('DELETE FROM trip_crew WHERE trip_id = ?')->execute([$tripId]);
    $ins = db()->prepare('INSERT INTO trip_crew (trip_id, user_id, role) VALUES (?, ?, ?)');
    $ins->execute([$tripId, $driverId, 'driver']);
    foreach ($helperIds as $h) {
        $ins->execute([$tripId, $h, 'helper']);
    }
}

function route_create_trip(): void
{
    $user = require_manager();
    $body = json_body();
    $branchId = int_field($body, 'branch_id');
    if (!$branchId) {
        throw new HttpError(422, 'Choose a branch.', ['branch_id' => 'Choose a branch.']);
    }
    assert_branch_access($user, $branchId);
    $branch = load_branch($branchId);
    $date = str_field($body, 'trip_date');
    if (!valid_date($date)) {
        throw new HttpError(422, 'Choose the trip date.', ['trip_date' => 'Choose a date.']);
    }
    if ($date < date('Y-m-d')) {
        throw new HttpError(422, 'Trip date cannot be in the past.', ['trip_date' => 'Cannot be in the past.']);
    }
    $f = validate_trip_fields($body, $branchId);
    $orderIds = array_values(array_unique(array_map('intval', is_array($body['order_ids'] ?? null) ? $body['order_ids'] : [])));

    $tripId = tx(static function () use ($user, $branch, $branchId, $date, $f, $orderIds) {
        $n = db()->prepare('SELECT COALESCE(MAX(trip_no), 0) + 1 FROM trips WHERE branch_id = ? AND trip_date = ? FOR UPDATE');
        $n->execute([$branchId, $date]);
        $tripNo = (int) $n->fetchColumn();
        db()->prepare(
            'INSERT INTO trips (branch_id, trip_date, trip_no, departure_time, trip_type, vehicle_type, truck_name, gallons_capacity, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )->execute([$branchId, $date, $tripNo, $f['departure_time'] ?? ($tripNo === 1 ? $branch['first_trip_time'] : null),
            $f['trip_type'], $f['vehicle_type'], $f['truck_name'], $f['gallons_capacity'], $user['id']]);
        $tripId = (int) db()->lastInsertId();
        save_crew($tripId, $f['driver_id'], $f['helper_ids']);
        if ($orderIds) {
            add_orders_to_trip(load_trip($tripId, true), $orderIds, $user['id']);
        }
        notify_crew($tripId, 'New trip assigned', 'Trip ' . $tripNo . ' on ' . date('D, M j', strtotime($date)) . ' · ' . $f['truck_name']);
        return $tripId;
    });
    json_response(['trip' => trip_detail($tripId)], 201);
}

function route_update_trip(int $id): void
{
    $user = require_manager();
    $body = json_body();
    tx(static function () use ($user, $id, $body) {
        $t = load_trip($id, true);
        assert_branch_access($user, (int) $t['branch_id']);
        if ($t['status'] !== 'planned') {
            throw new HttpError(409, 'Only planned trips can be edited.');
        }
        $f = validate_trip_fields($body, (int) $t['branch_id']);
        db()->prepare('UPDATE trips SET vehicle_type = ?, truck_name = ?, gallons_capacity = ?, trip_type = ?, departure_time = ? WHERE id = ?')
            ->execute([$f['vehicle_type'], $f['truck_name'], $f['gallons_capacity'], $f['trip_type'], $f['departure_time'], $id]);
        save_crew($id, $f['driver_id'], $f['helper_ids']);
    });
    json_response(['trip' => trip_detail($id)]);
}

function add_orders_to_trip(array $trip, array $orderIds, int $by): void
{
    if ($trip['status'] !== 'planned' && $trip['status'] !== 'on_the_way') {
        throw new HttpError(409, 'Stops can only be added to planned or ongoing trips.');
    }
    $next = db()->prepare('SELECT COALESCE(MAX(stop_no), 0) + 1 FROM trip_stops WHERE trip_id = ?');
    $next->execute([$trip['id']]);
    $stopNo = (int) $next->fetchColumn();
    $ins = db()->prepare('INSERT INTO trip_stops (trip_id, order_id, stop_type, stop_no, qty, empties_expected) VALUES (?, ?, ?, ?, ?, ?)');
    $label = 'Trip ' . $trip['trip_no'] . ' (' . date('M j', strtotime($trip['trip_date'])) . ')';
    foreach ($orderIds as $oid) {
        $o = load_order_row((int) $oid, true);
        if ((int) $o['branch_id'] !== (int) $trip['branch_id']) {
            throw new HttpError(422, "Order {$o['order_no']} belongs to another branch.");
        }
        if (order_has_open_stop((int) $o['id'])) {
            throw new HttpError(409, "Order {$o['order_no']} is already on a trip.");
        }
        if (!payment_ready($o)) {
            throw new HttpError(409, "Order {$o['order_no']} is waiting for its GCash payment to be verified.");
        }
        $stop = next_stop_for($o);
        if (!$stop) {
            throw new HttpError(409, "Order {$o['order_no']} cannot be added to a trip right now.");
        }
        $ins->execute([$trip['id'], $o['id'], $stop['type'], $stopNo++, $stop['qty'], $stop['empties']]);
        if ($o['status'] === 'pending') {
            db()->prepare('UPDATE orders SET preferred_date = ? WHERE id = ?')->execute([$trip['trip_date'], $o['id']]);
            $o['preferred_date'] = $trip['trip_date'];
            set_order_status($o, 'scheduled', ($stop['empties'] > 0 ? 'Delivery + empties swap' : 'Delivery') . ' on ' . $label, $by);
        } else {
            add_history((int) $o['id'], $o['status'], 'Delivery scheduled on ' . $label, $by);
            if ($o['customer_id']) {
                notify((int) $o['customer_id'], 'Delivery scheduled · ' . $o['order_no'],
                    'Your refilled gallons go out on ' . date('D, M j', strtotime($trip['trip_date'])) . '.', (int) $o['id']);
            }
        }
        if ($trip['status'] === 'on_the_way') {
            if ($stop['empties'] > 0 && trip_was_loaded((int) $trip['id'])) {
                move_gallons((int) $trip['branch_id'], 'load', -$stop['empties'], 0, 0,
                    ['trip_id' => (int) $trip['id'], 'order_id' => (int) $o['id'], 'note' => "Added to $label", 'by' => $by]);
            }
            mark_out_for_delivery(load_order_row((int) $o['id']), $stop['empties'], $label, $by);
        }
    }
}

function route_trip_add_stops(int $id): void
{
    $user = require_manager();
    $ids = json_body()['order_ids'] ?? [];
    if (!is_array($ids) || !$ids) {
        throw new HttpError(422, 'Select at least one order.');
    }
    tx(static function () use ($user, $id, $ids) {
        $t = load_trip($id, true);
        assert_branch_access($user, (int) $t['branch_id']);
        add_orders_to_trip($t, array_values(array_unique(array_map('intval', $ids))), $user['id']);
    });
    json_response(['trip' => trip_detail($id)]);
}

/** Puts an order back where it was before a stop that didn't happen. */
function revert_order_after_stop(array $o, string $stopType, string $note, int $by): void
{
    if ($stopType === 'collect_empty') {
        set_order_status($o, 'pending', $note, $by);
    } elseif (has_collected_empties((int) $o['id'])) {
        // Older two-trip order: empties are already at the station, water waits for the next trip.
        if ($o['status'] !== 'refilling') {
            set_order_status($o, 'refilling', $note, $by);
        } else {
            add_history((int) $o['id'], 'refilling', $note, $by);
        }
    } else {
        set_order_status($o, 'pending', $note, $by);
    }
}

function route_trip_remove_stop(int $id, int $stopId): void
{
    $user = require_manager();
    tx(static function () use ($user, $id, $stopId) {
        $t = load_trip($id, true);
        assert_branch_access($user, (int) $t['branch_id']);
        $s = db()->prepare('SELECT * FROM trip_stops WHERE id = ? AND trip_id = ?');
        $s->execute([$stopId, $id]);
        $stop = $s->fetch();
        if (!$stop) {
            throw new HttpError(404, 'Stop not found.');
        }
        if ($stop['status'] !== 'pending' || !in_array($t['status'], ['planned', 'on_the_way'], true)) {
            throw new HttpError(409, 'This stop can no longer be removed.');
        }
        db()->prepare('DELETE FROM trip_stops WHERE id = ?')->execute([$stopId]);
        return_stop_gallons($t, $stop, 'Removed from Trip ' . $t['trip_no'], $user['id']);
        revert_order_after_stop(load_order_row((int) $stop['order_id'], true), $stop['stop_type'], 'Removed from Trip ' . $t['trip_no'], $user['id']);
        renumber_stops($id);
    });
    json_response(['trip' => trip_detail($id)]);
}

function renumber_stops(int $tripId): void
{
    $ids = db()->prepare('SELECT id FROM trip_stops WHERE trip_id = ? ORDER BY stop_no, id');
    $ids->execute([$tripId]);
    $upd = db()->prepare('UPDATE trip_stops SET stop_no = ? WHERE id = ?');
    foreach ($ids->fetchAll(PDO::FETCH_COLUMN) as $i => $sid) {
        $upd->execute([$i + 1, $sid]);
    }
}

function route_trip_reorder(int $id): void
{
    $user = require_staff();
    $ids = json_body()['stop_ids'] ?? [];
    if (!is_array($ids)) {
        throw new HttpError(422, 'Invalid stop order.');
    }
    tx(static function () use ($user, $id, $ids) {
        $t = load_trip($id, true);
        if (in_array($user['role'], STAFF_ROLES, true)) {
            assert_branch_access($user, (int) $t['branch_id']);
        }
        $upd = db()->prepare('UPDATE trip_stops SET stop_no = ? WHERE id = ? AND trip_id = ?');
        foreach (array_values($ids) as $i => $sid) {
            $upd->execute([$i + 1, (int) $sid, $id]);
        }
        renumber_stops($id);
    });
    json_response(['trip' => trip_detail($id)]);
}

function route_cancel_trip(int $id): void
{
    $user = require_manager();
    tx(static function () use ($user, $id) {
        $t = load_trip($id, true);
        assert_branch_access($user, (int) $t['branch_id']);
        if ($t['status'] === 'on_the_way') {
            // Turned back after loading: allowed only before any stop was recorded.
            $rec = db()->prepare("SELECT COUNT(*) FROM trip_stops WHERE trip_id = ? AND status <> 'pending'");
            $rec->execute([$id]);
            if ((int) $rec->fetchColumn() > 0) {
                throw new HttpError(409, 'Some stops are already recorded. Mark the rest as failed and finish the trip instead.');
            }
        } elseif ($t['status'] !== 'planned') {
            throw new HttpError(409, 'Only planned or just-started trips can be cancelled.');
        }
        $stops = db()->prepare("SELECT * FROM trip_stops WHERE trip_id = ? AND status = 'pending'");
        $stops->execute([$id]);
        foreach ($stops->fetchAll() as $s) {
            db()->prepare('DELETE FROM trip_stops WHERE id = ?')->execute([$s['id']]);
            return_stop_gallons($t, $s, 'Trip ' . $t['trip_no'] . ' was cancelled', $user['id']);
            revert_order_after_stop(load_order_row((int) $s['order_id'], true), $s['stop_type'], 'Trip ' . $t['trip_no'] . ' was cancelled', $user['id']);
        }
        db()->prepare("UPDATE trips SET status = 'cancelled' WHERE id = ?")->execute([$id]);
        notify_crew($id, 'Trip cancelled', 'Trip ' . $t['trip_no'] . ' on ' . date('M j', strtotime($t['trip_date'])) . ' was cancelled.');
    });
    json_response(['trip' => trip_detail($id)]);
}

function notify_crew(int $tripId, string $title, string $message): void
{
    $crew = db()->prepare('SELECT c.user_id FROM trip_crew c JOIN users u ON u.id = c.user_id WHERE c.trip_id = ? AND u.password_hash IS NOT NULL');
    $crew->execute([$tripId]);
    foreach ($crew->fetchAll(PDO::FETCH_COLUMN) as $uid) {
        notify((int) $uid, $title, $message, null, $tripId);
    }
}

// ---------------------------------------------------------------- trip actions (admin + crew)

function start_trip(int $id, array $user): void
{
    tx(static function () use ($id, $user) {
        $t = load_trip($id, true);
        if ($t['status'] !== 'planned') {
            throw new HttpError(409, 'This trip has already started or is closed.');
        }
        // Leaving earlier than planned: move the trip (and its orders) to today so cash,
        // remittances and reports all land on the day it actually ran.
        $today = date('Y-m-d');
        if ($t['trip_date'] > $today) {
            if (!bool_field(json_body(), 'start_early')) {
                throw new HttpError(409, 'This trip is planned for ' . date('D, M j', strtotime($t['trip_date'])) . '. Confirm to start it today instead.');
            }
            $n = db()->prepare('SELECT COALESCE(MAX(trip_no), 0) + 1 FROM trips WHERE branch_id = ? AND trip_date = ?');
            $n->execute([$t['branch_id'], $today]);
            $newNo = (int) $n->fetchColumn();
            db()->prepare('UPDATE trips SET trip_date = ?, trip_no = ? WHERE id = ?')->execute([$today, $newNo, $id]);
            db()->prepare(
                'UPDATE orders o JOIN trip_stops s ON s.order_id = o.id SET o.preferred_date = ? WHERE s.trip_id = ? AND o.preferred_date > ?'
            )->execute([$today, $id, $today]);
            $t['trip_date'] = $today;
            $t['trip_no'] = $newNo;
        }
        $stops = db()->prepare("SELECT * FROM trip_stops WHERE trip_id = ? AND status = 'pending'");
        $stops->execute([$id]);
        $rows = $stops->fetchAll();
        if (!$rows) {
            throw new HttpError(409, 'Add at least one stop before starting the trip.');
        }
        // Load the swap gallons from the branch's Filled stock (blocks the start if there aren't enough).
        $load = 0;
        foreach ($rows as $s) {
            if ($s['stop_type'] === 'deliver_full') {
                $load += (int) $s['empties_expected'];
            }
        }
        if ($load > 0) {
            $pool = gallon_pool((int) $t['branch_id'], true);
            if ($pool['filled'] < $load) {
                throw new HttpError(409, "Not enough filled gallons: this trip needs $load but the branch has {$pool['filled']}. "
                    . 'Refill empties on the Inventory page first, or remove some stops.');
            }
            move_gallons((int) $t['branch_id'], 'load', -$load, 0, 0,
                ['trip_id' => $id, 'note' => 'Trip ' . $t['trip_no'] . ' loaded', 'by' => $user['id']]);
        }
        db()->prepare("UPDATE trips SET status = 'on_the_way', started_at = NOW() WHERE id = ?")->execute([$id]);
        foreach ($rows as $s) {
            $o = load_order_row((int) $s['order_id'], true);
            if ($s['stop_type'] === 'deliver_full') {
                mark_out_for_delivery($o, (int) $s['empties_expected'], 'Trip ' . $t['trip_no'] . ' left the station', $user['id']);
            } elseif ($o['customer_id']) {
                notify((int) $o['customer_id'], 'Crew on the way · ' . $o['order_no'],
                    'Please prepare ' . $s['qty'] . ' empty gallon' . ($s['qty'] > 1 ? 's' : '') . ' for pickup.', (int) $o['id']);
            }
        }
    });
}

/** Full gallons of a stop that won't be delivered go back into Filled stock (only if the trip had loaded them). */
function return_stop_gallons(array $trip, array $stop, string $note, int $by): void
{
    $qty = (int) $stop['empties_expected'];
    if ($trip['status'] !== 'on_the_way' || $stop['stop_type'] !== 'deliver_full' || $qty <= 0 || !trip_was_loaded((int) $trip['id'])) {
        return;
    }
    move_gallons((int) $trip['branch_id'], 'return_full', $qty, 0, 0,
        ['trip_id' => (int) $trip['id'], 'order_id' => (int) $stop['order_id'], 'note' => $note, 'by' => $by]);
}

/** Out for delivery; the customer is reminded to have their empties ready for the swap. */
function mark_out_for_delivery(array $o, int $empties, string $note, int $by): void
{
    set_order_status($o, 'out_for_delivery', $note, $by, false);
    if ($o['customer_id']) {
        notify((int) $o['customer_id'], 'Order ' . $o['order_no'] . ': Out for delivery',
            $empties > 0
                ? 'Your water is on the way! Please have ' . $empties . ' empty gallon' . ($empties > 1 ? 's' : '') . ' ready to swap.'
                : 'Your water is on the way!',
            (int) $o['id']);
        sms_customer((int) $o['customer_id'], 'Order ' . $o['order_no'] . ' is on the way!'
            . ($empties > 0 ? ' Please have ' . $empties . ' empty gallon' . ($empties > 1 ? 's' : '') . ' ready to swap.' : ''), (int) $o['id']);
    }
}

function finish_trip(int $id, array $user): void
{
    tx(static function () use ($id, $user) {
        $t = load_trip($id, true);
        if ($t['status'] !== 'on_the_way') {
            throw new HttpError(409, 'Only trips that are on the way can be finished.');
        }
        $pending = db()->prepare("SELECT COUNT(*) FROM trip_stops WHERE trip_id = ? AND status = 'pending'");
        $pending->execute([$id]);
        if ((int) $pending->fetchColumn() > 0) {
            throw new HttpError(409, 'Mark every stop as done or failed before finishing the trip.');
        }
        db()->prepare("UPDATE trips SET status = 'completed', ended_at = NOW() WHERE id = ?")->execute([$id]);
        $cash = db()->prepare("SELECT COALESCE(SUM(cash_collected), 0) FROM trip_stops WHERE trip_id = ? AND status = 'done'");
        $cash->execute([$id]);
        notify_branch_staff((int) $t['branch_id'], 'Trip ' . $t['trip_no'] . ' is back',
            $user['full_name'] . ' finished the trip. Cash to remit: ₱' . number_format((float) $cash->fetchColumn(), 2), null, $id);
    });
}

function route_admin_start_trip(int $id): void
{
    $user = require_staff();
    assert_branch_access($user, (int) load_trip($id)['branch_id']);
    start_trip($id, $user);
    json_response(['trip' => trip_detail($id)]);
}

function route_admin_finish_trip(int $id): void
{
    $user = require_staff();
    assert_branch_access($user, (int) load_trip($id)['branch_id']);
    finish_trip($id, $user);
    json_response(['trip' => trip_detail($id)]);
}

/** Records a stop as done or failed. Used by crew (driver app) and by staff. */
function complete_stop(int $stopId, array $user, bool $done, array $body): int
{
    return tx(static function () use ($stopId, $user, $done, $body) {
        $s = db()->prepare('SELECT * FROM trip_stops WHERE id = ? FOR UPDATE');
        $s->execute([$stopId]);
        $stop = $s->fetch();
        if (!$stop) {
            throw new HttpError(404, 'Stop not found.');
        }
        $t = load_trip((int) $stop['trip_id'], true);
        authorize_trip_action($user, $t);
        if ($t['status'] !== 'on_the_way') {
            throw new HttpError(409, 'Start the trip first.');
        }
        if ($stop['status'] !== 'pending') {
            throw new HttpError(409, 'This stop is already recorded.');
        }
        $o = load_order_row((int) $stop['order_id'], true);

        if ($done) {
            $cashInput = num_field($body, 'cash_collected');
            if ($cashInput !== null && ($cashInput < 0 || $cashInput > 100000)) {
                throw new HttpError(422, 'Cash amount looks wrong.', ['cash_collected' => 'Check the amount.']);
            }
            $expected = $stop['stop_type'] === 'collect_empty' ? (int) $stop['qty'] : (int) $stop['empties_expected'];
            $empties = max(0, int_field($body, 'empties_collected', $expected));
            if ($empties > 500) {
                throw new HttpError(422, 'Empties count looks wrong.', ['empties_collected' => 'Check the count.']);
            }
            $damaged = max(0, int_field($body, 'empties_damaged', 0));
            if ($damaged > $empties) {
                throw new HttpError(422, 'Damaged empties can\'t be more than the empties taken back.', ['empties_damaged' => 'Check the count.']);
            }
            if ($empties < $expected && !opt_str($body, 'notes')) {
                throw new HttpError(422, "Only $empties of $expected empties swapped. Add a note explaining why.",
                    ['notes' => 'Explain why empties are short.']);
            }
            $damageReason = null;
            if ($damaged > 0) {
                $damageReason = str_field($body, 'damage_reason');
                if (!isset(DAMAGE_LABELS[$damageReason])) {
                    throw new HttpError(422, 'Choose what is wrong with the damaged gallons.', ['damage_reason' => 'Choose a reason.']);
                }
            }
            // A swap on a one-visit stop: the customer's gallon balance and the charges at the door.
            $swap = $stop['stop_type'] === 'deliver_full' && ($expected > 0 || $empties > 0);
            $charges = ['lines' => [], 'total' => 0.0, 'owed_change' => $expected - $empties, 'charged' => 0, 'credit_used' => 0];
            if ($swap) {
                $owedNow = 0;
                if ($o['customer_id']) {
                    $ow = db()->prepare('SELECT gallons_owed FROM users WHERE id = ? FOR UPDATE');
                    $ow->execute([$o['customer_id']]);
                    $owedNow = (int) $ow->fetchColumn();
                }
                $charges = swap_charges(load_branch((int) $t['branch_id'], false), $expected, $empties, $damaged, $owedNow);
            }
            $diff = $empties - $expected;
            $countNote = $expected > 0 || $empties > 0
                ? "$empties of $expected empty gallon" . ($expected === 1 ? '' : 's') . ' swapped'
                    . ($diff < 0 ? ' (' . (-$diff) . ' short)' : ($diff > 0 ? " ($diff extra)" : ''))
                : null;
            $photo = save_upload('photo', 'proof');
            $damagePhoto = $damaged > 0 ? save_upload('damage_photo', 'damage') : null;
            db()->prepare(
                "UPDATE trip_stops SET status = 'done', empties_collected = ?, empties_damaged = ?, damage_reason = ?, damage_photo = ?,
                        proof_photo = ?, notes = ?, done_at = NOW()
                  WHERE id = ?"
            )->execute([$empties, $damaged, $damageReason, $damagePhoto, $photo, opt_str($body, 'notes'), $stopId]);

            if ($swap) {
                // Good empties wait to be refilled; damaged ones never go back into stock.
                // gallons_owed: gallons the customer holds without having returned or paid for them.
                $owed = $charges['owed_change'];
                change_gallons_owed($o['customer_id'] ? (int) $o['customer_id'] : null, $owed);
                move_gallons((int) $t['branch_id'], 'swap', 0, $empties - $damaged, $damaged, [
                    'trip_id' => (int) $t['id'], 'order_id' => (int) $o['id'], 'owed' => $owed, 'by' => $user['id'],
                    'note' => "$expected full · $empties empties back" . ($damaged ? " ($damaged damaged: " . DAMAGE_LABELS[$damageReason] . ')' : '')
                        . ($charges['credit_used'] ? " · {$charges['credit_used']} from gallon credit" : '')
                        . ($charges['charged'] ? " · {$charges['charged']} charged as sold" : ''),
                ]);
                if ($charges['lines']) {
                    $added = add_order_charges($o, $stopId, $charges['lines'], 'At the door · ' . $user['full_name'], $user['id']);
                    $parts = array_map(static fn ($l) => $l['qty'] . ' × ' . CHARGE_LABELS[$l['kind']] . ' (₱' . number_format($l['amount'], 2) . ')', $charges['lines']);
                    add_history((int) $o['id'], $o['status'], 'Charges added: ' . implode(', ', $parts), $user['id']);
                    if ($o['customer_id']) {
                        notify((int) $o['customer_id'], 'Extra charge · ' . $o['order_no'],
                            '₱' . number_format($added, 2) . ' added: ' . implode(', ', $parts) . '.', (int) $o['id']);
                    }
                    $o = load_order_row((int) $o['id'], true);
                }
            }

            // Cash: whatever is due after the charges, unless the crew typed what they actually received.
            $other = db()->prepare("SELECT COALESCE(SUM(cash_collected), 0) FROM trip_stops WHERE order_id = ? AND status = 'done' AND id <> ?");
            $other->execute([$o['id'], $stopId]);
            $due = amount_due($o['payment_method'], $o['payment_status'], (float) $o['total'], (float) $o['charges_total'], (float) $other->fetchColumn());
            $cash = money($cashInput ?? $due);
            db()->prepare('UPDATE trip_stops SET cash_collected = ? WHERE id = ?')->execute([$cash, $stopId]);
            if ($cash > 0) {
                audit((int) $t['branch_id'], $user['id'], 'cod_collected', 'order', (int) $o['id'], $cash, 'cash',
                    $o['order_no'] . ' · Trip ' . $t['trip_no'] . ($cash + 0.005 < $due ? ' · ₱' . number_format($due - $cash, 2) . ' short of due' : ''));
            }

            if ($diff !== 0) {
                notify_branch_staff((int) $t['branch_id'], 'Empties ' . ($diff < 0 ? 'short' : 'extra') . ' · ' . $o['order_no'],
                    $countNote . '. ' . (opt_str($body, 'notes') ?? ''), (int) $o['id'], (int) $t['id']);
            }
            if ($stop['stop_type'] === 'collect_empty') {
                set_order_status($o, 'collected', $countNote, $user['id']); // older two-trip stop
            } else {
                set_order_status($o, 'delivered', 'Delivered by ' . $user['full_name'] . ($countNote ? " · $countNote" : ''), $user['id']);
                if ($o['payment_status'] === 'paid') {
                    set_order_status(load_order_row((int) $o['id']), 'completed', 'Delivered and paid', $user['id'], false);
                }
            }
        } else {
            $reason = str_field($body, 'reason');
            if (!in_array($reason, ['not_home', 'wrong_address', 'refused', 'other'], true)) {
                throw new HttpError(422, 'Choose why the stop failed.', ['reason' => 'Choose a reason.']);
            }
            $notes = opt_str($body, 'notes');
            if ($reason === 'other' && !$notes) {
                throw new HttpError(422, 'Describe what happened.', ['notes' => 'Describe what happened.']);
            }
            db()->prepare("UPDATE trip_stops SET status = 'failed', failed_reason = ?, notes = ?, done_at = NOW() WHERE id = ?")
                ->execute([$reason, $notes, $stopId]);
            return_stop_gallons($t, $stop, 'Stop failed · ' . $o['order_no'], $user['id']);
            $labels = ['not_home' => 'Nobody was home', 'wrong_address' => 'Address could not be found',
                'refused' => 'Customer refused the order', 'other' => $notes];
            revert_order_after_stop($o, $stop['stop_type'], $labels[$reason] . '. We will reschedule.', $user['id']);
            sms_customer($o['customer_id'] ? (int) $o['customer_id'] : null,
                'We could not deliver order ' . $o['order_no'] . ' (' . $labels[$reason] . '). We will reschedule it. Questions? Message the branch in the app.', (int) $o['id']);
            notify_branch_staff((int) $t['branch_id'], 'Failed stop · ' . $o['order_no'], $labels[$reason], (int) $o['id'], (int) $t['id']);
        }
        return (int) $t['id'];
    });
}

function authorize_trip_action(array $user, array $trip): void
{
    if (in_array($user['role'], STAFF_ROLES, true)) {
        assert_branch_access($user, (int) $trip['branch_id']);
        return;
    }
    $crew = db()->prepare('SELECT 1 FROM trip_crew WHERE trip_id = ? AND user_id = ?');
    $crew->execute([$trip['id'], $user['id']]);
    if (!$crew->fetchColumn()) {
        throw new HttpError(403, 'You are not on this trip\'s crew.');
    }
}

// ---------------------------------------------------------------- remittances

/** POST /api/driver/trips/{id}/remittance — the trip's driver hands over the cash (status: pending). */
function route_driver_remittance(int $id): void
{
    $user = require_crew();
    $body = json_body();
    $amount = num_field($body, 'amount');
    if ($amount === null || $amount < 0 || $amount > 1000000) {
        throw new HttpError(422, 'Enter the cash you are handing over.', ['amount' => 'Enter the amount.']);
    }
    tx(static function () use ($user, $id, $amount, $body) {
        $t = load_trip($id, true);
        $role = db()->prepare('SELECT role FROM trip_crew WHERE trip_id = ? AND user_id = ?');
        $role->execute([$id, $user['id']]);
        if ($role->fetchColumn() !== 'driver') {
            throw new HttpError(403, 'Only the driver of this trip hands over its cash.');
        }
        if ($t['status'] !== 'completed') {
            throw new HttpError(409, 'Finish the trip first.');
        }
        $expected = trip_cash($id);
        $r = load_remittance($id, true);
        if ($r && $r['status'] !== 'pending') {
            throw new HttpError(409, 'The branch already received this trip\'s cash.');
        }
        $notes = opt_str($body, 'notes');
        if (abs($amount - $expected) >= 0.01 && !$notes) {
            throw new HttpError(422, sprintf('You collected ₱%s on this trip. Explain the difference.', number_format($expected, 2)),
                ['notes' => 'Explain the difference.']);
        }
        if ($r) {
            db()->prepare('UPDATE remittances SET expected_amount = ?, submitted_amount = ?, submitted_by = ?, submitted_at = NOW(), submit_notes = ? WHERE id = ?')
                ->execute([$expected, money($amount), $user['id'], $notes, $r['id']]);
        } else {
            db()->prepare(
                "INSERT INTO remittances (trip_id, status, expected_amount, submitted_amount, submitted_by, submitted_at, submit_notes)
                 VALUES (?, 'pending', ?, ?, ?, NOW(), ?)"
            )->execute([$id, $expected, money($amount), $user['id'], $notes]);
        }
        audit((int) $t['branch_id'], $user['id'], 'remittance_submitted', 'trip', $id, money($amount), 'cash',
            'Trip ' . $t['trip_no'] . ' · ' . date('M j', strtotime($t['trip_date'])) . ' · expected ₱' . number_format($expected, 2) . ($notes ? ' · ' . $notes : ''));
        notify_branch_staff((int) $t['branch_id'], 'Cash handed over · Trip ' . $t['trip_no'],
            sprintf('%s handed over ₱%s (expected ₱%s). Count it and confirm in Remittances.', $user['full_name'],
                number_format($amount, 2), number_format($expected, 2)), null, $id);
    });
    json_response(['trip' => trip_detail($id)]);
}

/** POST /api/admin/trips/{id}/remittance — the manager counts the cash (received, or discrepancy). */
function route_record_remittance(int $id): void
{
    $user = require_staff();
    $body = json_body();
    $received = num_field($body, 'received_amount');
    if ($received === null || $received < 0 || $received > 1000000) {
        throw new HttpError(422, 'Enter the amount received.', ['received_amount' => 'Enter the amount received.']);
    }
    tx(static function () use ($user, $id, $received, $body) {
        $t = load_trip($id, true);
        assert_branch_access($user, (int) $t['branch_id']);
        if ($t['status'] !== 'completed') {
            throw new HttpError(409, 'The trip must be finished before recording the remittance.');
        }
        $r = load_remittance($id, true);
        if ($r && $r['status'] !== 'pending') {
            throw new HttpError(409, 'Remittance for this trip is already recorded.');
        }
        $expected = trip_cash($id);
        $notes = opt_str($body, 'notes');
        $match = abs($received - $expected) < 0.01;
        if (!$match && !$notes) {
            throw new HttpError(422, 'The amount doesn\'t match what was collected. Add a note.', ['notes' => 'Explain the difference.']);
        }
        $status = $match ? 'received' : 'discrepancy';
        if ($r) {
            db()->prepare('UPDATE remittances SET status = ?, expected_amount = ?, received_amount = ?, received_by = ?, received_at = NOW(), notes = ? WHERE id = ?')
                ->execute([$status, $expected, money($received), $user['id'], $notes, $r['id']]);
        } else {
            db()->prepare(
                'INSERT INTO remittances (trip_id, status, expected_amount, received_amount, received_by, received_at, notes) VALUES (?, ?, ?, ?, ?, NOW(), ?)'
            )->execute([$id, $status, $expected, money($received), $user['id'], $notes]);
        }
        audit((int) $t['branch_id'], $user['id'], 'remittance_received', 'trip', $id, money($received), 'cash',
            'Trip ' . $t['trip_no'] . ' · ' . date('M j', strtotime($t['trip_date'])) . ' · expected ₱' . number_format($expected, 2)
            . ($match ? '' : ' · ' . ($received < $expected ? 'SHORT ₱' : 'OVER ₱') . number_format(abs($received - $expected), 2)));
        notify_crew_driver($id, 'Cash received · Trip ' . $t['trip_no'],
            sprintf('The branch counted ₱%s%s.', number_format($received, 2), $match ? '' : sprintf(' (expected ₱%s)', number_format($expected, 2))));

        // Cash collected on this trip (at empties pickup or at delivery) is now in the branch:
        // orders whose collected cash covers the total become paid, and delivered ones complete.
        $orders = db()->prepare(
            "SELECT DISTINCT o.*,
                    (SELECT COALESCE(SUM(s2.cash_collected), 0) FROM trip_stops s2
                      WHERE s2.order_id = o.id AND s2.status = 'done') AS cash_total
               FROM trip_stops s JOIN orders o ON o.id = s.order_id
              WHERE s.trip_id = ? AND s.status = 'done' AND s.cash_collected > 0
                AND o.payment_status <> 'paid' AND o.payment_method IN ('cod','cash')"
        );
        $orders->execute([$id]);
        foreach ($orders->fetchAll() as $o) {
            if ((float) $o['cash_total'] + 0.005 < (float) $o['total']) {
                continue; // partly paid: the rest is collected on the next stop
            }
            db()->prepare("UPDATE orders SET payment_status = 'paid', verified_by = ? WHERE id = ?")->execute([$user['id'], $o['id']]);
            if ($o['status'] === 'delivered') {
                set_order_status($o, 'completed', 'Cash remitted to the branch', $user['id']);
            }
        }
        if (!$match) {
            notify_branch_staff((int) $t['branch_id'], 'Remittance ' . ($received < $expected ? 'short' : 'over') . ' · Trip ' . $t['trip_no'],
                sprintf('Expected ₱%s, received ₱%s.', number_format($expected, 2), number_format($received, 2)), null, $id);
        }
    });
    json_response(['trip' => trip_detail($id)]);
}

/** POST /api/admin/trips/{id}/remittance/verify — a manager checks the count (a discrepancy needs a note). */
function route_verify_remittance(int $id): void
{
    $user = require_manager();
    $notes = opt_str(json_body(), 'notes');
    tx(static function () use ($user, $id, $notes) {
        $t = load_trip($id, true);
        assert_branch_access($user, (int) $t['branch_id']);
        $r = load_remittance($id, true);
        if (!$r || !in_array($r['status'], ['received', 'discrepancy'], true)) {
            throw new HttpError(409, 'Only received remittances can be verified.');
        }
        if ($r['status'] === 'discrepancy' && !$notes) {
            throw new HttpError(422, 'Explain how the difference was settled.', ['notes' => 'Required for a discrepancy.']);
        }
        // Two people handle every remittance: whoever counted the cash can't also verify it
        // (the owner can, for branches with a single manager).
        if ((int) $r['received_by'] === (int) $user['id'] && $user['role'] !== 'owner') {
            throw new HttpError(409, 'You counted this cash, so another manager or the owner has to verify it.');
        }
        db()->prepare("UPDATE remittances SET status = 'verified', verified_by = ?, verified_at = NOW(), verify_notes = ? WHERE id = ?")
            ->execute([$user['id'], $notes, $r['id']]);
        audit((int) $t['branch_id'], $user['id'], 'remittance_verified', 'trip', $id, (float) $r['received_amount'], 'cash',
            'Trip ' . $t['trip_no'] . ' · was ' . REMIT_STATUS_LABELS[$r['status']] . ($notes ? ' · ' . $notes : ''));
    });
    json_response(['trip' => trip_detail($id)]);
}

/** Notifies the driver of a trip (only drivers with a login). */
function notify_crew_driver(int $tripId, string $title, string $message): void
{
    $d = db()->prepare("SELECT c.user_id FROM trip_crew c JOIN users u ON u.id = c.user_id WHERE c.trip_id = ? AND c.role = 'driver' AND u.password_hash IS NOT NULL");
    $d->execute([$tripId]);
    foreach ($d->fetchAll(PDO::FETCH_COLUMN) as $uid) {
        notify((int) $uid, $title, $message, null, $tripId);
    }
}

/** GET /api/admin/remittances — counted remittances (pending ones show under "Waiting"), paged. */
function route_remittances(): void
{
    $user = require_staff();
    $p = [];
    $where = branch_scope_sql($user, 't.branch_id', $p, query_int('branch_id'));
    $status = query_param('status');
    if (isset(REMIT_STATUS_LABELS[$status])) {
        $where .= ' AND r.status = ?';
        $p[] = $status;
    } else {
        $where .= " AND r.status <> 'pending'";
    }
    $from = query_date('from', date('Y-m-d', strtotime('-30 days')));
    $to = query_date('to', date('Y-m-d'));
    $where .= ' AND DATE(COALESCE(r.received_at, r.submitted_at)) BETWEEN ? AND ?';
    array_push($p, $from, $to);
    [$page, $per, $offset] = page_params();
    $count = db()->prepare("SELECT COUNT(*) FROM remittances r JOIN trips t ON t.id = r.trip_id WHERE 1 = 1 $where");
    $count->execute($p);
    $total = (int) $count->fetchColumn();
    $stmt = db()->prepare(
        "SELECT r.*, t.trip_no, t.trip_date, t.truck_name, b.name AS branch_name, u.full_name AS received_by_name,
                su.full_name AS submitted_by_name, vu.full_name AS verified_by_name,
                (SELECT du.full_name FROM trip_crew c JOIN users du ON du.id = c.user_id WHERE c.trip_id = t.id AND c.role = 'driver' LIMIT 1) AS driver_name
           FROM remittances r JOIN trips t ON t.id = r.trip_id JOIN branches b ON b.id = t.branch_id
           LEFT JOIN users u ON u.id = r.received_by
           LEFT JOIN users su ON su.id = r.submitted_by
           LEFT JOIN users vu ON vu.id = r.verified_by
          WHERE 1 = 1 $where ORDER BY COALESCE(r.received_at, r.submitted_at) DESC, r.id DESC LIMIT $per OFFSET $offset"
    );
    $stmt->execute($p);
    json_response(['remittances' => array_map(static fn ($r) => [
        'trip_id' => (int) $r['trip_id'],
        'trip_label' => 'Trip ' . $r['trip_no'] . ' · ' . date('M j', strtotime($r['trip_date'])) . ' · ' . $r['truck_name'],
        'branch_name' => $r['branch_name'],
        'driver_name' => $r['driver_name'],
    ] + remittance_payload($r), $stmt->fetchAll())] + page_meta($page, $per, $total));
}

// ---------------------------------------------------------------- dispatch queue

/** GET /api/admin/dispatch — delivery orders waiting for a truck, grouped by area, per branch. */
function route_dispatch(): void
{
    $user = require_staff();
    $p = [];
    $scope = branch_scope_sql($user, 'id', $p, query_int('branch_id'));
    $stmt = db()->prepare("SELECT * FROM branches WHERE is_active = 1 $scope ORDER BY id");
    $stmt->execute($p);
    json_response([
        'now' => date('Y-m-d H:i:s'),
        'branches' => array_map(static fn ($b) => ['branch' => branch_payload($b), 'groups' => dispatch_queue($b)], $stmt->fetchAll()),
    ]);
}

// ---------------------------------------------------------------- driver app

function require_crew(): array
{
    return require_role('delivery_staff');
}

function route_driver_trips(): void
{
    $user = require_crew();
    $stmt = db()->prepare(
        "SELECT t.*, b.name AS branch_name FROM trips t
           JOIN trip_crew c ON c.trip_id = t.id JOIN branches b ON b.id = t.branch_id
          WHERE c.user_id = ? AND (
                t.status = 'on_the_way'
             OR (t.status = 'planned' AND t.trip_date >= CURDATE() - INTERVAL 1 DAY)
             OR (t.status = 'completed' AND t.trip_date >= CURDATE() - INTERVAL 7 DAY))
          ORDER BY FIELD(t.status, 'on_the_way', 'planned', 'completed'), t.trip_date, t.trip_no"
    );
    $stmt->execute([$user['id']]);
    json_response(['trips' => array_map('trip_summary', $stmt->fetchAll())]);
}

function route_driver_trip(int $id): void
{
    $user = require_crew();
    authorize_trip_action($user, load_trip($id));
    json_response(['trip' => trip_detail($id)]);
}

function route_driver_start(int $id): void
{
    $user = require_crew();
    authorize_trip_action($user, load_trip($id));
    start_trip($id, $user);
    json_response(['trip' => trip_detail($id)]);
}

/**
 * POST /api/driver/trips/{id}/filled — before leaving, the crew reports how many filled gallons are
 * ready at the station (body: filled). The branch's Filled count is set to that number: the increase
 * comes out of the branch's empties first (logged as a refill), anything beyond that is logged as a
 * count correction. Every change is in the gallon movements and the audit log.
 */
function route_driver_report_filled(int $id): void
{
    $user = require_crew();
    $t = load_trip($id);
    authorize_trip_action($user, $t);
    if ($t['status'] !== 'planned') {
        throw new HttpError(409, 'You can only report filled gallons before the trip starts.');
    }
    $filled = int_field(json_body(), 'filled');
    if ($filled === null || $filled < 0 || $filled > 10000) {
        throw new HttpError(422, 'Enter how many filled gallons are ready.', ['filled' => 'Enter a count of 0 or more.']);
    }
    tx(static function () use ($t, $user, $filled) {
        $branchId = (int) $t['branch_id'];
        $before = gallon_pool($branchId, true);
        $diff = $filled - $before['filled'];
        if ($diff === 0) {
            return;
        }
        $note = 'Reported by ' . $user['full_name'] . ' before Trip ' . $t['trip_no'];
        $ctx = ['trip_id' => (int) $t['id'], 'by' => $user['id']];
        $after = $before;
        if ($diff > 0) {
            $fromEmpty = min($diff, $before['empty']);
            if ($fromEmpty > 0) {
                $after = move_gallons($branchId, 'refill', $fromEmpty, -$fromEmpty, 0, $ctx + ['note' => $note]);
            }
            if ($diff - $fromEmpty > 0) {
                $after = move_gallons($branchId, 'correction', $diff - $fromEmpty, 0, 0,
                    $ctx + ['note' => $note . ' (more than the empties on record)']);
            }
        } else {
            $after = move_gallons($branchId, 'correction', $diff, 0, 0, $ctx + ['note' => $note . ' (fewer than on record)']);
        }
        audit_gallons($branchId, (int) $user['id'], 'correction', $before, $after, $note . " · $filled filled ready");
    });
    json_response(['trip' => trip_detail($id)]);
}

function route_driver_finish(int $id): void
{
    $user = require_crew();
    authorize_trip_action($user, load_trip($id));
    finish_trip($id, $user);
    json_response(['trip' => trip_detail($id)]);
}

function route_stop_done(int $stopId): void
{
    $user = require_login();
    $tripId = complete_stop($stopId, $user, true, json_body());
    json_response(['trip' => trip_detail($tripId)]);
}

function route_stop_fail(int $stopId): void
{
    $user = require_login();
    $tripId = complete_stop($stopId, $user, false, json_body());
    json_response(['trip' => trip_detail($tripId)]);
}
