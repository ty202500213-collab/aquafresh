<?php
// Public catalogue data (products, branches) and protected file downloads.

function product_payload(array $p): array
{
    return [
        'id' => (int) $p['id'],
        'name' => $p['name'],
        'description' => $p['description'],
        'price' => (float) $p['price'],
        'delivery_fee_per_unit' => (float) $p['delivery_fee_per_unit'],
        'needs_empty_return' => (bool) $p['needs_empty_return'],
        'tracks_stock' => (bool) $p['tracks_stock'],
        'sort_order' => (int) $p['sort_order'],
        'is_active' => (bool) $p['is_active'],
    ];
}

function branch_payload(array $b): array
{
    return [
        'id' => (int) $b['id'],
        'name' => $b['name'],
        'street_address' => $b['street_address'],
        'barangay' => $b['barangay'],
        'city' => $b['city'],
        'province' => $b['province'],
        'address' => "{$b['street_address']}, {$b['barangay']}, {$b['city']}, {$b['province']}",
        'lat' => (float) $b['lat'],
        'lng' => (float) $b['lng'],
        'contact_number' => $b['contact_number'],
        'gcash_name' => $b['gcash_name'],
        'gcash_number' => $b['gcash_number'],
        'delivery_radius_km' => (float) $b['delivery_radius_km'],
        'order_cutoff_time' => substr($b['order_cutoff_time'], 0, 5),
        'first_trip_time' => substr($b['first_trip_time'], 0, 5),
        'open_time' => substr($b['open_time'], 0, 5),
        'close_time' => substr($b['close_time'], 0, 5),
        'dispatch_min_gallons' => (int) $b['dispatch_min_gallons'],
        'dispatch_cutoff_time' => substr($b['dispatch_cutoff_time'], 0, 5),
        'dispatch_max_wait_hours' => (int) $b['dispatch_max_wait_hours'],
        'express_fee' => (float) $b['express_fee'],
        'damage_penalty' => (float) $b['damage_penalty'],
        'gallon_charge' => (float) $b['gallon_charge'],
        'is_active' => (bool) $b['is_active'],
    ];
}

function route_products(): void
{
    $rows = db()->query('SELECT * FROM products WHERE is_active = 1 ORDER BY sort_order, id')->fetchAll();
    $stock = [];
    foreach (db()->query('SELECT branch_id, product_id, stock_qty FROM branch_inventory')->fetchAll() as $s) {
        $stock[(int) $s['product_id']][(int) $s['branch_id']] = (int) $s['stock_qty'];
    }
    json_response(['products' => array_map(static function ($p) use ($stock) {
        $out = product_payload($p);
        $out['stock_by_branch'] = $p['tracks_stock'] ? (object) ($stock[(int) $p['id']] ?? []) : null;
        return $out;
    }, $rows)]);
}

function route_branches(): void
{
    $rows = db()->query('SELECT * FROM branches WHERE is_active = 1 ORDER BY id')->fetchAll();
    json_response(['branches' => array_map('branch_payload', $rows)]);
}

/**
 * GET /api/uploads/{name} — GCash screenshots, proof / damage photos and job-application files.
 * Order files follow the order: its customer, the owner, the managers of its branch, and the crew of
 * a trip it was on (authorize_order_view). Application files (IDs, clearances) are limited to the
 * applicant, the owner and the managers of the branch applied to. A file that belongs to nothing is
 * not served. The random file name is never treated as permission.
 */
function route_upload(string $name): void
{
    $user = require_login();
    if (!preg_match('/^[a-z]+-\d{8}-[a-f0-9]{16}\.(jpg|png|webp|heic|pdf)$/', $name)) {
        throw new HttpError(404, 'File not found.');
    }
    $app = db()->prepare(
        'SELECT a.user_id, a.branch_id FROM staff_application_files f JOIN staff_applications a ON a.id = f.application_id WHERE f.file_name = ?'
    );
    $app->execute([$name]);
    if ($a = $app->fetch()) {
        $ok = (int) $a['user_id'] === $user['id'] || is_owner($user)
            || ($user['role'] === 'branch_manager' && in_array((int) $a['branch_id'], staff_branch_ids($user) ?? [], true));
        if (!$ok) {
            throw new HttpError(404, 'File not found.');
        }
    } else {
        $stmt = db()->prepare(
            'SELECT id FROM orders WHERE gcash_screenshot = ?
             UNION SELECT order_id FROM trip_stops WHERE proof_photo = ? OR damage_photo = ?
             LIMIT 1'
        );
        $stmt->execute([$name, $name, $name]);
        $orderId = $stmt->fetchColumn();
        if (!$orderId) {
            throw new HttpError(404, 'File not found.');
        }
        try {
            authorize_order_view($user, (int) $orderId);
        } catch (HttpError $e) {
            throw new HttpError(404, 'File not found.'); // same answer as a missing file
        }
    }
    $path = upload_dir() . '/' . $name;
    if (!is_file($path)) {
        throw new HttpError(404, 'File not found.');
    }
    $types = ['jpg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'heic' => 'image/heic', 'pdf' => 'application/pdf'];
    header('Content-Type: ' . $types[pathinfo($name, PATHINFO_EXTENSION)]);
    header('Content-Length: ' . filesize($path));
    header('Cache-Control: private, max-age=86400');
    readfile($path);
}
