<?php
// Admin management: staff, branches, products, inventory, reports, feedback.

// ---------------------------------------------------------------- staff

const ROLE_RANK = ['owner' => 3, 'branch_manager' => 2, 'delivery_staff' => 1];

function route_staff_list(): void
{
    $user = require_manager();
    $p = [];
    $scope = branch_scope_sql($user, 'sa.branch_id', $p, query_int('branch_id'));
    $stmt = db()->prepare(
        "SELECT u.id, u.full_name, u.first_name, u.middle_name, u.last_name, u.suffix, u.name_needs_review, u.email, u.phone, u.is_active, u.last_login_at, u.password_hash IS NOT NULL AS has_login,
                sa.id AS assignment_id, sa.role, sa.branch_id, b.name AS branch_name, sa.is_active AS assignment_active
           FROM staff_assignments sa JOIN users u ON u.id = sa.user_id LEFT JOIN branches b ON b.id = sa.branch_id
          WHERE 1 = 1 $scope
          ORDER BY FIELD(sa.role, 'owner','branch_manager','delivery_staff'), u.full_name"
    );
    $stmt->execute($p);
    $byUser = [];
    foreach ($stmt->fetchAll() as $r) {
        $uid = (int) $r['id'];
        if (!isset($byUser[$uid])) {
            $byUser[$uid] = [
                'id' => $uid, 'full_name' => $r['full_name'],
                'first_name' => $r['first_name'], 'middle_name' => $r['middle_name'], 'last_name' => $r['last_name'],
                'suffix' => $r['suffix'], 'name_needs_review' => (bool) $r['name_needs_review'], 'email' => $r['email'], 'phone' => $r['phone'],
                'is_active' => (bool) $r['is_active'], 'has_login' => (bool) $r['has_login'],
                'last_login_at' => $r['last_login_at'], 'assignments' => [],
            ];
        }
        $byUser[$uid]['assignments'][] = [
            'id' => (int) $r['assignment_id'], 'role' => $r['role'],
            'branch_id' => $r['branch_id'] === null ? null : (int) $r['branch_id'],
            'branch_name' => $r['branch_name'] ?? 'All branches', 'is_active' => (bool) $r['assignment_active'],
        ];
    }
    json_response(['staff' => array_values($byUser)]);
}

function assert_can_assign(array $user, string $role, ?int $branchId): void
{
    if (!isset(ROLE_RANK[$role]) || $role === 'owner') {
        throw new HttpError(422, 'Choose a valid role.', ['role' => 'Choose a valid role.']);
    }
    if (!$branchId) {
        throw new HttpError(422, 'Choose a branch.', ['branch_id' => 'Choose a branch.']);
    }
    load_branch($branchId, false);
    if (!is_owner($user)) {
        assert_branch_access($user, $branchId);
        if (ROLE_RANK[$role] >= ROLE_RANK['branch_manager']) {
            throw new HttpError(403, 'Only the owner can add branch managers.');
        }
    }
}

/** Staff the current user may edit: not themselves-as-owner, not people above them. */
function assert_can_edit_staff(array $user, int $targetId): void
{
    $stmt = db()->prepare('SELECT role, branch_id FROM staff_assignments WHERE user_id = ?');
    $stmt->execute([$targetId]);
    $rows = $stmt->fetchAll();
    if (!$rows) {
        throw new HttpError(404, 'Staff member not found.');
    }
    if (is_owner($user)) {
        return;
    }
    $mine = staff_branch_ids($user);
    foreach ($rows as $r) {
        if (ROLE_RANK[$r['role']] >= ROLE_RANK['branch_manager'] && $targetId !== $user['id']) {
            throw new HttpError(403, 'Only the owner can edit branch managers.');
        }
        if ($r['branch_id'] === null || !in_array((int) $r['branch_id'], $mine, true)) {
            throw new HttpError(403, 'This staff member belongs to another branch.');
        }
    }
}

function staff_fields(array $body, ?int $selfId, string $role): array
{
    [$first, $middle, $last, $suffix, $errors] = name_fields($body);
    $name = [$first, $middle, $last, $suffix];
    $email = strtolower(str_field($body, 'email'));
    $phoneRaw = str_field($body, 'phone');
    $phone = $phoneRaw === '' ? '' : normalize_ph_phone($phoneRaw);
    $password = isset($body['password']) && is_string($body['password']) ? $body['password'] : '';
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        $errors['email'] = 'Enter a valid email or leave blank.';
    }
    if ($phoneRaw !== '' && $phone === '') {
        $errors['phone'] = 'Enter a valid PH mobile number.';
    }
    if ($password !== '' && strlen($password) < 8) {
        $errors['password'] = 'Password must be at least 8 characters.';
    }
    // Managers always log in. Delivery staff need a login only to drive (helpers may not have phones).
    $needsLogin = $role === 'branch_manager' || $role === 'owner';
    if (($needsLogin || $password !== '') && $email === '' && $phone === '') {
        $errors['email'] = 'Staff who log in need an email or mobile number.';
    }
    if ($needsLogin && $password === '' && $selfId === null) {
        $errors['password'] = 'Set a starting password (at least 8 characters).';
    }
    if (!$errors && ($email !== '' || $phone !== '')) {
        $dup = db()->prepare('SELECT email, phone FROM users WHERE (email = ? OR phone = ?) AND id <> ?');
        $dup->execute([$email ?: '-', $phone ?: '-', $selfId ?? 0]);
        foreach ($dup->fetchAll() as $d) {
            if ($email !== '' && $d['email'] === $email) {
                $errors['email'] = 'This email is already used by another account.';
            }
            if ($phone !== '' && $d['phone'] === $phone) {
                $errors['phone'] = 'This number is already used by another account.';
            }
        }
    }
    fail_if($errors);
    return [$name, $email ?: null, $phone ?: null, $password];
}

function route_staff_create(): void
{
    $user = require_manager();
    $body = json_body();
    $role = str_field($body, 'role');
    $branchId = int_field($body, 'branch_id');
    assert_can_assign($user, $role, $branchId);
    [$name, $email, $phone, $password] = staff_fields($body, null, $role);
    tx(static function () use ($name, $email, $phone, $password, $role, $branchId) {
        db()->prepare('INSERT INTO users (first_name, middle_name, last_name, suffix, email, phone, password_hash, privacy_consent_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())')
            ->execute([...$name, $email, $phone, $password !== '' ? password_hash($password, PASSWORD_DEFAULT) : null]);
        $id = (int) db()->lastInsertId();
        db()->prepare('INSERT INTO staff_assignments (user_id, branch_id, role) VALUES (?, ?, ?)')->execute([$id, $branchId, $role]);
    });
    route_staff_list();
}

function route_staff_update(int $id): void
{
    $user = require_manager();
    assert_can_edit_staff($user, $id);
    $body = json_body();
    $role = str_field($body, 'role');
    $branchId = int_field($body, 'branch_id');

    $cur = db()->prepare('SELECT role FROM staff_assignments WHERE user_id = ? ORDER BY FIELD(role,\'owner\',\'branch_manager\',\'delivery_staff\') LIMIT 1');
    $cur->execute([$id]);
    $currentRole = $cur->fetchColumn();
    $isOwnerTarget = $currentRole === 'owner';
    if (!$isOwnerTarget) {
        assert_can_assign($user, $role, $branchId);
    }
    [$name, $email, $phone, $password] = staff_fields($body, $id, $isOwnerTarget ? 'owner' : $role);
    $active = bool_field($body, 'is_active', true);
    if ($id === $user['id'] && !$active) {
        throw new HttpError(422, 'You cannot deactivate your own account.');
    }
    tx(static function () use ($id, $name, $email, $phone, $password, $active, $role, $branchId, $isOwnerTarget) {
        db()->prepare('UPDATE users SET first_name = ?, middle_name = ?, last_name = ?, suffix = ?, name_needs_review = 0, email = ?, phone = ?, is_active = ? WHERE id = ?')
            ->execute([...$name, $email, $phone, $active ? 1 : 0, $id]);
        if ($password !== '') {
            db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash($password, PASSWORD_DEFAULT), $id]);
        }
        if (!$isOwnerTarget) {
            // One role/branch per staff member keeps the screens simple.
            db()->prepare('DELETE FROM staff_assignments WHERE user_id = ?')->execute([$id]);
            db()->prepare('INSERT INTO staff_assignments (user_id, branch_id, role) VALUES (?, ?, ?)')->execute([$id, $branchId, $role]);
        }
    });
    route_staff_list();
}

// ---------------------------------------------------------------- branches

function route_admin_branches(): void
{
    $user = require_staff();
    $p = [];
    $scope = branch_scope_sql($user, 'id', $p);
    $stmt = db()->prepare("SELECT * FROM branches WHERE 1 = 1 $scope ORDER BY id");
    $stmt->execute($p);
    $team = [];
    $rows = db()->query(
        "SELECT sa.branch_id, sa.role, COUNT(*) AS n FROM staff_assignments sa JOIN users u ON u.id = sa.user_id
          WHERE sa.is_active = 1 AND u.is_active = 1 AND sa.branch_id IS NOT NULL GROUP BY sa.branch_id, sa.role"
    )->fetchAll();
    foreach ($rows as $r) {
        $team[(int) $r['branch_id']][$r['role']] = (int) $r['n'];
    }
    json_response(['branches' => array_map(static function ($b) use ($team) {
        $out = branch_payload($b);
        $t = $team[(int) $b['id']] ?? [];
        $out['team'] = [
            'branch_manager' => $t['branch_manager'] ?? 0,
            'delivery_staff' => $t['delivery_staff'] ?? 0,
        ];
        return $out;
    }, $stmt->fetchAll())]);
}

function branch_fields(array $body): array
{
    $f = [
        'name' => mb_substr(str_field($body, 'name'), 0, 100),
        'street_address' => mb_substr(str_field($body, 'street_address'), 0, 255),
        'barangay' => mb_substr(str_field($body, 'barangay'), 0, 100),
        'city' => mb_substr(str_field($body, 'city'), 0, 100),
        'province' => mb_substr(str_field($body, 'province'), 0, 100),
        'lat' => num_field($body, 'lat'),
        'lng' => num_field($body, 'lng'),
        'contact_number' => normalize_ph_phone(str_field($body, 'contact_number')),
        'gcash_name' => opt_str($body, 'gcash_name', 100),
        'gcash_number' => null,
        'delivery_radius_km' => num_field($body, 'delivery_radius_km', 5.0),
        'order_cutoff_time' => str_field($body, 'order_cutoff_time') ?: '21:00',
        'first_trip_time' => str_field($body, 'first_trip_time') ?: '04:00',
        'open_time' => str_field($body, 'open_time') ?: '04:00',
        'close_time' => str_field($body, 'close_time') ?: '21:00',
        'dispatch_min_gallons' => int_field($body, 'dispatch_min_gallons', 60),
        'dispatch_cutoff_time' => str_field($body, 'dispatch_cutoff_time') ?: '14:00',
        'dispatch_max_wait_hours' => int_field($body, 'dispatch_max_wait_hours', 4),
        'express_fee' => num_field($body, 'express_fee', 50.0),
        'damage_penalty' => num_field($body, 'damage_penalty', 100.0),
        'gallon_charge' => num_field($body, 'gallon_charge', 140.0),
        'is_active' => bool_field($body, 'is_active', true) ? 1 : 0,
    ];
    $errors = [];
    foreach (['name' => 'Enter the branch name.', 'street_address' => 'Enter the street address.',
        'barangay' => 'Enter the barangay.', 'city' => 'Enter the city.', 'province' => 'Enter the province.'] as $k => $m) {
        if ($f[$k] === '') {
            $errors[$k] = $m;
        }
    }
    if ($f['contact_number'] === '') {
        $errors['contact_number'] = 'Enter a valid PH mobile number.';
    }
    $g = str_field($body, 'gcash_number');
    if ($g !== '') {
        $f['gcash_number'] = normalize_ph_phone($g);
        if ($f['gcash_number'] === '') {
            $errors['gcash_number'] = 'Enter a valid GCash mobile number.';
        }
    }
    if ($f['lat'] === null || $f['lng'] === null || abs($f['lat']) > 90 || abs($f['lng']) > 180) {
        $errors['pin'] = 'Set the branch location on the map.';
    }
    if ($f['delivery_radius_km'] <= 0 || $f['delivery_radius_km'] > 100) {
        $errors['delivery_radius_km'] = 'Radius must be between 0.1 and 100 km.';
    }
    foreach (['order_cutoff_time', 'first_trip_time', 'open_time', 'close_time', 'dispatch_cutoff_time'] as $k) {
        if (!valid_time($f[$k])) {
            $errors[$k] = 'Enter a valid time.';
        }
    }
    if ($f['dispatch_min_gallons'] < 1 || $f['dispatch_min_gallons'] > 1000) {
        $errors['dispatch_min_gallons'] = 'Enter 1 to 1000 gallons.';
    }
    if ($f['dispatch_max_wait_hours'] < 0 || $f['dispatch_max_wait_hours'] > 72) {
        $errors['dispatch_max_wait_hours'] = 'Enter 0 to 72 hours (0 = no limit).';
    }
    foreach (['express_fee', 'damage_penalty', 'gallon_charge'] as $k) {
        if ($f[$k] === null || $f[$k] < 0 || $f[$k] > 10000) {
            $errors[$k] = 'Enter an amount from 0 to 10,000.';
        }
    }
    fail_if($errors);
    return $f;
}

/** Fee / dispatch settings that changed, as "Damage penalty ₱100.00 → ₱150.00" (for the audit log). */
function branch_settings_diff(array $before, array $f): string
{
    $labels = ['dispatch_min_gallons' => 'Truck minimum', 'dispatch_cutoff_time' => 'Dispatch cutoff', 'dispatch_max_wait_hours' => 'Max wait (h)',
        'express_fee' => 'Express fee', 'damage_penalty' => 'Damage penalty', 'gallon_charge' => 'Gallon charge'];
    $out = [];
    foreach ($labels as $k => $label) {
        if (!array_key_exists($k, $f)) {
            continue;
        }
        $old = (string) $before[$k];
        $new = (string) $f[$k];
        $same = is_numeric($old) && is_numeric($new) ? abs((float) $old - (float) $new) < 0.001 : substr($old, 0, 5) === substr($new, 0, 5);
        if (!$same) {
            $out[] = "$label $old → $new";
        }
    }
    return implode(', ', $out);
}

function route_branch_create(): void
{
    $user = require_role('owner');
    $f = branch_fields(json_body());
    tx(static function () use ($f) {
        $cols = array_keys($f);
        db()->prepare('INSERT INTO branches (' . implode(',', $cols) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')')
            ->execute(array_values($f));
        $id = (int) db()->lastInsertId();
        // Start stock rows for stocked products.
        db()->prepare('INSERT INTO branch_inventory (branch_id, product_id, stock_qty) SELECT ?, id, 0 FROM products WHERE tracks_stock = 1')
            ->execute([$id]);
    });
    route_admin_branches();
}

function route_branch_update(int $id): void
{
    $user = require_manager();
    assert_branch_access($user, $id);
    $before = load_branch($id, false);
    $f = branch_fields(json_body());
    if (!is_owner($user)) {
        // Branch managers edit hours, contacts, GCash and the dispatch rules. Fees are set by the owner.
        unset($f['is_active'], $f['name'], $f['express_fee'], $f['damage_penalty'], $f['gallon_charge']);
    }
    tx(static function () use ($f, $id, $before, $user) {
        $sets = implode(', ', array_map(static fn ($c) => "$c = ?", array_keys($f)));
        db()->prepare("UPDATE branches SET $sets WHERE id = ?")->execute([...array_values($f), $id]);
        $diff = branch_settings_diff($before, $f);
        if ($diff !== '') {
            audit($id, $user['id'], 'settings_changed', 'branch', $id, null, null, $before['name'] . ': ' . $diff);
        }
    });
    route_admin_branches();
}

// ---------------------------------------------------------------- products

function route_admin_products(): void
{
    require_staff();
    $rows = db()->query('SELECT * FROM products ORDER BY sort_order, id')->fetchAll();
    json_response(['products' => array_map('product_payload', $rows)]);
}

function product_fields(array $body): array
{
    $f = [
        'name' => mb_substr(str_field($body, 'name'), 0, 100),
        'description' => opt_str($body, 'description'),
        'price' => num_field($body, 'price'),
        'delivery_fee_per_unit' => num_field($body, 'delivery_fee_per_unit', 0.0),
        'needs_empty_return' => bool_field($body, 'needs_empty_return') ? 1 : 0,
        'tracks_stock' => bool_field($body, 'tracks_stock') ? 1 : 0,
        'sort_order' => int_field($body, 'sort_order', 0),
        'is_active' => bool_field($body, 'is_active', true) ? 1 : 0,
    ];
    $errors = [];
    if ($f['name'] === '') {
        $errors['name'] = 'Enter the product name.';
    }
    if ($f['price'] === null || $f['price'] < 0 || $f['price'] > 100000) {
        $errors['price'] = 'Enter a valid price.';
    }
    if ($f['delivery_fee_per_unit'] < 0 || $f['delivery_fee_per_unit'] > 10000) {
        $errors['delivery_fee_per_unit'] = 'Enter a valid delivery fee.';
    }
    fail_if($errors);
    return $f;
}

function route_product_create(): void
{
    require_role('owner');
    $f = product_fields(json_body());
    tx(static function () use ($f) {
        $cols = array_keys($f);
        db()->prepare('INSERT INTO products (' . implode(',', $cols) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')')
            ->execute(array_values($f));
        $id = (int) db()->lastInsertId();
        if ($f['tracks_stock']) {
            db()->prepare('INSERT IGNORE INTO branch_inventory (branch_id, product_id, stock_qty) SELECT id, ?, 0 FROM branches')->execute([$id]);
        }
    });
    route_admin_products();
}

function route_product_update(int $id): void
{
    require_role('owner');
    $f = product_fields(json_body());
    $sets = implode(', ', array_map(static fn ($c) => "$c = ?", array_keys($f)));
    db()->prepare("UPDATE products SET $sets WHERE id = ?")->execute([...array_values($f), $id]);
    if ($f['tracks_stock']) {
        db()->prepare('INSERT IGNORE INTO branch_inventory (branch_id, product_id, stock_qty) SELECT id, ?, 0 FROM branches')->execute([$id]);
    }
    route_admin_products();
}

// ---------------------------------------------------------------- inventory

function route_inventory(): void
{
    $user = require_staff();
    $p = [];
    $scope = branch_scope_sql($user, 'i.branch_id', $p, query_int('branch_id'));
    $stmt = db()->prepare(
        "SELECT i.*, p.name AS product_name, b.name AS branch_name,
                (SELECT COALESCE(-SUM(m.change_qty), 0) FROM inventory_movements m
                  WHERE m.branch_id = i.branch_id AND m.product_id = i.product_id AND m.reason = 'sale'
                    AND m.created_at >= CURDATE() - INTERVAL 6 DAY) AS sold_7d
           FROM branch_inventory i JOIN products p ON p.id = i.product_id JOIN branches b ON b.id = i.branch_id
          WHERE p.tracks_stock = 1 $scope ORDER BY b.id, p.sort_order"
    );
    $stmt->execute($p);
    $items = array_map(static fn ($r) => [
        'branch_id' => (int) $r['branch_id'],
        'branch_name' => $r['branch_name'],
        'product_id' => (int) $r['product_id'],
        'product_name' => $r['product_name'],
        'stock_qty' => (int) $r['stock_qty'],
        'low_stock_level' => (int) $r['low_stock_level'],
        'is_low' => (int) $r['stock_qty'] <= (int) $r['low_stock_level'],
        'sold_7d' => (int) $r['sold_7d'],
        'updated_at' => $r['updated_at'],
    ], $stmt->fetchAll());

    $p = [];
    $scope = branch_scope_sql($user, 'm.branch_id', $p, query_int('branch_id'));
    $mv = db()->prepare(
        "SELECT m.*, p.name AS product_name, b.name AS branch_name, u.full_name AS by_name, o.order_no
           FROM inventory_movements m JOIN products p ON p.id = m.product_id JOIN branches b ON b.id = m.branch_id
           LEFT JOIN users u ON u.id = m.created_by LEFT JOIN orders o ON o.id = m.order_id
          WHERE 1 = 1 $scope ORDER BY m.created_at DESC, m.id DESC LIMIT 60"
    );
    $mv->execute($p);
    json_response([
        'items' => $items,
        'movements' => array_map(static fn ($m) => [
            'id' => (int) $m['id'], 'branch_name' => $m['branch_name'], 'product_name' => $m['product_name'],
            'change_qty' => (int) $m['change_qty'], 'reason' => $m['reason'], 'order_no' => $m['order_no'],
            'order_id' => $m['order_id'] === null ? null : (int) $m['order_id'],
            'note' => $m['note'], 'by' => $m['by_name'], 'created_at' => $m['created_at'],
        ], $mv->fetchAll()),
    ]);
}

function route_inventory_adjust(): void
{
    $user = require_staff();
    $body = json_body();
    $branchId = int_field($body, 'branch_id');
    $productId = int_field($body, 'product_id');
    $qty = int_field($body, 'qty', 0);
    $reason = str_field($body, 'reason');
    if (!$branchId || !$productId) {
        throw new HttpError(422, 'Choose the branch and product.');
    }
    assert_branch_access($user, $branchId);
    if (!in_array($reason, ['restock', 'damaged', 'correction'], true)) {
        throw new HttpError(422, 'Choose a reason.', ['reason' => 'Choose a reason.']);
    }
    if ($qty === 0 || abs($qty) > 10000) {
        throw new HttpError(422, 'Enter a quantity.', ['qty' => 'Enter a quantity.']);
    }
    $delta = $reason === 'restock' ? abs($qty) : ($reason === 'damaged' ? -abs($qty) : $qty);
    tx(static function () use ($branchId, $productId, $delta, $reason, $body, $user) {
        $new = adjust_stock($branchId, $productId, $delta, $reason, null, opt_str($body, 'note'), $user['id']);
        $name = db()->prepare('SELECT name FROM products WHERE id = ?');
        $name->execute([$productId]);
        audit($branchId, $user['id'], 'stock_adjusted', 'product', $productId, null, null,
            $name->fetchColumn() . ': ' . ($delta > 0 ? '+' : '') . $delta . " ($reason) → $new" . (opt_str($body, 'note') ? ' · ' . opt_str($body, 'note') : ''));
    });
    $low = int_field($body, 'low_stock_level');
    if ($low !== null && $low >= 0) {
        db()->prepare('UPDATE branch_inventory SET low_stock_level = ? WHERE branch_id = ? AND product_id = ?')
            ->execute([$low, $branchId, $productId]);
    }
    route_inventory();
}

function route_inventory_settings(): void
{
    $user = require_manager();
    $body = json_body();
    $branchId = int_field($body, 'branch_id');
    $productId = int_field($body, 'product_id');
    $low = int_field($body, 'low_stock_level');
    if (!$branchId || !$productId || $low === null || $low < 0) {
        throw new HttpError(422, 'Enter a valid low-stock level.', ['low_stock_level' => 'Enter a number.']);
    }
    assert_branch_access($user, $branchId);
    db()->prepare('UPDATE branch_inventory SET low_stock_level = ? WHERE branch_id = ? AND product_id = ?')
        ->execute([$low, $branchId, $productId]);
    route_inventory();
}

// ---------------------------------------------------------------- gallon pool

function route_gallons(): void
{
    $user = require_staff();
    $p = [];
    $scope = branch_scope_sql($user, 'b.id', $p, query_int('branch_id'));
    $branches = db()->prepare("SELECT b.id, b.name FROM branches b WHERE b.is_active = 1 $scope ORDER BY b.id");
    $branches->execute($p);

    // Gallons still on trucks: loaded swap gallons of stops not yet recorded on trips that are on the road.
    $onTruck = db()->prepare(
        "SELECT COALESCE(SUM(s.empties_expected), 0) FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE t.branch_id = ? AND t.status = 'on_the_way' AND s.status = 'pending' AND s.stop_type = 'deliver_full'
            AND EXISTS (SELECT 1 FROM gallon_movements g WHERE g.trip_id = t.id AND g.kind = 'load')"
    );
    // Station gallons customers hold without having returned or paid for them.
    $withCustomers = db()->prepare('SELECT COALESCE(SUM(owed_change), 0) FROM gallon_movements WHERE branch_id = ?');
    $needed = db()->prepare(
        "SELECT COALESCE(SUM(s.empties_expected), 0) FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE t.branch_id = ? AND t.status = 'planned' AND s.status = 'pending' AND s.stop_type = 'deliver_full'"
    );
    $pools = [];
    foreach ($branches->fetchAll() as $b) {
        $id = (int) $b['id'];
        $pool = gallon_pool($id);
        $onTruck->execute([$id]);
        $withCustomers->execute([$id]);
        $needed->execute([$id]);
        $pools[] = $pool + [
            'branch_id' => $id,
            'branch_name' => $b['name'],
            'on_trucks' => (int) $onTruck->fetchColumn(),
            'with_customers' => (int) $withCustomers->fetchColumn(),
            'needed_for_planned_trips' => (int) $needed->fetchColumn(),
        ];
    }

    // Movement history: paged, filterable by kind and date.
    $p = [];
    $scope = branch_scope_sql($user, 'g.branch_id', $p, query_int('branch_id'));
    $kind = query_param('kind');
    if (isset(GALLON_KIND_LABELS[$kind])) {
        $scope .= ' AND g.kind = ?';
        $p[] = $kind;
    }
    if ($from = query_date('from')) {
        $scope .= ' AND g.created_at >= ?';
        $p[] = $from . ' 00:00:00';
    }
    if ($to = query_date('to')) {
        $scope .= ' AND g.created_at <= ?';
        $p[] = $to . ' 23:59:59';
    }
    [$page, $per, $offset] = page_params();
    $count = db()->prepare("SELECT COUNT(*) FROM gallon_movements g WHERE 1 = 1 $scope");
    $count->execute($p);
    $total = (int) $count->fetchColumn();
    $mv = db()->prepare(
        "SELECT g.*, b.name AS branch_name, u.full_name AS by_name, o.order_no, t.trip_no, t.trip_date
           FROM gallon_movements g JOIN branches b ON b.id = g.branch_id
           LEFT JOIN users u ON u.id = g.created_by LEFT JOIN orders o ON o.id = g.order_id LEFT JOIN trips t ON t.id = g.trip_id
          WHERE 1 = 1 $scope ORDER BY g.created_at DESC, g.id DESC LIMIT $per OFFSET $offset"
    );
    $mv->execute($p);
    json_response([
        'movements_page' => page_meta($page, $per, $total),
        'pools' => $pools,
        'movements' => array_map(static fn ($m) => [
            'id' => (int) $m['id'],
            'branch_name' => $m['branch_name'],
            'kind' => $m['kind'],
            'kind_label' => GALLON_KIND_LABELS[$m['kind']] ?? $m['kind'],
            'filled_change' => (int) $m['filled_change'],
            'empty_change' => (int) $m['empty_change'],
            'damaged_change' => (int) $m['damaged_change'],
            'owed_change' => (int) $m['owed_change'],
            'order_id' => $m['order_id'] === null ? null : (int) $m['order_id'],
            'order_no' => $m['order_no'],
            'trip_id' => $m['trip_id'] === null ? null : (int) $m['trip_id'],
            'trip_label' => $m['trip_no'] ? 'Trip ' . $m['trip_no'] . ' · ' . date('M j', strtotime($m['trip_date'])) : null,
            'note' => $m['note'],
            'by' => $m['by_name'],
            'created_at' => $m['created_at'],
        ], $mv->fetchAll()),
    ]);
}

/**
 * Staff actions on the pool:
 *   refill   Empty -> Filled          add_new  + Filled (new containers bought)
 *   damaged  Filled/Empty -> Damaged  dispose  - Damaged (thrown away / returned to supplier)
 *   correction  set exact counts after a physical count (note required)
 */
function route_gallons_adjust(): void
{
    $user = require_staff();
    $body = json_body();
    $branchId = int_field($body, 'branch_id');
    if (!$branchId) {
        throw new HttpError(422, 'Choose a branch.');
    }
    assert_branch_access($user, $branchId);
    $action = str_field($body, 'action');
    $note = opt_str($body, 'note');
    $ctx = ['note' => $note, 'by' => $user['id']];

    tx(static function () use ($action, $body, $branchId, $note, $ctx, $user) {
        $before = gallon_pool($branchId, true);
        if ($action === 'correction') {
            if (!$note) {
                throw new HttpError(422, 'Add a note for the correction (e.g. "Physical count, Nov 11").', ['note' => 'Required for corrections.']);
            }
            $pool = gallon_pool($branchId, true);
            $set = [];
            foreach (['filled', 'empty', 'damaged'] as $k) {
                $v = int_field($body, $k);
                if ($v === null || $v < 0 || $v > 100000) {
                    throw new HttpError(422, 'Enter a count of 0 or more.', [$k => 'Enter a count.']);
                }
                $set[$k] = $v - $pool[$k];
            }
            if (!array_filter($set)) {
                throw new HttpError(422, 'The counts are unchanged.');
            }
            $after = move_gallons($branchId, 'correction', $set['filled'], $set['empty'], $set['damaged'], $ctx);
            audit_gallons($branchId, $user['id'], 'correction', $before, $after, $note);
            return;
        }
        $qty = int_field($body, 'qty', 0);
        if ($qty < 1 || $qty > 10000) {
            throw new HttpError(422, 'Enter how many gallons.', ['qty' => 'Enter a quantity.']);
        }
        switch ($action) {
            case 'refill':
                $after = move_gallons($branchId, 'refill', $qty, -$qty, 0, $ctx);
                break;
            case 'add_new':
                $after = move_gallons($branchId, 'add_new', $qty, 0, 0, $ctx);
                break;
            case 'damaged':
                $from = str_field($body, 'from') === 'filled' ? 'filled' : 'empty';
                $after = move_gallons($branchId, 'damaged', $from === 'filled' ? -$qty : 0, $from === 'empty' ? -$qty : 0, $qty,
                    ['note' => trim('From ' . $from . '. ' . ($note ?? ''))] + $ctx);
                break;
            case 'dispose':
                $after = move_gallons($branchId, 'dispose', 0, 0, -$qty, $ctx);
                break;
            default:
                throw new HttpError(422, 'Choose what to do.');
        }
        audit_gallons($branchId, $user['id'], $action, $before, $after, $note, $qty);
    });
    route_gallons();
}

function audit_gallons(int $branchId, int $by, string $action, array $before, array $after, ?string $note, ?int $qty = null): void
{
    audit($branchId, $by, 'gallons_adjusted', 'branch', $branchId, null, null,
        (GALLON_KIND_LABELS[$action] ?? $action) . ($qty ? " · $qty gal" : '')
        . sprintf(' · filled %d→%d, empty %d→%d, damaged %d→%d', $before['filled'], $after['filled'], $before['empty'], $after['empty'], $before['damaged'], $after['damaged'])
        . ($note ? ' · ' . $note : ''));
}

// ---------------------------------------------------------------- reports

function report_range(): array
{
    $from = query_date('from', date('Y-m-01'));
    $to = query_date('to', date('Y-m-d'));
    if ($from > $to) {
        [$from, $to] = [$to, $from];
    }
    return [$from, $to];
}

function route_reports(): void
{
    $user = require_manager();
    [$from, $to] = report_range();
    $branch = query_int('branch_id');
    $range = [$from . ' 00:00:00', $to . ' 23:59:59'];

    $run = static function (string $sql, string $col) use ($user, $branch, $range) {
        $p = $range;
        $scope = branch_scope_sql($user, $col, $p, $branch);
        $stmt = db()->prepare(str_replace('{scope}', $scope, $sql));
        $stmt->execute($p);
        return $stmt->fetchAll();
    };

    $totals = $run(
        "SELECT COUNT(*) AS orders,
                COALESCE(SUM(o.total), 0) AS sales,
                COALESCE(SUM(o.delivery_fee), 0) AS delivery_fees,
                COALESCE(SUM(CASE WHEN o.payment_status = 'paid' THEN o.total END), 0) AS collected,
                COUNT(DISTINCT o.customer_id) AS customers,
                COALESCE(AVG(o.total), 0) AS avg_order
           FROM orders o WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? {scope}", 'o.branch_id')[0];
    $cancelled = $run("SELECT COUNT(*) AS n FROM orders o WHERE o.status = 'cancelled' AND o.created_at BETWEEN ? AND ? {scope}", 'o.branch_id')[0]['n'];

    $daily = $run(
        "SELECT DATE(o.created_at) AS d, COUNT(*) AS orders, SUM(o.total) AS sales
           FROM orders o WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? {scope}
          GROUP BY DATE(o.created_at) ORDER BY d", 'o.branch_id');
    $byProduct = $run(
        "SELECT oi.product_name, SUM(oi.qty) AS qty, SUM(oi.line_total) AS sales
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? {scope}
          GROUP BY oi.product_name ORDER BY qty DESC", 'o.branch_id');
    $bySource = $run(
        "SELECT o.source AS k, COUNT(*) AS orders, SUM(o.total) AS sales FROM orders o
          WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? {scope} GROUP BY o.source", 'o.branch_id');
    $byPayment = $run(
        "SELECT o.payment_method AS k, COUNT(*) AS orders, SUM(o.total) AS sales FROM orders o
          WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? {scope} GROUP BY o.payment_method", 'o.branch_id');
    $byBranch = $run(
        "SELECT b.name AS k, COUNT(o.id) AS orders, COALESCE(SUM(o.total), 0) AS sales
           FROM orders o JOIN branches b ON b.id = o.branch_id
          WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? {scope} GROUP BY b.id ORDER BY sales DESC", 'o.branch_id');
    $stops = $run(
        "SELECT COUNT(CASE WHEN s.status = 'done' THEN 1 END) AS done,
                COUNT(CASE WHEN s.status = 'failed' THEN 1 END) AS failed,
                COALESCE(SUM(CASE WHEN s.status = 'done' AND s.stop_type = 'deliver_full' THEN s.qty END), 0) AS gallons_delivered,
                COALESCE(SUM(CASE WHEN s.status = 'done' THEN s.empties_collected END), 0) AS empties_collected
           FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE s.done_at BETWEEN ? AND ? {scope}", 't.branch_id')[0];
    $failReasons = $run(
        "SELECT s.failed_reason AS k, COUNT(*) AS n FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE s.status = 'failed' AND s.done_at BETWEEN ? AND ? {scope} GROUP BY s.failed_reason", 't.branch_id');
    $remit = $run(
        "SELECT COUNT(*) AS trips, COALESCE(SUM(r.expected_amount), 0) AS expected, COALESCE(SUM(r.received_amount), 0) AS received,
                COUNT(CASE WHEN r.difference < 0 THEN 1 END) AS short_trips,
                COUNT(CASE WHEN r.status = 'discrepancy' THEN 1 END) AS open_discrepancies,
                COUNT(CASE WHEN r.status = 'verified' THEN 1 END) AS verified
           FROM remittances r JOIN trips t ON t.id = r.trip_id WHERE r.received_at BETWEEN ? AND ? {scope}", 't.branch_id')[0];
    $charges = $run(
        "SELECT c.kind AS k, COALESCE(SUM(c.qty), 0) AS qty, COALESCE(SUM(c.amount), 0) AS amount
           FROM order_charges c JOIN orders o ON o.id = c.order_id
          WHERE c.created_at BETWEEN ? AND ? {scope} GROUP BY c.kind", 'o.branch_id');
    $express = $run(
        "SELECT COUNT(*) AS n, COALESCE(SUM(o.express_fee), 0) AS fees FROM orders o
          WHERE o.is_express = 1 AND o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? {scope}", 'o.branch_id')[0];
    $rating = $run(
        "SELECT COUNT(*) AS n, COALESCE(AVG(f.rating), 0) AS avg FROM feedback f JOIN orders o ON o.id = f.order_id
          WHERE f.created_at BETWEEN ? AND ? {scope}", 'o.branch_id')[0];
    $topCustomers = $run(
        "SELECT u.full_name, u.phone, COUNT(*) AS orders, SUM(o.total) AS sales
           FROM orders o JOIN users u ON u.id = o.customer_id
          WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? {scope}
          GROUP BY u.id ORDER BY sales DESC LIMIT 5", 'o.branch_id');

    $kv = static fn ($rows) => array_map(static fn ($r) => [
        'key' => $r['k'], 'orders' => (int) $r['orders'], 'sales' => money($r['sales']),
    ], $rows);
    $done = (int) $stops['done'];
    $failed = (int) $stops['failed'];

    json_response([
        'from' => $from,
        'to' => $to,
        'totals' => [
            'orders' => (int) $totals['orders'],
            'sales' => money($totals['sales']),
            'delivery_fees' => money($totals['delivery_fees']),
            'collected' => money($totals['collected']),
            'customers' => (int) $totals['customers'],
            'avg_order' => money($totals['avg_order']),
            'cancelled' => (int) $cancelled,
        ],
        'daily' => array_map(static fn ($r) => ['date' => $r['d'], 'orders' => (int) $r['orders'], 'sales' => money($r['sales'])], $daily),
        'by_product' => array_map(static fn ($r) => ['key' => $r['product_name'], 'qty' => (int) $r['qty'], 'sales' => money($r['sales'])], $byProduct),
        'by_source' => $kv($bySource),
        'by_payment' => $kv($byPayment),
        'by_branch' => $kv($byBranch),
        'delivery' => [
            'stops_done' => $done,
            'stops_failed' => $failed,
            'success_rate' => $done + $failed > 0 ? round($done / ($done + $failed) * 100, 1) : null,
            'gallons_delivered' => (int) $stops['gallons_delivered'],
            'empties_collected' => (int) $stops['empties_collected'],
            'fail_reasons' => array_map(static fn ($r) => ['key' => $r['k'], 'count' => (int) $r['n']], $failReasons),
        ],
        'remittance' => [
            'trips' => (int) $remit['trips'],
            'expected' => money($remit['expected']),
            'received' => money($remit['received']),
            'difference' => money($remit['received'] - $remit['expected']),
            'short_trips' => (int) $remit['short_trips'],
            'open_discrepancies' => (int) $remit['open_discrepancies'],
            'verified' => (int) $remit['verified'],
        ],
        'charges' => array_map(static fn ($r) => [
            'key' => $r['k'], 'label' => CHARGE_LABELS[$r['k']], 'qty' => (int) $r['qty'], 'amount' => money($r['amount']),
        ], $charges),
        'express' => ['orders' => (int) $express['n'], 'fees' => money($express['fees'])],
        'rating' => ['count' => (int) $rating['n'], 'average' => round((float) $rating['avg'], 2)],
        'top_customers' => array_map(static fn ($r) => [
            'full_name' => $r['full_name'], 'phone' => $r['phone'], 'orders' => (int) $r['orders'], 'sales' => money($r['sales']),
        ], $topCustomers),
    ]);
}

/** GET /api/admin/reports/export — CSV of orders in range (opens in Excel). */
/**
 * Owner's business overview: the chosen period (7, 30 or 90 days ending today) compared with the
 * same number of days just before it, per branch, plus each branch's daily sales for the trend chart.
 */
function route_owner_overview(): void
{
    require_role('owner');
    $days = query_int('days');
    $days = in_array($days, [7, 30, 90], true) ? $days : 30;
    $to = date('Y-m-d');
    $from = date('Y-m-d', strtotime('-' . ($days - 1) . ' day'));
    $prevFrom = date('Y-m-d', strtotime('-' . (2 * $days - 1) . ' day'));
    $prevTo = date('Y-m-d', strtotime("-$days day"));
    $cur = [$from . ' 00:00:00', $to . ' 23:59:59'];
    $prev = [$prevFrom . ' 00:00:00', $prevTo . ' 23:59:59'];

    $all = static function (string $sql, array $p = []): array {
        $stmt = db()->prepare($sql);
        $stmt->execute($p);
        return $stmt->fetchAll();
    };
    $byBranch = static function (array $rows): array {
        $out = [];
        foreach ($rows as $r) {
            $out[(int) $r['branch_id']] = $r;
        }
        return $out;
    };

    $salesSql = "SELECT o.branch_id, COUNT(*) AS orders, COALESCE(SUM(o.total), 0) AS sales
                   FROM orders o WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? GROUP BY o.branch_id";
    $sales = $byBranch($all($salesSql, $cur));
    $prevSales = $byBranch($all($salesSql, $prev));
    $stops = $byBranch($all(
        "SELECT t.branch_id, COUNT(CASE WHEN s.status = 'done' THEN 1 END) AS done,
                COUNT(CASE WHEN s.status = 'failed' THEN 1 END) AS failed,
                COALESCE(SUM(CASE WHEN s.status = 'done' AND s.stop_type = 'deliver_full' THEN s.qty END), 0) AS gallons
           FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE s.done_at BETWEEN ? AND ? GROUP BY t.branch_id", $cur));
    $ratings = $byBranch($all(
        "SELECT o.branch_id, COUNT(*) AS n, AVG(f.rating) AS avg FROM feedback f JOIN orders o ON o.id = f.order_id
          WHERE f.created_at BETWEEN ? AND ? GROUP BY o.branch_id", $cur));
    // Things waiting on someone right now (not tied to the period).
    $open = $byBranch($all(
        "SELECT o.branch_id,
                COUNT(CASE WHEN o.status = 'pending' THEN 1 END) AS pending,
                COUNT(CASE WHEN o.payment_status = 'for_verification' AND o.status <> 'cancelled' THEN 1 END) AS to_verify
           FROM orders o GROUP BY o.branch_id"));
    $remit = $byBranch($all(
        "SELECT t.branch_id, COUNT(*) AS n FROM remittances r JOIN trips t ON t.id = r.trip_id
          WHERE r.status IN ('received','discrepancy') GROUP BY t.branch_id"));
    $gallons = $byBranch($all('SELECT branch_id, filled, empty, damaged FROM branch_gallons'));

    $daily = [];
    foreach ($all(
        "SELECT o.branch_id, DATE(o.created_at) AS d, SUM(o.total) AS sales FROM orders o
          WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ? GROUP BY o.branch_id, DATE(o.created_at)", $cur) as $r) {
        $daily[(int) $r['branch_id']][$r['d']] = money($r['sales']);
    }
    $dates = [];
    for ($i = $days - 1; $i >= 0; $i--) {
        $dates[] = date('Y-m-d', strtotime("-$i day"));
    }

    // Active branches, plus any closed branch that still sold something in the period.
    $branches = [];
    foreach ($all('SELECT id, name, is_active FROM branches ORDER BY id') as $b) {
        $id = (int) $b['id'];
        if (!(int) $b['is_active'] && !isset($sales[$id])) {
            continue;
        }
        $done = (int) ($stops[$id]['done'] ?? 0);
        $failed = (int) ($stops[$id]['failed'] ?? 0);
        $branches[] = [
            'id' => $id,
            'name' => $b['name'],
            'is_active' => (bool) (int) $b['is_active'],
            'sales' => money($sales[$id]['sales'] ?? 0),
            'orders' => (int) ($sales[$id]['orders'] ?? 0),
            'prev_sales' => money($prevSales[$id]['sales'] ?? 0),
            'prev_orders' => (int) ($prevSales[$id]['orders'] ?? 0),
            'stops_done' => $done,
            'stops_failed' => $failed,
            'success_rate' => $done + $failed ? (int) round($done * 100 / ($done + $failed)) : null,
            'gallons_delivered' => (int) ($stops[$id]['gallons'] ?? 0),
            'rating_avg' => isset($ratings[$id]) ? round((float) $ratings[$id]['avg'], 1) : null,
            'rating_count' => (int) ($ratings[$id]['n'] ?? 0),
            'pending' => (int) ($open[$id]['pending'] ?? 0),
            'to_verify' => (int) ($open[$id]['to_verify'] ?? 0),
            'remittances_to_verify' => (int) ($remit[$id]['n'] ?? 0),
            'gallons' => [
                'filled' => (int) ($gallons[$id]['filled'] ?? 0),
                'empty' => (int) ($gallons[$id]['empty'] ?? 0),
                'damaged' => (int) ($gallons[$id]['damaged'] ?? 0),
            ],
            'daily' => array_map(static fn ($d) => $daily[$id][$d] ?? 0.0, $dates),
        ];
    }

    $newCustomers = $all(
        "SELECT COUNT(*) AS n FROM (SELECT o.customer_id, MIN(o.created_at) AS first_at FROM orders o
          WHERE o.customer_id IS NOT NULL AND o.status <> 'cancelled' GROUP BY o.customer_id) f
          WHERE f.first_at BETWEEN ? AND ?", $cur)[0]['n'];
    $activeCustomers = $all(
        "SELECT COUNT(DISTINCT o.customer_id) AS n FROM orders o
          WHERE o.customer_id IS NOT NULL AND o.status <> 'cancelled' AND o.created_at BETWEEN ? AND ?", $cur)[0]['n'];

    json_response([
        'days' => $days,
        'from' => $from,
        'to' => $to,
        'prev_from' => $prevFrom,
        'prev_to' => $prevTo,
        'dates' => $dates,
        'customers' => ['new' => (int) $newCustomers, 'active' => (int) $activeCustomers],
        'branches' => $branches,
    ]);
}

function route_reports_export(): void
{
    $user = require_manager();
    [$from, $to] = report_range();
    $p = [$from . ' 00:00:00', $to . ' 23:59:59'];
    $scope = branch_scope_sql($user, 'o.branch_id', $p, query_int('branch_id'));
    $stmt = db()->prepare(
        'SELECT o.order_no, o.created_at, b.name AS branch, COALESCE(u.full_name, o.customer_name) AS customer, u.phone,
                o.source, o.fulfillment, o.status, ' . items_text_sql() . ', o.subtotal, o.delivery_fee, o.express_fee, o.charges_total, o.total,
                o.payment_method, o.payment_status, o.gcash_ref_no, o.completed_at
           FROM orders o JOIN branches b ON b.id = o.branch_id LEFT JOIN users u ON u.id = o.customer_id
          WHERE o.created_at BETWEEN ? AND ? ' . $scope . ' ORDER BY o.created_at'
    );
    $stmt->execute($p);

    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="aquafresh-orders-' . $from . '-to-' . $to . '.csv"');
    $out = fopen('php://output', 'w');
    fwrite($out, "\xEF\xBB\xBF"); // UTF-8 BOM so Excel shows ₱ and ñ correctly
    fputcsv($out, ['Order no', 'Date', 'Branch', 'Customer', 'Phone', 'Source', 'Fulfillment', 'Status', 'Items', 'Gallons',
        'Subtotal', 'Delivery fee', 'Express fee', 'Charges', 'Total', 'Payment', 'Payment status', 'GCash ref', 'Completed at']);
    foreach ($stmt->fetchAll() as $r) {
        // Spaced like "0917 123 4567" so spreadsheet apps keep the leading 0 instead of reading a number.
        $phone = $r['phone'] ? preg_replace('/^(\d{4})(\d{3})(\d{4})$/', '$1 $2 $3', $r['phone']) : null;
        fputcsv($out, [$r['order_no'], $r['created_at'], $r['branch'], $r['customer'], $phone, $r['source'],
            $r['fulfillment'], ORDER_STATUS_LABELS[$r['status']], $r['items_text'], $r['gallons'], $r['subtotal'],
            $r['delivery_fee'], $r['express_fee'], $r['charges_total'], $r['total'], PAYMENT_LABELS[$r['payment_method']], $r['payment_status'], $r['gcash_ref_no'],
            $r['completed_at']]);
    }
    fclose($out);
}

function route_feedback_list(): void
{
    $user = require_staff();
    $p = [];
    $scope = branch_scope_sql($user, 'o.branch_id', $p, query_int('branch_id'));
    $rating = query_int('rating');
    if ($rating !== null && $rating >= 1 && $rating <= 5) {
        $scope .= ' AND f.rating = ?';
        $p[] = $rating;
    }
    $stats = db()->prepare("SELECT COUNT(*), COALESCE(AVG(f.rating), 0) FROM feedback f JOIN orders o ON o.id = f.order_id WHERE 1 = 1 $scope");
    $stats->execute($p);
    [$total, $avg] = $stats->fetch(PDO::FETCH_NUM);
    [$page, $per, $offset] = page_params(25);
    $stmt = db()->prepare(
        "SELECT f.*, o.order_no, o.id AS oid, b.name AS branch_name, u.full_name
           FROM feedback f JOIN orders o ON o.id = f.order_id JOIN branches b ON b.id = o.branch_id
           JOIN users u ON u.id = f.customer_id
          WHERE 1 = 1 $scope ORDER BY f.created_at DESC, f.id DESC LIMIT $per OFFSET $offset"
    );
    $stmt->execute($p);
    json_response(['average' => round((float) $avg, 2), 'feedback' => array_map(static fn ($f) => [
        'order_id' => (int) $f['oid'], 'order_no' => $f['order_no'], 'branch_name' => $f['branch_name'],
        'customer_name' => $f['full_name'], 'rating' => (int) $f['rating'], 'comment' => $f['comment'],
        'created_at' => $f['created_at'],
    ], $stmt->fetchAll())] + page_meta($page, $per, (int) $total));
}
