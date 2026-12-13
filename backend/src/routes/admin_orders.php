<?php
// Admin panel: dashboard, order queue, phone orders, walk-in POS, payments, customers.

function require_staff(): array
{
    return require_role(...STAFF_ROLES);
}

function require_manager(): array
{
    return require_role('owner', 'branch_manager');
}

function route_admin_dashboard(): void
{
    $user = require_staff();
    $branch = query_int('branch_id');

    $p = [];
    $scope = branch_scope_sql($user, 'o.branch_id', $p, $branch);
    $stmt = db()->prepare(
        "SELECT
            COUNT(CASE WHEN DATE(o.created_at) = CURDATE() AND o.status <> 'cancelled' THEN 1 END) AS orders_today,
            COALESCE(SUM(CASE WHEN DATE(o.created_at) = CURDATE() AND o.status <> 'cancelled' THEN o.total END), 0) AS sales_today,
            COALESCE(SUM(CASE WHEN DATE(o.created_at) = CURDATE() - INTERVAL 1 DAY AND o.status <> 'cancelled' THEN o.total END), 0) AS sales_yesterday,
            COUNT(CASE WHEN o.status = 'pending' THEN 1 END) AS pending,
            COUNT(CASE WHEN o.status = 'pending' AND o.fulfillment = 'delivery' THEN 1 END) AS pending_delivery,
            COUNT(CASE WHEN o.payment_status = 'for_verification' AND o.status <> 'cancelled' THEN 1 END) AS to_verify,
            COUNT(CASE WHEN o.status IN ('scheduled','collected','refilling','ready_for_pickup','out_for_delivery') THEN 1 END) AS in_progress
           FROM orders o WHERE 1 = 1 $scope"
    );
    $stmt->execute($p);
    $kpi = $stmt->fetch();

    $p = [];
    $scope = branch_scope_sql($user, 't.branch_id', $p, $branch);
    $g = db()->prepare(
        "SELECT COALESCE(SUM(s.qty), 0) FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE s.stop_type = 'deliver_full' AND s.status = 'done' AND DATE(s.done_at) = CURDATE() $scope"
    );
    $g->execute($p);
    $gallonsDelivered = (int) $g->fetchColumn();

    $p = [];
    $scope = branch_scope_sql($user, 't.branch_id', $p, $branch);
    $trips = db()->prepare(
        "SELECT t.*, b.name AS branch_name FROM trips t JOIN branches b ON b.id = t.branch_id
          WHERE t.trip_date = CURDATE() AND t.status <> 'cancelled' $scope ORDER BY t.trip_no"
    );
    $trips->execute($p);
    $todayTrips = array_map('trip_summary', $trips->fetchAll());

    $p = [];
    $scope = branch_scope_sql($user, 't.branch_id', $p, $branch);
    $unremitted = db()->prepare(
        "SELECT COUNT(*) FROM trips t LEFT JOIN remittances r ON r.trip_id = t.id
          WHERE t.status = 'completed' AND (r.id IS NULL OR r.status = 'pending')
            AND EXISTS (SELECT 1 FROM trip_stops cs WHERE cs.trip_id = t.id AND cs.status = 'done' AND cs.cash_collected > 0) $scope"
    );
    $unremitted->execute($p);

    $p = [];
    $scope = branch_scope_sql($user, 't.branch_id', $p, $branch);
    $toVerify = db()->prepare(
        "SELECT COUNT(*) FROM remittances r JOIN trips t ON t.id = r.trip_id WHERE r.status IN ('received','discrepancy') $scope"
    );
    $toVerify->execute($p);

    $p = [];
    $scope = branch_scope_sql($user, 'a.branch_id', $p, $branch);
    $apps = db()->prepare("SELECT COUNT(*) FROM staff_applications a WHERE a.status = 'pending' $scope");
    $apps->execute($p);
    $applicationsPending = (int) $apps->fetchColumn();

    // Delivery batches ready to dispatch (full load, express, or past their cutoff).
    $p = [];
    $scope = branch_scope_sql($user, 'id', $p, $branch);
    $bs = db()->prepare("SELECT * FROM branches WHERE is_active = 1 $scope");
    $bs->execute($p);
    $dispatchReady = 0;
    foreach ($bs->fetchAll() as $b) {
        foreach (dispatch_queue($b) as $g) {
            $dispatchReady += $g['ready'] ? 1 : 0;
        }
    }

    $p = [];
    $scope = branch_scope_sql($user, 'i.branch_id', $p, $branch);
    $low = db()->prepare(
        "SELECT i.stock_qty, i.low_stock_level, p.name AS product_name, b.name AS branch_name
           FROM branch_inventory i JOIN products p ON p.id = i.product_id JOIN branches b ON b.id = i.branch_id
          WHERE p.tracks_stock = 1 AND p.is_active = 1 AND i.stock_qty <= i.low_stock_level $scope"
    );
    $low->execute($p);

    $p = [];
    $scope = branch_scope_sql($user, 'o.branch_id', $p, $branch);
    $recent = db()->prepare(
        'SELECT o.*, b.name AS branch_name, u.full_name AS customer_full_name, u.phone AS customer_phone, ' . items_text_sql() . "
           FROM orders o JOIN branches b ON b.id = o.branch_id LEFT JOIN users u ON u.id = o.customer_id
          WHERE 1 = 1 $scope ORDER BY o.created_at DESC LIMIT 8"
    );
    $recent->execute($p);

    $p = [];
    $scope = branch_scope_sql($user, 'o.branch_id', $p, $branch);
    $series = db()->prepare(
        "SELECT DATE(o.created_at) AS d, SUM(o.total) AS sales, COUNT(*) AS orders
           FROM orders o WHERE o.status <> 'cancelled' AND o.created_at >= CURDATE() - INTERVAL 6 DAY $scope
          GROUP BY DATE(o.created_at)"
    );
    $series->execute($p);
    $byDay = [];
    foreach ($series->fetchAll() as $r) {
        $byDay[$r['d']] = $r;
    }
    $days = [];
    for ($i = 6; $i >= 0; $i--) {
        $d = date('Y-m-d', strtotime("-$i day"));
        $days[] = ['date' => $d, 'sales' => money($byDay[$d]['sales'] ?? 0), 'orders' => (int) ($byDay[$d]['orders'] ?? 0)];
    }

    json_response([
        'kpi' => [
            'orders_today' => (int) $kpi['orders_today'],
            'sales_today' => money($kpi['sales_today']),
            'sales_yesterday' => money($kpi['sales_yesterday']),
            'pending' => (int) $kpi['pending'],
            'pending_delivery' => (int) $kpi['pending_delivery'],
            'to_verify' => (int) $kpi['to_verify'],
            'in_progress' => (int) $kpi['in_progress'],
            'gallons_delivered_today' => $gallonsDelivered,
            'unremitted_trips' => (int) $unremitted->fetchColumn(),
            'remittances_to_verify' => (int) $toVerify->fetchColumn(),
            'dispatch_ready' => $dispatchReady,
            'applications_pending' => $applicationsPending,
        ],
        'low_stock' => array_map(static fn ($r) => [
            'product_name' => $r['product_name'], 'branch_name' => $r['branch_name'],
            'stock_qty' => (int) $r['stock_qty'], 'low_stock_level' => (int) $r['low_stock_level'],
        ], $low->fetchAll()),
        'today_trips' => $todayTrips,
        'recent_orders' => array_map('order_summary', $recent->fetchAll()),
        'sales_7d' => $days,
    ]);
}

function route_admin_orders(): void
{
    $user = require_staff();
    $p = [];
    $where = branch_scope_sql($user, 'o.branch_id', $p, query_int('branch_id'));

    $status = query_param('status');
    if ($status === 'active') {
        $where .= " AND o.status NOT IN ('completed','cancelled')";
    } elseif ($status === 'to_verify') {
        $where .= " AND o.payment_status = 'for_verification' AND o.status <> 'cancelled'";
    } elseif (isset(ORDER_STATUS_LABELS[$status])) {
        $where .= ' AND o.status = ?';
        $p[] = $status;
    }
    foreach (['source' => ['online', 'phone', 'walk_in'], 'fulfillment' => ['delivery', 'pickup', 'walk_in'],
        'payment_method' => ['cash', 'cod', 'gcash'], 'payment_status' => ['unpaid', 'for_verification', 'paid']] as $col => $allowed) {
        $v = query_param($col);
        if (in_array($v, $allowed, true)) {
            $where .= " AND o.$col = ?";
            $p[] = $v;
        }
    }
    if ($from = query_date('from')) {
        $where .= ' AND o.created_at >= ?';
        $p[] = $from . ' 00:00:00';
    }
    if ($to = query_date('to')) {
        $where .= ' AND o.created_at <= ?';
        $p[] = $to . ' 23:59:59';
    }
    if ($date = query_date('preferred_date')) {
        $where .= ' AND o.preferred_date = ?';
        $p[] = $date;
    }
    $q = query_param('q');
    if ($q !== '') {
        $where .= ' AND (o.order_no LIKE ? OR u.full_name LIKE ? OR u.phone LIKE ? OR o.customer_name LIKE ?)';
        $like = like_param($q);
        array_push($p, $like, $like, $like, $like);
    }
    if (query_param('express') === '1') {
        $where .= ' AND o.is_express = 1';
    }

    [$page, $per, $offset] = page_params();
    $count = db()->prepare("SELECT COUNT(*), COALESCE(SUM(o.total), 0) FROM orders o LEFT JOIN users u ON u.id = o.customer_id WHERE 1 = 1 $where");
    $count->execute($p);
    [$total, $sum] = $count->fetch(PDO::FETCH_NUM);

    // Newest first; the queue view ("active") keeps pending orders on top.
    $order = $status === 'active' ? "FIELD(o.status, 'pending') DESC, o.created_at DESC" : 'o.created_at DESC';
    $stmt = db()->prepare(
        'SELECT o.*, b.name AS branch_name, u.full_name AS customer_full_name, u.phone AS customer_phone, ' . items_text_sql() . "
           FROM orders o JOIN branches b ON b.id = o.branch_id LEFT JOIN users u ON u.id = o.customer_id
          WHERE 1 = 1 $where
          ORDER BY $order, o.id DESC
          LIMIT $per OFFSET $offset"
    );
    $stmt->execute($p);
    json_response(['orders' => array_map('order_summary', $stmt->fetchAll()), 'sum_total' => money($sum)] + page_meta($page, $per, (int) $total));
}

/** Next statuses staff can set by hand (trip-driven statuses are set by trips). */
function manual_next_statuses(array $o): array
{
    $pickup = $o['fulfillment'] === 'pickup';
    switch ($o['status']) {
        case 'pending':
            return $pickup ? ['refilling', 'ready_for_pickup'] : [];
        case 'collected':
            return ['refilling'];
        case 'refilling':
            return $pickup ? ['ready_for_pickup'] : [];
        case 'ready_for_pickup':
        case 'delivered':
            return ['completed'];
        default:
            return [];
    }
}

/**
 * Cash paid at the branch counter for an order. Cash the crew already collected at the door is
 * not counted again (it reaches the branch through the trip's remittance).
 */
function record_branch_payment(array $o, int $by): void
{
    $stop = db()->prepare("SELECT COALESCE(SUM(cash_collected), 0) FROM trip_stops WHERE order_id = ? AND status = 'done'");
    $stop->execute([$o['id']]);
    $amount = money(max(0, (float) $o['total'] - (float) $stop->fetchColumn()));
    audit((int) $o['branch_id'], $by, 'payment_received', 'order', (int) $o['id'], $amount, $o['payment_method'] === 'gcash' ? 'gcash' : 'cash',
        $o['order_no'] . ' · paid at the branch');
}

function route_admin_order_detail(int $id): void
{
    $user = require_staff();
    $o = load_order_row($id);
    assert_branch_access($user, (int) $o['branch_id']);
    $detail = order_detail($id);
    $detail['next_statuses'] = manual_next_statuses($o);
    $detail['unread_messages'] = unread_message_counts($user, [$id])[$id] ?? 0;
    $detail['can_cancel'] = !in_array($o['status'], ['delivered', 'completed', 'cancelled', 'out_for_delivery'], true);
    json_response(['order' => $detail]);
}

function route_admin_order_status(int $id): void
{
    $user = require_staff();
    $body = json_body();
    $status = str_field($body, 'status');
    tx(static function () use ($user, $id, $status, $body) {
        $o = load_order_row($id, true);
        assert_branch_access($user, (int) $o['branch_id']);
        if (!in_array($status, manual_next_statuses($o), true)) {
            throw new HttpError(409, 'That status change is not allowed from "' . ORDER_STATUS_LABELS[$o['status']] . '".');
        }
        $note = opt_str($body, 'note');
        if ($status === 'completed' && $o['payment_status'] !== 'paid') {
            if ($o['payment_method'] === 'gcash') {
                throw new HttpError(409, 'Verify the GCash payment before completing this order.');
            }
            db()->prepare("UPDATE orders SET payment_status = 'paid', verified_by = ? WHERE id = ?")->execute([$user['id'], $id]);
            $note = $note ?? 'Paid in cash';
            record_branch_payment($o, $user['id']);
        }
        set_order_status($o, $status, $note, $user['id']);
    });
    route_admin_order_detail($id);
}

function route_admin_order_payment(int $id): void
{
    $user = require_staff();
    $body = json_body();
    $action = str_field($body, 'action');
    tx(static function () use ($user, $id, $action, $body) {
        $o = load_order_row($id, true);
        assert_branch_access($user, (int) $o['branch_id']);
        if ($o['status'] === 'cancelled') {
            throw new HttpError(409, 'This order is cancelled.');
        }
        if ($action === 'verify' || $action === 'mark_paid') {
            if ($o['payment_status'] === 'paid') {
                throw new HttpError(409, 'Already paid.');
            }
            // A GCash payment is only confirmed by checking it: never by "cash received".
            if ($action === 'mark_paid' && $o['payment_method'] === 'gcash') {
                throw new HttpError(409, 'GCash payments are confirmed with Verify GCash, after checking the reference number.');
            }
            if ($action === 'verify') {
                if ($o['payment_method'] !== 'gcash') {
                    throw new HttpError(409, 'There is no GCash payment to verify.');
                }
                if ($o['payment_status'] !== 'for_verification') {
                    // No receipt from the customer (e.g. a phone order): staff found the payment in the
                    // branch's GCash and type its reference number.
                    $ref = preg_replace('/\s+/', '', str_field($body, 'gcash_ref_no'));
                    if (!preg_match('/^[0-9A-Za-z]{6,30}$/', $ref)) {
                        throw new HttpError(422, 'Enter the reference number of the GCash payment you received.',
                            ['gcash_ref_no' => 'Enter the reference number.']);
                    }
                    db()->prepare('UPDATE orders SET gcash_ref_no = ? WHERE id = ?')->execute([$ref, $id]);
                    $o['gcash_ref_no'] = $ref;
                }
            }
            db()->prepare("UPDATE orders SET payment_status = 'paid', verified_by = ? WHERE id = ?")->execute([$user['id'], $id]);
            add_history($id, $o['status'], $action === 'verify' ? 'GCash payment verified' : 'Payment received', $user['id']);
            if ($action === 'verify') {
                audit((int) $o['branch_id'], $user['id'], 'gcash_verified', 'order', $id, (float) $o['total'] - (float) $o['charges_total'], 'gcash',
                    $o['order_no'] . ' · ref ' . $o['gcash_ref_no']);
            } else {
                record_branch_payment($o, $user['id']);
            }
            if ($o['customer_id']) {
                notify((int) $o['customer_id'], 'Payment confirmed · ' . $o['order_no'],
                    'We received your payment of ₱' . number_format((float) $o['total'], 2) . '. Thank you!', $id);
                if ($o['payment_method'] === 'gcash') {
                    sms_customer((int) $o['customer_id'], 'We received your GCash payment of P' . number_format((float) $o['total'], 2) . ' for order ' . $o['order_no'] . '. Thank you!', $id);
                }
            }
            if ($o['status'] === 'delivered') {
                set_order_status($o, 'completed', 'Delivered and paid', $user['id']);
            } elseif ($action === 'verify') {
                notify_if_batch_ready(load_order_row($id)); // a verified GCash delivery joins the dispatch queue now
            }
        } elseif ($action === 'reject') {
            if ($o['payment_status'] !== 'for_verification') {
                throw new HttpError(409, 'There is no GCash payment to reject.');
            }
            db()->prepare("UPDATE orders SET payment_status = 'unpaid' WHERE id = ?")->execute([$id]);
            add_history($id, $o['status'], 'GCash payment could not be verified', $user['id']);
            audit((int) $o['branch_id'], $user['id'], 'gcash_rejected', 'order', $id, null, 'gcash', $o['order_no'] . ' · ref ' . $o['gcash_ref_no']);
            if ($o['customer_id']) {
                notify((int) $o['customer_id'], 'GCash payment not verified · ' . $o['order_no'],
                    'We could not match your GCash reference. Please check it and submit again, or pay cash on delivery.', $id);
                sms_customer((int) $o['customer_id'], 'We could not verify your GCash payment for order ' . $o['order_no'] . '. Please check the reference number in the app and submit again.', $id);
            }
        } else {
            throw new HttpError(422, 'Unknown payment action.');
        }
    });
    route_admin_order_detail($id);
}

function route_admin_order_cancel(int $id): void
{
    $user = require_staff();
    $reason = str_field(json_body(), 'reason');
    if ($reason === '') {
        throw new HttpError(422, 'Enter a reason for cancelling.', ['reason' => 'Enter a reason.']);
    }
    tx(static function () use ($user, $id, $reason) {
        $o = load_order_row($id, true);
        assert_branch_access($user, (int) $o['branch_id']);
        cancel_order($o, mb_substr($reason, 0, 255), $user['id']);
    });
    route_admin_order_detail($id);
}

/** POST /api/admin/orders — phone order (delivery or pick-up) or walk-in sale. */
function route_admin_create_order(): void
{
    $user = require_staff();
    $body = json_body();
    $source = str_field($body, 'source') === 'walk_in' ? 'walk_in' : 'phone';

    $orderId = tx(static function () use ($user, $body, $source) {
        // Customer: existing id, or create a no-login customer from name + phone.
        $customerId = int_field($body, 'customer_id');
        if ($customerId) {
            assert_customer_access($user, $customerId);
        } elseif (is_array($body['new_customer'] ?? null)) {
            $customerId = create_walkup_customer($body['new_customer']);
            grant_customer($customerId);
        }
        if ($customerId) {
            $c = db()->prepare(
                'SELECT u.id FROM users u WHERE u.id = ? AND u.is_active = 1
                   AND NOT EXISTS (SELECT 1 FROM staff_assignments sa WHERE sa.user_id = u.id AND sa.role IN (\'owner\',\'branch_manager\'))'
            );
            $c->execute([$customerId]);
            if (!$c->fetchColumn()) {
                throw new HttpError(422, 'Customer not found.');
            }
        }

        if ($source === 'walk_in') {
            $branchId = int_field($body, 'branch_id');
            if (!$branchId) {
                throw new HttpError(422, 'Choose the branch.', ['branch_id' => 'Choose the branch.']);
            }
            assert_branch_access($user, $branchId);
            load_branch($branchId);
            $priced = price_lines(is_array($body['items'] ?? null) ? $body['items'] : [], 'walk_in');
            check_stock($branchId, $priced['lines']);
            $method = str_field($body, 'payment_method') === 'gcash' ? 'gcash' : 'cash';
            $ref = null;
            if ($method === 'gcash') {
                $ref = preg_replace('/\s+/', '', str_field($body, 'gcash_ref_no'));
                if (!preg_match('/^[0-9A-Za-z]{6,30}$/', $ref)) {
                    throw new HttpError(422, 'Enter the GCash reference number.', ['gcash_ref_no' => 'Enter the reference number.']);
                }
            }
            $tendered = num_field($body, 'amount_tendered');
            if ($method === 'cash' && $tendered !== null && $tendered < $priced['total']) {
                throw new HttpError(422, 'Amount received is less than the total.', ['amount_tendered' => 'Less than the total.']);
            }
            $id = insert_order([
                'branch_id' => $branchId,
                'customer_id' => $customerId,
                'customer_name' => $customerId ? null : (opt_str($body, 'customer_name', 150) ?? 'Walk-in customer'),
                'source' => 'walk_in',
                'fulfillment' => 'walk_in',
                'status' => 'completed',
                'preferred_date' => date('Y-m-d'),
                'payment_method' => $method,
                'payment_status' => 'paid',
                'gcash_ref_no' => $ref,
                'notes' => opt_str($body, 'notes'),
                'created_by' => $user['id'],
            ], $priced, $user['id'], 'Walk-in sale');
            db()->prepare('UPDATE orders SET verified_by = ? WHERE id = ?')->execute([$user['id'], $id]);
            audit($branchId, $user['id'], 'walkin_sale', 'order', $id, $priced['total'], $method,
                'AF-' . str_pad((string) $id, 6, '0', STR_PAD_LEFT) . ($ref ? ' · ref ' . $ref : ''));
            return $id;
        }

        // Phone order: same rules as online (nearest branch, radius, cutoff, stock).
        if (!$customerId) {
            throw new HttpError(422, 'Choose or add the customer.', ['customer' => 'Choose or add the customer.']);
        }
        if (str_field($body, 'fulfillment') !== 'pickup' && !int_field($body, 'address_id') && is_array($body['new_address'] ?? null)) {
            $body['address_id'] = insert_address($customerId, validate_address($body['new_address']), false);
        }
        $q = build_quote($customerId, $body, true);
        assert_branch_access($user, (int) $q['branch']['id']);
        $method = str_field($body, 'payment_method');
        if (!in_array($method, ['cod', 'gcash', 'cash'], true)) {
            throw new HttpError(422, 'Choose a payment method.', ['payment_method' => 'Choose a payment method.']);
        }
        if ($q['fulfillment'] === 'pickup' && $method === 'cod') {
            $method = 'cash';
        }
        if ($q['fulfillment'] === 'delivery' && $method === 'cash') {
            $method = 'cod';
        }
        $id = insert_order([
            'branch_id' => (int) $q['branch']['id'],
            'customer_id' => $customerId,
            'address_id' => $q['address'] ? (int) $q['address']['id'] : null,
            'source' => 'phone',
            'fulfillment' => $q['fulfillment'],
            'preferred_date' => $q['preferred_date'],
            'distance_km' => $q['distance_km'],
            'payment_method' => $method,
            'notes' => opt_str($body, 'notes'),
            'created_by' => $user['id'],
        ], $q['priced'], $user['id'], 'Phone order encoded by ' . $user['full_name']);
        $o = load_order_row($id);
        notify($customerId, 'Order ' . $o['order_no'] . ' received', 'We received your phone order. ' . $q['schedule_note'], $id);
        notify_if_batch_ready($o);
        return $id;
    });

    $detail = order_detail($orderId);
    $tendered = num_field($body, 'amount_tendered');
    $detail['change'] = $tendered !== null ? money($tendered - $detail['total']) : null;
    json_response(['order' => $detail], 201);
}

/** POST /api/admin/orders/quote — price preview for phone orders. */
function route_admin_quote(): void
{
    $user = require_staff();
    $body = json_body();
    $customerId = int_field($body, 'customer_id');
    if ($customerId) {
        assert_customer_access($user, $customerId);
    }
    if (str_field($body, 'fulfillment') === 'delivery' && !$customerId) {
        throw new HttpError(422, 'Choose the customer first.');
    }
    if (str_field($body, 'fulfillment') === 'delivery' && !int_field($body, 'address_id')) {
        throw new HttpError(422, 'Choose or add the delivery address.');
    }
    json_response(['quote' => quote_payload(build_quote($customerId ?? 0, $body, true))]);
}

function create_walkup_customer(array $c): int
{
    // Error keys match the form: "new_customer.first_name" etc. ("phone" too, for the stand-alone form).
    [$first, $middle, $last, $suffix, $errors] = name_fields($c, 'new_customer.');
    $phone = normalize_ph_phone(str_field($c, 'phone'));
    if ($phone === '') {
        $errors['new_customer.phone'] = 'Enter a valid PH mobile number.';
    }
    fail_if($errors);
    $existing = db()->prepare('SELECT id FROM users WHERE phone = ?');
    $existing->execute([$phone]);
    if ($id = $existing->fetchColumn()) {
        return (int) $id; // already known: reuse
    }
    db()->prepare('INSERT INTO users (first_name, middle_name, last_name, suffix, phone, privacy_consent_at) VALUES (?, ?, ?, ?, ?, NOW())')
        ->execute([$first, $middle, $last, $suffix, $phone]);
    return (int) db()->lastInsertId();
}

// ---------------------------------------------------------------- customers

/** Customers a manager looked up by their full mobile number or added this session (for phone orders). */
function customer_grants(): array
{
    start_session();
    return array_map('intval', $_SESSION['customer_grants'] ?? []);
}

function grant_customer(int $id): void
{
    $g = customer_grants();
    if (!in_array($id, $g, true)) {
        $g[] = $id;
    }
    $_SESSION['customer_grants'] = array_slice($g, -200);
}

/**
 * SQL limiting customers (alias u) to the ones this staff member may see. Owners see everyone. A branch
 * manager sees customers with an order at their branch, plus the ones in customer_grants(): someone
 * calling to order gives their number, and that is how the manager finds a new or another branch's customer.
 */
function customer_scope_sql(array $user, array &$p): string
{
    $ids = staff_branch_ids($user);
    if ($ids === null) {
        return '';
    }
    $or = [];
    if ($ids) {
        $or[] = 'EXISTS (SELECT 1 FROM orders so WHERE so.customer_id = u.id AND so.branch_id IN (' . implode(',', array_fill(0, count($ids), '?')) . '))';
        array_push($p, ...$ids);
    }
    if ($granted = customer_grants()) {
        $or[] = 'u.id IN (' . implode(',', array_fill(0, count($granted), '?')) . ')';
        array_push($p, ...$granted);
    }
    return $or ? ' AND (' . implode(' OR ', $or) . ')' : ' AND 1 = 0';
}

/** 404 unless this staff member may see the customer (same message as a missing one, so ids can't be probed). */
function assert_customer_access(array $user, int $customerId): void
{
    if (is_owner($user)) {
        return;
    }
    $p = [$customerId];
    $scope = customer_scope_sql($user, $p);
    $stmt = db()->prepare("SELECT 1 FROM users u WHERE u.id = ? AND NOT EXISTS (SELECT 1 FROM staff_assignments sa WHERE sa.user_id = u.id) $scope");
    $stmt->execute($p);
    if (!$stmt->fetchColumn()) {
        throw new HttpError(404, 'Customer not found.');
    }
}

function route_admin_customers(): void
{
    $user = require_staff();
    $q = query_param('q');
    $p = [];
    $where = '';
    if ($q !== '') {
        $like = '%' . str_replace(['%', '_'], ['\%', '\_'], $q) . '%';
        $digits = normalize_ph_phone($q);
        $where = ' AND (u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?' . ($digits ? ' OR u.phone = ?' : '') . ')';
        array_push($p, $like, $like, $like);
        if ($digits) {
            $p[] = $digits;
            // The full number was typed: that customer may be served (e.g. a phone order), even if new to this branch.
            $exact = db()->prepare('SELECT u.id FROM users u WHERE u.phone = ? AND u.is_active = 1
                                      AND NOT EXISTS (SELECT 1 FROM staff_assignments sa WHERE sa.user_id = u.id)');
            $exact->execute([$digits]);
            if ($found = $exact->fetchColumn()) {
                grant_customer((int) $found);
            }
        }
    }
    if (query_param('needs_review') === '1') {
        $where .= ' AND u.name_needs_review = 1';
    }
    $where .= customer_scope_sql($user, $p);
    $base = "FROM users u
          WHERE u.is_active = 1 AND NOT EXISTS (SELECT 1 FROM staff_assignments sa WHERE sa.user_id = u.id) $where";
    [$page, $per, $offset] = page_params();
    $count = db()->prepare("SELECT COUNT(*) $base");
    $count->execute($p);
    $total = (int) $count->fetchColumn();
    $stmt = db()->prepare(
        "SELECT u.id, u.full_name, u.first_name, u.middle_name, u.last_name, u.suffix, u.name_needs_review,
                u.email, u.phone, u.gallons_owed, u.password_hash IS NOT NULL AS has_login, u.created_at,
                (SELECT COUNT(*) FROM orders o WHERE o.customer_id = u.id AND o.status <> 'cancelled') AS orders_count,
                (SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE o.customer_id = u.id AND o.status IN ('delivered','completed')) AS total_spent,
                (SELECT MAX(o.created_at) FROM orders o WHERE o.customer_id = u.id) AS last_order_at
           $base
          ORDER BY last_order_at IS NULL, last_order_at DESC, u.full_name, u.id LIMIT $per OFFSET $offset"
    );
    $stmt->execute($p);
    json_response(['customers' => array_map(static fn ($c) => [
        'id' => (int) $c['id'],
        'full_name' => $c['full_name'],
        'first_name' => $c['first_name'],
        'middle_name' => $c['middle_name'],
        'last_name' => $c['last_name'],
        'suffix' => $c['suffix'],
        'name_needs_review' => (bool) $c['name_needs_review'],
        'email' => $c['email'],
        'phone' => $c['phone'],
        'has_login' => (bool) $c['has_login'],
        'gallons_owed' => (int) $c['gallons_owed'],
        'orders_count' => (int) $c['orders_count'],
        'total_spent' => money($c['total_spent']),
        'last_order_at' => $c['last_order_at'],
        'created_at' => $c['created_at'],
    ], $stmt->fetchAll())] + page_meta($page, $per, $total));
}

function route_admin_customer(int $id): void
{
    $user = require_staff();
    assert_customer_access($user, $id);
    $stmt = db()->prepare(
        'SELECT id, full_name, first_name, middle_name, last_name, suffix, name_needs_review, email, phone, gallons_owed, created_at FROM users WHERE id = ?'
    );
    $stmt->execute([$id]);
    $c = $stmt->fetch();
    if (!$c) {
        throw new HttpError(404, 'Customer not found.');
    }
    $p = [$id];
    $scope = branch_scope_sql($user, 'o.branch_id', $p);
    $orders = db()->prepare(
        'SELECT o.*, b.name AS branch_name, ' . items_text_sql() . "
           FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.customer_id = ? $scope
          ORDER BY o.created_at DESC LIMIT 30"
    );
    $orders->execute($p);
    json_response([
        'customer' => [
            'id' => (int) $c['id'], 'full_name' => $c['full_name'],
            'first_name' => $c['first_name'], 'middle_name' => $c['middle_name'], 'last_name' => $c['last_name'],
            'suffix' => $c['suffix'], 'name_needs_review' => (bool) $c['name_needs_review'], 'email' => $c['email'],
            'phone' => $c['phone'], 'gallons_owed' => (int) $c['gallons_owed'], 'created_at' => $c['created_at'],
        ],
        'addresses' => list_addresses($id),
        'orders' => array_map('order_summary', $orders->fetchAll()),
    ]);
}

/** PUT /api/admin/customers/{id}/name — staff fix a customer's name (e.g. one flagged after the name split). */
function route_admin_customer_name(int $id): void
{
    $user = require_manager();
    assert_customer_access($user, $id);
    $stmt = db()->prepare('SELECT 1 FROM users u WHERE u.id = ? AND NOT EXISTS (SELECT 1 FROM staff_assignments sa WHERE sa.user_id = u.id)');
    $stmt->execute([$id]);
    if (!$stmt->fetchColumn()) {
        throw new HttpError(404, 'Customer not found.');
    }
    [$first, $middle, $last, $suffix, $errors] = name_fields(json_body());
    fail_if($errors);
    db()->prepare('UPDATE users SET first_name = ?, middle_name = ?, last_name = ?, suffix = ?, name_needs_review = 0 WHERE id = ?')
        ->execute([$first, $middle, $last, $suffix, $id]);
    route_admin_customer($id);
}

function route_admin_create_customer(): void
{
    require_staff();
    $id = tx(static fn () => create_walkup_customer(json_body()));
    grant_customer($id); // the manager typed their number (an existing customer with it is reused)
    route_admin_customer($id);
}

function route_admin_customer_address(int $id): void
{
    $user = require_staff();
    assert_customer_access($user, $id);
    $stmt = db()->prepare('SELECT 1 FROM users WHERE id = ?');
    $stmt->execute([$id]);
    if (!$stmt->fetchColumn()) {
        throw new HttpError(404, 'Customer not found.');
    }
    $body = json_body();
    $addressId = insert_address($id, validate_address($body), bool_field($body, 'is_default'));
    json_response(['id' => $addressId, 'addresses' => list_addresses($id)], 201);
}
