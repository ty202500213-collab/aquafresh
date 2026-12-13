<?php
// Customer-facing routes: addresses, quotes, orders, GCash proof, feedback, notifications.

// ---------------------------------------------------------------- addresses

function validate_address(array $body): array
{
    $label = str_field($body, 'label') ?: 'home';
    $data = [
        'label' => in_array($label, ['home', 'office', 'other'], true) ? $label : 'other',
        'recipient_name' => mb_substr(str_field($body, 'recipient_name'), 0, 150),
        'contact_number' => normalize_ph_phone(str_field($body, 'contact_number')),
        'alt_contact_number' => null,
        'province' => mb_substr(str_field($body, 'province'), 0, 100),
        'city' => mb_substr(str_field($body, 'city'), 0, 100),
        'barangay' => mb_substr(str_field($body, 'barangay'), 0, 100),
        'street_house' => mb_substr(str_field($body, 'street_house'), 0, 255),
        'landmark' => opt_str($body, 'landmark'),
        'delivery_notes' => opt_str($body, 'delivery_notes'),
        'lat' => num_field($body, 'lat'),
        'lng' => num_field($body, 'lng'),
    ];
    $errors = [];
    foreach (['recipient_name' => 'Enter the recipient\'s name.', 'province' => 'Choose the province.',
        'city' => 'Choose the city or municipality.', 'barangay' => 'Choose the barangay.',
        'street_house' => 'Enter the house number and street.'] as $k => $msg) {
        if ($data[$k] === '') {
            $errors[$k] = $msg;
        }
    }
    if ($data['contact_number'] === '') {
        $errors['contact_number'] = 'Enter a valid PH mobile number.';
    }
    $alt = str_field($body, 'alt_contact_number');
    if ($alt !== '') {
        $data['alt_contact_number'] = normalize_ph_phone($alt);
        if ($data['alt_contact_number'] === '') {
            $errors['alt_contact_number'] = 'Enter a valid PH mobile number or leave blank.';
        }
    }
    if ($data['lat'] === null || $data['lng'] === null || $data['lat'] < 4 || $data['lat'] > 22
        || $data['lng'] < 114 || $data['lng'] > 128) {
        $errors['pin'] = 'Drop a pin on the map where we should deliver.';
    }
    fail_if($errors);
    return $data;
}

function owned_address(int $userId, int $addressId): array
{
    $stmt = db()->prepare('SELECT * FROM addresses WHERE id = ? AND user_id = ? AND is_deleted = 0');
    $stmt->execute([$addressId, $userId]);
    $a = $stmt->fetch();
    if (!$a) {
        throw new HttpError(404, 'Address not found.');
    }
    return $a;
}

function list_addresses(int $userId): array
{
    $stmt = db()->prepare('SELECT * FROM addresses WHERE user_id = ? AND is_deleted = 0 ORDER BY is_default DESC, id');
    $stmt->execute([$userId]);
    return array_map(static function ($a) {
        $out = address_payload($a);
        [$branch, $km] = nearest_branch((float) $a['lat'], (float) $a['lng']);
        $out['nearest_branch'] = $branch ? [
            'id' => (int) $branch['id'], 'name' => $branch['name'], 'distance_km' => $km,
            'in_range' => $km <= (float) $branch['delivery_radius_km'],
        ] : null;
        return $out;
    }, $stmt->fetchAll());
}

/** Inserts an address for any user (used by customers and by staff for phone orders). */
function insert_address(int $userId, array $d, bool $makeDefault): int
{
    $count = db()->prepare('SELECT COUNT(*) FROM addresses WHERE user_id = ? AND is_deleted = 0');
    $count->execute([$userId]);
    $n = (int) $count->fetchColumn();
    if ($n >= 10) {
        throw new HttpError(422, 'You can save up to 10 addresses. Remove one first.');
    }
    $makeDefault = $makeDefault || $n === 0;
    return tx(static function () use ($userId, $d, $makeDefault) {
        if ($makeDefault) {
            db()->prepare('UPDATE addresses SET is_default = 0 WHERE user_id = ?')->execute([$userId]);
        }
        db()->prepare(
            'INSERT INTO addresses (user_id, label, recipient_name, contact_number, alt_contact_number, province, city,
                                    barangay, street_house, landmark, delivery_notes, lat, lng, is_default)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )->execute([$userId, $d['label'], $d['recipient_name'], $d['contact_number'], $d['alt_contact_number'],
            $d['province'], $d['city'], $d['barangay'], $d['street_house'], $d['landmark'], $d['delivery_notes'],
            $d['lat'], $d['lng'], $makeDefault ? 1 : 0]);
        return (int) db()->lastInsertId();
    });
}

function route_addresses(): void
{
    $user = require_login();
    json_response(['addresses' => list_addresses($user['id'])]);
}

function route_create_address(): void
{
    $user = require_login();
    $body = json_body();
    $id = insert_address($user['id'], validate_address($body), bool_field($body, 'is_default'));
    json_response(['id' => $id, 'addresses' => list_addresses($user['id'])], 201);
}

function route_update_address(int $id): void
{
    $user = require_login();
    owned_address($user['id'], $id);
    $body = json_body();
    $d = validate_address($body);
    tx(static function () use ($user, $id, $d, $body) {
        if (bool_field($body, 'is_default')) {
            db()->prepare('UPDATE addresses SET is_default = 0 WHERE user_id = ?')->execute([$user['id']]);
        }
        db()->prepare(
            'UPDATE addresses SET label = ?, recipient_name = ?, contact_number = ?, alt_contact_number = ?, province = ?,
                    city = ?, barangay = ?, street_house = ?, landmark = ?, delivery_notes = ?, lat = ?, lng = ?,
                    is_default = IF(?, 1, is_default)
              WHERE id = ?'
        )->execute([$d['label'], $d['recipient_name'], $d['contact_number'], $d['alt_contact_number'], $d['province'],
            $d['city'], $d['barangay'], $d['street_house'], $d['landmark'], $d['delivery_notes'], $d['lat'], $d['lng'],
            bool_field($body, 'is_default') ? 1 : 0, $id]);
    });
    json_response(['addresses' => list_addresses($user['id'])]);
}

function route_default_address(int $id): void
{
    $user = require_login();
    owned_address($user['id'], $id);
    tx(static function () use ($user, $id) {
        db()->prepare('UPDATE addresses SET is_default = (id = ?) WHERE user_id = ?')->execute([$id, $user['id']]);
    });
    json_response(['addresses' => list_addresses($user['id'])]);
}

function route_delete_address(int $id): void
{
    $user = require_login();
    $a = owned_address($user['id'], $id);
    db()->prepare('UPDATE addresses SET is_deleted = 1, is_default = 0 WHERE id = ?')->execute([$id]);
    if ($a['is_default']) {
        db()->prepare('UPDATE addresses SET is_default = 1 WHERE user_id = ? AND is_deleted = 0 ORDER BY id LIMIT 1')
            ->execute([$user['id']]);
    }
    json_response(['addresses' => list_addresses($user['id'])]);
}

// ---------------------------------------------------------------- quote & order

/**
 * Prices an order and picks its branch.
 * Delivery: nearest active branch to the address pin, must be inside its delivery radius.
 * Pick-up: the branch the customer chose.
 * $staff: staff encoding a phone order may send a delivery to another in-range branch (branch_id).
 * Customers can't: their delivery always goes to the nearest branch.
 */
function build_quote(int $customerId, array $body, bool $staff = false): array
{
    $fulfillment = str_field($body, 'fulfillment') === 'pickup' ? 'pickup' : 'delivery';
    $priced = price_lines(is_array($body['items'] ?? null) ? $body['items'] : [], $fulfillment);

    $address = null;
    $distance = null;
    if ($fulfillment === 'delivery') {
        $addressId = int_field($body, 'address_id');
        if (!$addressId) {
            throw new HttpError(422, 'Choose a delivery address.', ['address_id' => 'Choose a delivery address.']);
        }
        $address = owned_address($customerId, $addressId);
        [$branch, $distance] = nearest_branch((float) $address['lat'], (float) $address['lng']);
        if (!$branch) {
            throw new HttpError(422, 'No branch is accepting orders right now.');
        }
        if ($distance > (float) $branch['delivery_radius_km']) {
            throw new HttpError(422, sprintf(
                'Sorry, this address is %.1f km from our nearest branch (%s), outside its %.0f km delivery area. You can choose Pick-up instead.',
                $distance, $branch['name'], $branch['delivery_radius_km']
            ), ['address_id' => 'Outside the delivery area.']);
        }
        // Explicit branch override (staff encoding a phone order) must still be in range.
        $forced = $staff ? int_field($body, 'branch_id') : null;
        if ($forced && $forced !== (int) $branch['id']) {
            $b = load_branch($forced);
            $km = round(haversine_km((float) $address['lat'], (float) $address['lng'], (float) $b['lat'], (float) $b['lng']), 2);
            if ($km > (float) $b['delivery_radius_km']) {
                throw new HttpError(422, "This address is {$km} km from {$b['name']}, outside its delivery area.");
            }
            [$branch, $distance] = [$b, $km];
        }
    } else {
        $branchId = int_field($body, 'branch_id');
        if (!$branchId) {
            throw new HttpError(422, 'Choose a branch for pick-up.', ['branch_id' => 'Choose a branch.']);
        }
        $branch = load_branch($branchId);
    }

    check_stock((int) $branch['id'], $priced['lines']);
    // Express: skips the dispatch queue for a per-order fee (delivery only).
    $express = $fulfillment === 'delivery' && bool_field($body, 'express');
    $priced['express_fee'] = $express ? money($branch['express_fee']) : 0.0;
    $priced['total'] = money($priced['total'] + $priced['express_fee']);
    $eta = null;
    if ($fulfillment === 'delivery') {
        [$date, $note, $eta] = delivery_schedule($branch, $address, (int) $priced['gallons'], $express);
    } else {
        [$date, $note] = pickup_schedule($branch);
    }

    return [
        'fulfillment' => $fulfillment,
        'branch' => $branch,
        'distance_km' => $distance,
        'address' => $address,
        'priced' => $priced,
        'express' => $express,
        'preferred_date' => $date,
        'schedule_note' => $note,
        'eta' => $eta,
    ];
}

function quote_payload(array $q): array
{
    return [
        'fulfillment' => $q['fulfillment'],
        'branch' => branch_payload($q['branch']),
        'distance_km' => $q['distance_km'],
        'lines' => array_map(static fn ($l) => array_diff_key($l, ['tracks_stock' => 1]), $q['priced']['lines']),
        'subtotal' => $q['priced']['subtotal'],
        'delivery_fee' => $q['priced']['delivery_fee'],
        'express' => $q['express'],
        'express_fee' => $q['priced']['express_fee'],
        'total' => $q['priced']['total'],
        'gallons' => $q['priced']['gallons'],
        'preferred_date' => $q['preferred_date'],
        'schedule_note' => $q['schedule_note'],
        'eta' => $q['eta'],
    ];
}

function route_quote(): void
{
    $user = require_role('customer');
    json_response(['quote' => quote_payload(build_quote($user['id'], json_body()))]);
}

function route_place_order(): void
{
    $user = require_role('customer');
    $body = json_body();
    $q = build_quote($user['id'], $body);

    $method = str_field($body, 'payment_method');
    if (!in_array($method, ['cod', 'gcash'], true)) {
        throw new HttpError(422, 'Choose a payment method.', ['payment_method' => 'Choose a payment method.']);
    }
    if ($method === 'gcash' && !$q['branch']['gcash_number']) {
        throw new HttpError(422, 'This branch does not accept GCash yet. Please choose cash.');
    }
    [$orderId, $isNew] = tx(static function () use ($user, $q, $method, $body) {
        // Avoid accidental double orders (double-tap on slow connections): only an identical order
        // (same items, fulfillment, address/branch, express and payment) placed seconds ago counts.
        // Locking the customer's row first makes two requests arriving together take turns, so the
        // second one sees the first order instead of both passing the check.
        db()->prepare('SELECT id FROM users WHERE id = ? FOR UPDATE')->execute([$user['id']]);
        if ($existing = recent_duplicate_order($user['id'], $q, $method)) {
            return [$existing, false];
        }
        $id = insert_order([
            'branch_id' => (int) $q['branch']['id'],
            'customer_id' => $user['id'],
            'address_id' => $q['address'] ? (int) $q['address']['id'] : null,
            'source' => 'online',
            'fulfillment' => $q['fulfillment'],
            'preferred_date' => $q['preferred_date'],
            'distance_km' => $q['distance_km'],
            'payment_method' => $method === 'cod' && $q['fulfillment'] === 'pickup' ? 'cash' : $method,
            'notes' => opt_str($body, 'notes'),
        ], $q['priced'], $user['id'], 'Order placed online');
        $o = load_order_row($id);
        notify_branch_staff((int) $q['branch']['id'], 'New online order ' . $o['order_no'],
            $user['full_name'] . ' · ₱' . number_format((float) $o['total'], 2) . ' · ' . ($q['fulfillment'] === 'pickup' ? 'Pick-up' : 'Delivery'), $id);
        notify($user['id'], 'Order ' . $o['order_no'] . ' received',
            'Thanks! ' . $q['schedule_note'], $id);
        notify_if_batch_ready($o);
        return [$id, true];
    });

    json_response(['order' => order_detail($orderId)], $isNew ? 201 : 200);
}

/** Id of an identical pending order this customer placed in the last 20 seconds, or null. */
function recent_duplicate_order(int $customerId, array $q, string $method): ?int
{
    $items = array_map(static fn ($l) => $l['product_id'] . ':' . $l['qty'], $q['priced']['lines']);
    sort($items);
    $stmt = db()->prepare(
        "SELECT o.id, o.fulfillment, o.address_id, o.branch_id, o.is_express, o.payment_method,
                (SELECT GROUP_CONCAT(CONCAT(oi.product_id, ':', oi.qty) ORDER BY oi.product_id SEPARATOR ',')
                   FROM order_items oi WHERE oi.order_id = o.id) AS items
           FROM orders o
          WHERE o.customer_id = ? AND o.total = ? AND o.status = 'pending' AND o.source = 'online'
            AND o.created_at > NOW() - INTERVAL 20 SECOND
          ORDER BY o.id DESC"
    );
    $stmt->execute([$customerId, $q['priced']['total']]);
    $wantMethod = $method === 'cod' && $q['fulfillment'] === 'pickup' ? 'cash' : $method;
    foreach ($stmt->fetchAll() as $o) {
        $theirs = explode(',', (string) $o['items']);
        sort($theirs);
        if ($theirs === $items
            && $o['fulfillment'] === $q['fulfillment']
            && (int) $o['address_id'] === ($q['address'] ? (int) $q['address']['id'] : 0)
            && (int) $o['branch_id'] === (int) $q['branch']['id']
            && (bool) $o['is_express'] === (bool) $q['express']
            && $o['payment_method'] === $wantMethod) {
            return (int) $o['id'];
        }
    }
    return null;
}

/** Customer may only see their own orders. Staff may see orders in their branches. Crew sees trip orders. */
function authorize_order_view(array $user, int $orderId): array
{
    $o = load_order_row($orderId);
    if ($user['role'] === 'customer') {
        if ((int) $o['customer_id'] !== $user['id']) {
            throw new HttpError(404, 'Order not found.');
        }
    } elseif (in_array($user['role'], STAFF_ROLES, true)) {
        assert_branch_access($user, (int) $o['branch_id']);
    } else {
        $stmt = db()->prepare(
            'SELECT 1 FROM trip_stops s JOIN trip_crew c ON c.trip_id = s.trip_id WHERE s.order_id = ? AND c.user_id = ?'
        );
        $stmt->execute([$orderId, $user['id']]);
        if (!$stmt->fetchColumn()) {
            throw new HttpError(404, 'Order not found.');
        }
    }
    return $o;
}

function route_my_orders(): void
{
    $user = require_role('customer');
    // ?status=active (still in progress) or past (completed / cancelled); paged with ?page= & ?page_size=.
    $where = '';
    $status = query_param('status');
    if ($status === 'active') {
        $where = " AND o.status NOT IN ('completed','cancelled')";
    } elseif ($status === 'past') {
        $where = " AND o.status IN ('completed','cancelled')";
    }
    [$page, $per, $offset] = page_params(10);
    $count = db()->prepare("SELECT COUNT(*) FROM orders o WHERE o.customer_id = ? $where");
    $count->execute([$user['id']]);
    $total = (int) $count->fetchColumn();
    $stmt = db()->prepare(
        'SELECT o.*, b.name AS branch_name, ' . items_text_sql() . ",
                (SELECT rating FROM feedback f WHERE f.order_id = o.id) AS rating
           FROM orders o JOIN branches b ON b.id = o.branch_id
          WHERE o.customer_id = ? $where ORDER BY o.created_at DESC, o.id DESC LIMIT $per OFFSET $offset"
    );
    $stmt->execute([$user['id']]);
    $rows = $stmt->fetchAll();
    $unread = unread_message_counts($user, array_column($rows, 'id'));
    json_response(['orders' => array_map(static function ($o) use ($unread) {
        $out = order_summary($o);
        $out['rating'] = $o['rating'] === null ? null : (int) $o['rating'];
        $out['unread_messages'] = $unread[(int) $o['id']] ?? 0;
        return $out;
    }, $rows)] + page_meta($page, $per, $total));
}

function route_order_detail(int $id): void
{
    $user = require_login();
    authorize_order_view($user, $id);
    $detail = order_detail($id);
    $detail['unread_messages'] = unread_message_counts($user, [$id])[$id] ?? 0;
    json_response(['order' => $detail]);
}

function route_cancel_my_order(int $id): void
{
    $user = require_role('customer');
    $reason = mb_substr(str_field(json_body(), 'reason') ?: 'Cancelled by customer', 0, 255);
    tx(static function () use ($user, $id, $reason) {
        $o = load_order_row($id, true);
        if ((int) $o['customer_id'] !== $user['id']) {
            throw new HttpError(404, 'Order not found.');
        }
        if ($o['status'] === 'cancelled') {
            throw new HttpError(409, 'This order is already cancelled.');
        }
        if ($o['status'] !== 'pending') {
            throw new HttpError(409, 'This order is already being processed. Please call the branch to cancel it.');
        }
        cancel_order($o, $reason, $user['id']);
        notify_branch_staff((int) $o['branch_id'], 'Order ' . $o['order_no'] . ' cancelled', 'Customer cancelled: ' . $reason, $id);
    });
    json_response(['order' => order_detail($id)]);
}

function route_gcash_proof(int $id): void
{
    $user = require_role('customer');
    $o = load_order_row($id);
    if ((int) $o['customer_id'] !== $user['id']) {
        throw new HttpError(404, 'Order not found.');
    }
    if ($o['payment_method'] !== 'gcash' || $o['payment_status'] === 'paid' || $o['status'] === 'cancelled') {
        throw new HttpError(409, 'This order does not need a GCash payment.');
    }
    $body = json_body();
    $ref = preg_replace('/\s+/', '', str_field($body, 'gcash_ref_no'));
    if (!preg_match('/^[0-9A-Za-z]{6,30}$/', $ref)) {
        throw new HttpError(422, 'Enter the GCash reference number.', ['gcash_ref_no' => 'Enter the reference number from your GCash receipt.']);
    }
    $file = save_upload('screenshot', 'gcash', $o['gcash_screenshot'] === null);
    db()->prepare(
        "UPDATE orders SET gcash_ref_no = ?, gcash_screenshot = COALESCE(?, gcash_screenshot), payment_status = 'for_verification'
          WHERE id = ?"
    )->execute([$ref, $file, $id]);
    add_history($id, $o['status'], 'GCash payment submitted (ref ' . $ref . ')', $user['id']);
    notify_branch_staff((int) $o['branch_id'], 'GCash to verify · ' . $o['order_no'],
        'Ref ' . $ref . ' · ₱' . number_format((float) $o['total'], 2), $id);
    json_response(['order' => order_detail($id)]);
}

function route_feedback(int $id): void
{
    $user = require_role('customer');
    $o = load_order_row($id);
    if ((int) $o['customer_id'] !== $user['id']) {
        throw new HttpError(404, 'Order not found.');
    }
    if (!in_array($o['status'], ['delivered', 'completed'], true)) {
        throw new HttpError(409, 'You can rate an order once it has been delivered.');
    }
    $body = json_body();
    $rating = int_field($body, 'rating', 0);
    if ($rating < 1 || $rating > 5) {
        throw new HttpError(422, 'Choose a rating from 1 to 5 stars.', ['rating' => 'Choose 1 to 5 stars.']);
    }
    db()->prepare(
        'INSERT INTO feedback (order_id, customer_id, rating, comment) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment = VALUES(comment)'
    )->execute([$id, $user['id'], $rating, opt_str($body, 'comment', 500)]);
    json_response(['order' => order_detail($id)]);
}

/** Re-order: returns the items of a past order so the front end can refill the cart. */
function route_customer_summary(): void
{
    $user = require_role('customer');
    $stmt = db()->prepare(
        "SELECT
            (SELECT COUNT(*) FROM orders WHERE customer_id = ? AND status NOT IN ('completed','cancelled')) AS active_orders,
            (SELECT COUNT(*) FROM orders WHERE customer_id = ? AND status = 'completed') AS completed_orders,
            (SELECT COALESCE(SUM(oi.qty), 0) FROM orders o JOIN order_items oi ON oi.order_id = o.id
              WHERE o.customer_id = ? AND o.status IN ('delivered','completed')) AS gallons_received,
            (SELECT gallons_owed FROM users WHERE id = ?) AS gallons_owed"
    );
    $stmt->execute([$user['id'], $user['id'], $user['id'], $user['id']]);
    json_response(['summary' => array_map('intval', $stmt->fetch())]);
}

// ---------------------------------------------------------------- notifications (all roles)

function route_notifications(): void
{
    $user = require_login();
    $stmt = db()->prepare(
        'SELECT id, order_id, trip_id, title, message, is_read, created_at FROM notifications
          WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50'
    );
    $stmt->execute([$user['id']]);
    $unread = db()->prepare('SELECT COUNT(*) FROM notifications WHERE user_id = ? AND is_read = 0');
    $unread->execute([$user['id']]);
    json_response([
        'unread' => (int) $unread->fetchColumn(),
        'notifications' => array_map(static fn ($n) => [
            'id' => (int) $n['id'],
            'order_id' => $n['order_id'] === null ? null : (int) $n['order_id'],
            'trip_id' => $n['trip_id'] === null ? null : (int) $n['trip_id'],
            'title' => $n['title'],
            'message' => $n['message'],
            'is_read' => (bool) $n['is_read'],
            'created_at' => $n['created_at'],
        ], $stmt->fetchAll()),
    ]);
}

function route_notifications_count(): void
{
    $user = current_user();
    if (!$user) {
        json_response(['unread' => 0, 'logged_in' => false]);
        return;
    }
    $unread = db()->prepare('SELECT COUNT(*) FROM notifications WHERE user_id = ? AND is_read = 0');
    $unread->execute([$user['id']]);
    json_response(['unread' => (int) $unread->fetchColumn(), 'logged_in' => true]);
}

function route_notifications_read(): void
{
    $user = require_login();
    $id = int_field(json_body(), 'id');
    if ($id) {
        db()->prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')->execute([$id, $user['id']]);
    } else {
        db()->prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?')->execute([$user['id']]);
    }
    json_response(['ok' => true]);
}
