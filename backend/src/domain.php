<?php
// Business rules shared by customer, admin and driver routes:
// pricing, nearest branch, cutoff rule, stock, order status changes, notifications, uploads.

const ORDER_STATUS_LABELS = [
    'pending' => 'Pending',
    'scheduled' => 'Scheduled',
    'collected' => 'Empties collected',
    'refilling' => 'Refilling',
    'ready_for_pickup' => 'Ready for pick-up',
    'out_for_delivery' => 'Out for delivery',
    'delivered' => 'Delivered',
    'completed' => 'Completed',
    'cancelled' => 'Cancelled',
];

const PAYMENT_LABELS = ['cash' => 'Cash', 'cod' => 'Cash on delivery', 'gcash' => 'GCash'];

function haversine_km(float $lat1, float $lng1, float $lat2, float $lng2): float
{
    $r = 6371.0;
    $dLat = deg2rad($lat2 - $lat1);
    $dLng = deg2rad($lng2 - $lng1);
    $a = sin($dLat / 2) ** 2 + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLng / 2) ** 2;
    return $r * 2 * atan2(sqrt($a), sqrt(1 - $a));
}

function load_branch(int $id, bool $activeOnly = true): array
{
    $stmt = db()->prepare('SELECT * FROM branches WHERE id = ?' . ($activeOnly ? ' AND is_active = 1' : ''));
    $stmt->execute([$id]);
    $b = $stmt->fetch();
    if (!$b) {
        throw new HttpError(404, 'Branch not found.');
    }
    return $b;
}

/** Nearest active branch to a point: [branch row, km]; branch is null when none are active. */
function nearest_branch(float $lat, float $lng): array
{
    $best = null;
    $bestKm = INF;
    foreach (db()->query('SELECT * FROM branches WHERE is_active = 1')->fetchAll() as $b) {
        $km = haversine_km($lat, $lng, (float) $b['lat'], (float) $b['lng']);
        if ($km < $bestKm) {
            $best = $b;
            $bestKm = $km;
        }
    }
    return [$best, $best ? round($bestKm, 2) : null];
}

/** Pick-up orders are for today if the branch is still open, otherwise tomorrow. */
function pickup_schedule(array $branch, ?DateTimeImmutable $now = null): array
{
    $now = $now ?? new DateTimeImmutable('now');
    $close = $branch['close_time'];
    $open = $now->format('H:i:s') < $close;
    return [
        ($open ? $now : $now->modify('+1 day'))->format('Y-m-d'),
        $open
            ? 'Ready for pick-up today before ' . fmt_time($close) . '.'
            : 'Branch is closed for today. Pick up tomorrow from ' . fmt_time($branch['open_time']) . '.',
    ];
}

function fmt_time(string $t): string
{
    return date('g:i A', strtotime($t));
}

/** "today 2:00 PM", "tomorrow 4:00 AM" or "Fri, Nov 14 2:00 PM". */
function fmt_when(DateTimeImmutable $t, ?DateTimeImmutable $now = null): string
{
    $now = $now ?? new DateTimeImmutable('now');
    $d = $t->format('Y-m-d');
    $day = $d === $now->format('Y-m-d') ? 'today' : ($d === $now->modify('+1 day')->format('Y-m-d') ? 'tomorrow' : $t->format('D, M j'));
    return $day . ' ' . $t->format('g:i A');
}

// ---------------------------------------------------------------- dispatch queue
// Delivery orders wait in a queue per area (barangay). A truck goes out for an area when its queue
// reaches the branch minimum (e.g. 60 gallons), at the daily dispatch cutoff, or when the oldest order
// has waited the maximum hours — whichever comes first. Express orders skip the wait.

/** Moves a moment that falls outside opening hours to the next opening time. */
function clamp_to_open_hours(array $branch, DateTimeImmutable $t): DateTimeImmutable
{
    $day = $t->format('Y-m-d');
    $open = new DateTimeImmutable($day . ' ' . $branch['open_time']);
    $close = new DateTimeImmutable($day . ' ' . $branch['close_time']);
    if ($t < $open) {
        return $open;
    }
    if ($t > $close) {
        return $open->modify('+1 day');
    }
    return $t;
}

/**
 * Latest moment a batch whose oldest order arrived at $since must leave.
 * Returns [deadline, reason] where reason is 'cutoff' or 'max_wait'.
 */
function dispatch_deadline(array $branch, DateTimeImmutable $since): array
{
    $cutoff = new DateTimeImmutable($since->format('Y-m-d') . ' ' . $branch['dispatch_cutoff_time']);
    if ($cutoff < $since) {
        $cutoff = $cutoff->modify('+1 day');
    }
    $cutoff = clamp_to_open_hours($branch, $cutoff);
    $hours = (int) $branch['dispatch_max_wait_hours'];
    if ($hours > 0) {
        // The wait clock only runs while the branch is open.
        $wait = clamp_to_open_hours($branch, clamp_to_open_hours($branch, $since)->modify("+$hours hours"));
        if ($wait < $cutoff) {
            return [$wait, 'max_wait'];
        }
    }
    return [$cutoff, 'cutoff'];
}

/** Queue key for an address: the same barangay in the same city is one batch. */
function area_key(?string $barangay, ?string $city): string
{
    return mb_strtolower(trim((string) $barangay) . '|' . trim((string) $city));
}

/**
 * A GCash order goes out only after the branch has verified the payment; cash orders are paid at the door.
 * SQL version for an orders alias, and the same check for a loaded order row.
 */
function payment_ready_sql(string $alias = 'o'): string
{
    return "($alias.payment_method <> 'gcash' OR $alias.payment_status = 'paid')";
}

function payment_ready(array $o): bool
{
    return $o['payment_method'] !== 'gcash' || $o['payment_status'] === 'paid';
}

/**
 * Delivery orders at a branch that are waiting for a trip, grouped by area, with each batch's status.
 * Each group: area, gallons, orders, oldest_at, deadline, ready, ready_reason (express|full|cutoff|max_wait|null).
 */
function dispatch_queue(array $branch, ?DateTimeImmutable $now = null): array
{
    $now = $now ?? new DateTimeImmutable('now');
    $stmt = db()->prepare(
        "SELECT o.*, u.full_name AS customer_full_name, u.phone AS customer_phone,
                a.street_house, a.barangay, a.city, a.province, a.lat, a.lng, " . items_text_sql() . "
           FROM orders o
           LEFT JOIN users u ON u.id = o.customer_id
           LEFT JOIN addresses a ON a.id = o.address_id
          WHERE o.branch_id = ? AND o.fulfillment = 'delivery' AND o.status IN ('pending','collected','refilling')
            AND " . payment_ready_sql() . "
            AND NOT EXISTS (SELECT 1 FROM trip_stops s JOIN trips t ON t.id = s.trip_id
                             WHERE s.order_id = o.id AND s.status = 'pending' AND t.status IN ('planned','on_the_way'))
          ORDER BY o.created_at"
    );
    $stmt->execute([$branch['id']]);
    $min = max(1, (int) $branch['dispatch_min_gallons']);
    $groups = [];
    foreach ($stmt->fetchAll() as $o) {
        $key = area_key($o['barangay'], $o['city']);
        if (!isset($groups[$key])) {
            $groups[$key] = [
                'key' => $key,
                'area' => $o['barangay'] ? $o['barangay'] . ($o['city'] ? ', ' . $o['city'] : '') : 'No address',
                'barangay' => $o['barangay'],
                'gallons' => 0,
                'express' => 0,
                'oldest_at' => $o['created_at'],
                'orders' => [],
            ];
        }
        $row = order_summary($o);
        $row['address'] = format_address($o);
        $row['lat'] = $o['lat'] === null ? null : (float) $o['lat'];
        $row['lng'] = $o['lng'] === null ? null : (float) $o['lng'];
        $groups[$key]['orders'][] = $row;
        $groups[$key]['gallons'] += (int) $o['gallons'];
        $groups[$key]['express'] += (int) $o['is_express'];
    }
    $out = [];
    foreach ($groups as $g) {
        [$deadline, $why] = dispatch_deadline($branch, new DateTimeImmutable($g['oldest_at']));
        $reason = $g['express'] > 0 ? 'express' : ($g['gallons'] >= $min ? 'full' : ($now >= $deadline ? $why : null));
        $out[] = $g + [
            'min_gallons' => $min,
            'deadline' => $deadline->format('Y-m-d H:i:s'),
            'deadline_reason' => $why,
            'ready' => $reason !== null,
            'ready_reason' => $reason,
        ];
    }
    // Ready batches first, then the ones that must leave soonest.
    usort($out, static fn ($a, $b) => [$b['ready'], $a['deadline']] <=> [$a['ready'], $b['deadline']]);
    return $out;
}

/**
 * When a new delivery order is expected to go out. Used at checkout (before the order exists).
 * Returns [preferred_date, note, eta] where eta = {leaves_by, ready, batch_gallons, min_gallons, area}.
 */
function delivery_schedule(array $branch, ?array $address, int $gallons, bool $express, ?DateTimeImmutable $now = null): array
{
    $now = $now ?? new DateTimeImmutable('now');
    $min = max(1, (int) $branch['dispatch_min_gallons']);
    $key = $address ? area_key($address['barangay'], $address['city']) : '';
    $group = null;
    foreach (dispatch_queue($branch, $now) as $g) {
        if ($g['key'] === $key) {
            $group = $g;
        }
    }
    $area = $address['barangay'] ?? 'your area';
    $batch = ($group['gallons'] ?? 0) + $gallons;
    if ($express) {
        $leaves = clamp_to_open_hours($branch, $now);
        $ready = true;
        $note = 'Express: the truck goes out for you without waiting for a full load'
            . ($leaves > $now ? ', from ' . fmt_when($leaves, $now) : '') . '.';
    } else {
        [$deadline] = $group ? [new DateTimeImmutable($group['deadline'])] : dispatch_deadline($branch, $now);
        $ready = $batch >= $min || ($group['ready'] ?? false);
        $leaves = $ready ? clamp_to_open_hours($branch, $now) : $deadline;
        $note = $ready
            ? "Your area's batch is full ($batch gallons), so the truck goes out as soon as the crew loads up."
            : sprintf('The truck for %s leaves when %d gallons are queued (%d with yours) or by %s, whichever comes first.',
                $area, $min, $batch, fmt_when($deadline, $now));
    }
    return [$leaves->format('Y-m-d'), $note, [
        'leaves_by' => $leaves->format('Y-m-d H:i:s'),
        'ready' => $ready,
        'batch_gallons' => $batch,
        'min_gallons' => $min,
        'area' => $area,
    ]];
}

/** Estimated delivery for an existing order (customer tracking), or null when it doesn't apply. */
function order_eta(array $o): ?array
{
    if ($o['fulfillment'] !== 'delivery' || !in_array($o['status'], ['pending', 'collected', 'refilling', 'scheduled', 'out_for_delivery'], true)) {
        return null;
    }
    if ($o['status'] === 'out_for_delivery') {
        return ['status' => 'on_the_way', 'leaves_by' => null, 'text' => 'Your water is on the way.'];
    }
    $trip = db()->prepare(
        "SELECT t.trip_date, t.departure_time, t.status FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE s.order_id = ? AND s.status = 'pending' AND t.status IN ('planned','on_the_way') LIMIT 1"
    );
    $trip->execute([$o['id']]);
    if ($t = $trip->fetch()) {
        $at = new DateTimeImmutable($t['trip_date'] . ' ' . ($t['departure_time'] ?: '00:00:00'));
        return ['status' => 'trip', 'leaves_by' => $t['departure_time'] ? $at->format('Y-m-d H:i:s') : null,
            'text' => $t['departure_time'] ? 'Your truck leaves the station ' . fmt_when($at) . '.' : 'You are on the ' . $at->format('D, M j') . ' trip.'];
    }
    if (!payment_ready($o)) {
        return ['status' => 'queued', 'leaves_by' => null,
            'text' => 'Your order joins the delivery queue once the branch verifies your GCash payment.'];
    }
    $branch = load_branch((int) $o['branch_id'], false);
    $a = db()->prepare('SELECT barangay, city FROM addresses WHERE id = ?');
    $a->execute([$o['address_id']]);
    $addr = $a->fetch() ?: ['barangay' => null, 'city' => null];
    foreach (dispatch_queue($branch) as $g) {
        if ($g['key'] !== area_key($addr['barangay'], $addr['city'])) {
            continue;
        }
        if ($g['ready']) {
            return ['status' => 'ready', 'leaves_by' => null, 'batch_gallons' => $g['gallons'], 'min_gallons' => $g['min_gallons'],
                'text' => (int) $o['is_express'] ? 'Express order: the branch is assigning a truck now.' : 'Your area\'s batch is ready. The branch is assigning a truck now.'];
        }
        $deadline = new DateTimeImmutable($g['deadline']);
        return ['status' => 'queued', 'leaves_by' => $g['deadline'], 'batch_gallons' => $g['gallons'], 'min_gallons' => $g['min_gallons'],
            'text' => sprintf('Waiting for the %s batch: %d of %d gallons. The truck leaves by %s, or sooner when the batch fills up.',
                $g['area'], $g['gallons'], $g['min_gallons'], fmt_when($deadline))];
    }
    return null;
}

/** Tells the branch when a new order makes an area's batch ready (full load or express). */
function notify_if_batch_ready(array $order): void
{
    if ($order['fulfillment'] !== 'delivery' || !payment_ready($order)) {
        return; // an unverified GCash order isn't in the queue yet (checked again once it is verified)
    }
    $branch = load_branch((int) $order['branch_id'], false);
    $a = db()->prepare('SELECT barangay, city FROM addresses WHERE id = ?');
    $a->execute([$order['address_id']]);
    $addr = $a->fetch() ?: ['barangay' => null, 'city' => null];
    foreach (dispatch_queue($branch) as $g) {
        if ($g['key'] !== area_key($addr['barangay'], $addr['city'])) {
            continue;
        }
        $mine = total_qty((int) $order['id']);
        if ((int) $order['is_express']) {
            notify_branch_staff((int) $branch['id'], 'Express order · ' . $order['order_no'], 'Dispatch it now: ' . $g['area'] . ' · ' . $mine . ' gal.', (int) $order['id']);
        } elseif ($g['gallons'] >= $g['min_gallons'] && $g['gallons'] - $mine < $g['min_gallons']) {
            notify_branch_staff((int) $branch['id'], 'Batch ready · ' . $g['area'], $g['gallons'] . ' gallons queued. Open Dispatch to send a truck.', (int) $order['id']);
        }
    }
}

// ---------------------------------------------------------------- audit log
// Money and inventory actions. Cash closing adds up the cash rows (walk-in sales, payments at the
// branch, remittances received), so write the row in the same transaction as the action.

const AUDIT_LABELS = [
    'walkin_sale' => 'Walk-in sale',
    'payment_received' => 'Payment received at branch',
    'gcash_verified' => 'GCash payment verified',
    'gcash_rejected' => 'GCash payment rejected',
    'cod_collected' => 'Cash collected at the door',
    'charge_added' => 'Charge added at the door',
    'order_cancelled' => 'Order cancelled',
    'remittance_submitted' => 'Remittance handed over by driver',
    'remittance_received' => 'Remittance received',
    'remittance_verified' => 'Remittance verified',
    'stock_adjusted' => 'New-gallon stock adjusted',
    'gallons_adjusted' => 'Gallon pool adjusted',
    'cash_closing' => 'Day closed',
    'cash_closing_reviewed' => 'Day closing reviewed',
    'settings_changed' => 'Branch fees / dispatch changed',
    'application_approved' => 'Job application approved',
    'application_rejected' => 'Job application rejected',
];

function audit(?int $branchId, ?int $userId, string $action, ?string $entity = null, ?int $entityId = null,
    ?float $amount = null, ?string $method = null, ?string $details = null): void
{
    db()->prepare(
        'INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, amount, payment_method, details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )->execute([$branchId, $userId, $action, $entity, $entityId, $amount === null ? null : money($amount), $method,
        $details === null ? null : mb_substr($details, 0, 500)]);
}

// ---------------------------------------------------------------- charges at the door

const CHARGE_LABELS = ['gallon_shortfall' => 'Gallon not returned', 'damage_penalty' => 'Damaged gallon'];
const DAMAGE_LABELS = ['cracked' => 'Cracked', 'leaking' => 'Leaking', 'contaminated' => 'Contaminated / dirty', 'other' => 'Other'];

/**
 * What a swap costs extra: unreturned gallons (after using any gallon credit) and damaged ones.
 * Returns ['short' => n, 'credit_used' => n, 'charged' => n, 'owed_change' => n, 'damaged' => n, 'lines' => [...]].
 */
function swap_charges(array $branch, int $expected, int $returned, int $damaged, int $owedNow): array
{
    $short = max(0, $expected - $returned);
    $extra = max(0, $returned - $expected);
    $creditUsed = min($short, max(0, -$owedNow));
    $gallonCharge = (float) $branch['gallon_charge'];
    $charged = $gallonCharge > 0 ? $short - $creditUsed : 0;
    // Uncharged short gallons (charge turned off) stay as gallons the customer holds.
    $owedChange = $creditUsed + ($short - $creditUsed - $charged) - $extra;
    $lines = [];
    if ($charged > 0) {
        $lines[] = ['kind' => 'gallon_shortfall', 'qty' => $charged, 'unit' => money($gallonCharge), 'amount' => money($charged * $gallonCharge)];
    }
    $penalty = (float) $branch['damage_penalty'];
    if ($damaged > 0 && $penalty > 0) {
        $lines[] = ['kind' => 'damage_penalty', 'qty' => $damaged, 'unit' => money($penalty), 'amount' => money($damaged * $penalty)];
    }
    return ['short' => $short, 'credit_used' => $creditUsed, 'charged' => $charged, 'owed_change' => $owedChange,
        'damaged' => $damaged, 'lines' => $lines, 'total' => money(array_sum(array_column($lines, 'amount')))];
}

/** Adds charges to an order (total goes up) and logs them. Caller handles the transaction. */
function add_order_charges(array $order, ?int $stopId, array $lines, string $note, int $by): float
{
    $sum = 0.0;
    $ins = db()->prepare(
        'INSERT INTO order_charges (order_id, trip_stop_id, kind, qty, unit_amount, amount, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    foreach ($lines as $l) {
        $ins->execute([$order['id'], $stopId, $l['kind'], $l['qty'], $l['unit'], $l['amount'], mb_substr($note, 0, 255), $by]);
        $sum += $l['amount'];
        audit((int) $order['branch_id'], $by, 'charge_added', 'order', (int) $order['id'], $l['amount'], null,
            $order['order_no'] . ' · ' . $l['qty'] . ' × ' . CHARGE_LABELS[$l['kind']] . ' @ ₱' . number_format($l['unit'], 2));
    }
    if ($sum > 0) {
        db()->prepare('UPDATE orders SET charges_total = charges_total + ?, total = total + ? WHERE id = ?')
            ->execute([money($sum), money($sum), $order['id']]);
    }
    return money($sum);
}

/**
 * Validates items and returns priced lines. $items = [{product_id, qty}].
 * Delivery fee applies only to delivery orders.
 */
function price_lines(array $items, string $fulfillment): array
{
    $byProduct = [];
    foreach ($items as $it) {
        if (!is_array($it)) {
            continue;
        }
        $pid = int_field($it, 'product_id');
        $qty = int_field($it, 'qty', 0);
        if ($pid && $qty > 0) {
            $byProduct[$pid] = ($byProduct[$pid] ?? 0) + $qty;
        }
    }
    if (!$byProduct) {
        throw new HttpError(422, 'Add at least one item to your order.', ['items' => 'Add at least one item.']);
    }
    $in = implode(',', array_fill(0, count($byProduct), '?'));
    $stmt = db()->prepare("SELECT * FROM products WHERE is_active = 1 AND id IN ($in)");
    $stmt->execute(array_keys($byProduct));
    $products = [];
    foreach ($stmt->fetchAll() as $p) {
        $products[(int) $p['id']] = $p;
    }

    $lines = [];
    $subtotal = 0.0;
    $fees = 0.0;
    foreach ($byProduct as $pid => $qty) {
        if (!isset($products[$pid])) {
            throw new HttpError(422, 'One of the products is no longer available.');
        }
        if ($qty > 500) {
            throw new HttpError(422, 'Quantity is too large. Please call the branch for bulk orders.');
        }
        $p = $products[$pid];
        $fee = $fulfillment === 'delivery' ? (float) $p['delivery_fee_per_unit'] : 0.0;
        $lines[] = [
            'product_id' => $pid,
            'product_name' => $p['name'],
            'qty' => $qty,
            'unit_price' => money($p['price']),
            'delivery_fee_per_unit' => money($fee),
            'needs_empty_return' => (bool) $p['needs_empty_return'],
            'tracks_stock' => (bool) $p['tracks_stock'],
            'line_total' => money($qty * ((float) $p['price'] + $fee)),
        ];
        $subtotal += $qty * (float) $p['price'];
        $fees += $qty * $fee;
    }
    return [
        'lines' => $lines,
        'subtotal' => money($subtotal),
        'delivery_fee' => money($fees),
        'total' => money($subtotal + $fees),
        'gallons' => array_sum(array_column($lines, 'qty')),
    ];
}

/** Throws 422 if the branch doesn't have enough stock for the stocked lines. */
function check_stock(int $branchId, array $lines): void
{
    foreach ($lines as $l) {
        if (!$l['tracks_stock']) {
            continue;
        }
        $stmt = db()->prepare('SELECT stock_qty FROM branch_inventory WHERE branch_id = ? AND product_id = ?');
        $stmt->execute([$branchId, $l['product_id']]);
        $stock = (int) ($stmt->fetchColumn() ?: 0);
        if ($stock < $l['qty']) {
            throw new HttpError(422, $stock > 0
                ? "Only $stock \"{$l['product_name']}\" left at this branch."
                : "\"{$l['product_name']}\" is out of stock at this branch.");
        }
    }
}

/** Changes stock and writes an audit row. Must run inside a transaction for orders. */
function adjust_stock(int $branchId, int $productId, int $delta, string $reason, ?int $orderId, ?string $note, ?int $by): int
{
    db()->prepare(
        'INSERT INTO branch_inventory (branch_id, product_id, stock_qty) VALUES (?, ?, 0)
         ON DUPLICATE KEY UPDATE branch_id = branch_id'
    )->execute([$branchId, $productId]);
    $stmt = db()->prepare('SELECT stock_qty FROM branch_inventory WHERE branch_id = ? AND product_id = ? FOR UPDATE');
    $stmt->execute([$branchId, $productId]);
    $new = (int) $stmt->fetchColumn() + $delta;
    if ($new < 0) {
        throw new HttpError(422, 'Not enough stock for this change.');
    }
    db()->prepare('UPDATE branch_inventory SET stock_qty = ? WHERE branch_id = ? AND product_id = ?')
        ->execute([$new, $branchId, $productId]);
    db()->prepare(
        'INSERT INTO inventory_movements (branch_id, product_id, change_qty, reason, order_id, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)'
    )->execute([$branchId, $productId, $delta, $reason, $orderId, $note, $by]);
    return $new;
}

// ---------------------------------------------------------------- gallon pool
// Refill containers are shared per branch: Filled -> truck -> customer (swap) -> Empty -> Refill -> Filled.

const GALLON_KIND_LABELS = [
    'load' => 'Loaded on truck', 'swap' => 'Swap at customer', 'return_full' => 'Returned full',
    'refill' => 'Refilled', 'add_new' => 'New gallons added', 'damaged' => 'Marked damaged',
    'dispose' => 'Disposed', 'correction' => 'Count correction',
];

/** The branch's gallon counts (row is created on first use). */
function gallon_pool(int $branchId, bool $lock = false): array
{
    db()->prepare('INSERT IGNORE INTO branch_gallons (branch_id) VALUES (?)')->execute([$branchId]);
    $stmt = db()->prepare('SELECT filled, empty, damaged, updated_at FROM branch_gallons WHERE branch_id = ?' . ($lock ? ' FOR UPDATE' : ''));
    $stmt->execute([$branchId]);
    $r = $stmt->fetch();
    return ['filled' => (int) $r['filled'], 'empty' => (int) $r['empty'], 'damaged' => (int) $r['damaged'], 'updated_at' => $r['updated_at']];
}

/**
 * Moves gallons between Filled / Empty / Damaged and logs it. Must run inside a transaction.
 * Throws 409 with a readable message instead of letting a count go below zero.
 */
function move_gallons(int $branchId, string $kind, int $dFilled, int $dEmpty, int $dDamaged, array $ctx = []): array
{
    $pool = gallon_pool($branchId, true);
    $new = ['filled' => $pool['filled'] + $dFilled, 'empty' => $pool['empty'] + $dEmpty, 'damaged' => $pool['damaged'] + $dDamaged];
    foreach ($new as $k => $v) {
        if ($v < 0) {
            throw new HttpError(409, sprintf('Not enough %s gallons: %d in stock, %d needed.', $k, $pool[$k], $pool[$k] - $v));
        }
    }
    db()->prepare('UPDATE branch_gallons SET filled = ?, empty = ?, damaged = ? WHERE branch_id = ?')
        ->execute([$new['filled'], $new['empty'], $new['damaged'], $branchId]);
    db()->prepare(
        'INSERT INTO gallon_movements (branch_id, kind, filled_change, empty_change, damaged_change, owed_change, trip_id, order_id, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )->execute([$branchId, $kind, $dFilled, $dEmpty, $dDamaged, $ctx['owed'] ?? 0, $ctx['trip_id'] ?? null,
        $ctx['order_id'] ?? null, isset($ctx['note']) ? mb_substr($ctx['note'], 0, 255) : null, $ctx['by'] ?? null]);
    return $new;
}

/** True once a trip's filled gallons were taken out of stock (trips started before the pool existed weren't). */
function trip_was_loaded(int $tripId): bool
{
    $stmt = db()->prepare("SELECT 1 FROM gallon_movements WHERE trip_id = ? AND kind = 'load' LIMIT 1");
    $stmt->execute([$tripId]);
    return (bool) $stmt->fetchColumn();
}

/** Changes how many gallons a customer is holding without having returned an empty. */
function change_gallons_owed(?int $customerId, int $delta): void
{
    if ($customerId && $delta !== 0) {
        db()->prepare('UPDATE users SET gallons_owed = gallons_owed + ? WHERE id = ?')->execute([$delta, $customerId]);
    }
}

/**
 * Inserts an order with its items, history and stock deduction. Caller handles the transaction.
 * $o keys: branch_id, customer_id, customer_name, address_id, source, fulfillment, status,
 *          preferred_date, distance_km, payment_method, payment_status, gcash_ref_no, notes, created_by
 */
function insert_order(array $o, array $priced, int $actorId, string $historyNote): int
{
    $stmt = db()->prepare(
        'INSERT INTO orders (order_no, branch_id, customer_id, customer_name, address_id, source, fulfillment, is_express,
                             status, preferred_date, distance_km, subtotal, delivery_fee, express_fee, total, payment_method,
                             payment_status, gcash_ref_no, notes, created_by, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    $stmt->execute([
        'TMP-' . bin2hex(random_bytes(6)),
        $o['branch_id'], $o['customer_id'] ?? null, $o['customer_name'] ?? null, $o['address_id'] ?? null,
        $o['source'], $o['fulfillment'], !empty($priced['express_fee']) || !empty($o['is_express']) ? 1 : 0,
        $o['status'] ?? 'pending', $o['preferred_date'], $o['distance_km'] ?? null,
        $priced['subtotal'], $priced['delivery_fee'], $priced['express_fee'] ?? 0, $priced['total'], $o['payment_method'],
        $o['payment_status'] ?? 'unpaid', $o['gcash_ref_no'] ?? null, $o['notes'] ?? null, $o['created_by'] ?? null,
        ($o['status'] ?? '') === 'completed' ? date('Y-m-d H:i:s') : null,
    ]);
    $orderId = (int) db()->lastInsertId();
    db()->prepare('UPDATE orders SET order_no = ? WHERE id = ?')
        ->execute(['AF-' . str_pad((string) $orderId, 6, '0', STR_PAD_LEFT), $orderId]);

    $item = db()->prepare(
        'INSERT INTO order_items (order_id, product_id, product_name, qty, unit_price, delivery_fee_per_unit,
                                  needs_empty_return, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    foreach ($priced['lines'] as $l) {
        $item->execute([$orderId, $l['product_id'], $l['product_name'], $l['qty'], $l['unit_price'],
            $l['delivery_fee_per_unit'], $l['needs_empty_return'] ? 1 : 0, $l['line_total']]);
        if ($l['tracks_stock']) {
            adjust_stock((int) $o['branch_id'], $l['product_id'], -$l['qty'], 'sale', $orderId, null, $actorId);
        }
    }
    add_history($orderId, $o['status'] ?? 'pending', $historyNote, $actorId);
    return $orderId;
}

function add_history(int $orderId, string $status, ?string $note, ?int $by): void
{
    db()->prepare('INSERT INTO order_status_history (order_id, status, note, changed_by) VALUES (?, ?, ?, ?)')
        ->execute([$orderId, $status, $note, $by]);
}

function load_order_row(int $orderId, bool $lock = false): array
{
    $stmt = db()->prepare('SELECT * FROM orders WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''));
    $stmt->execute([$orderId]);
    $o = $stmt->fetch();
    if (!$o) {
        throw new HttpError(404, 'Order not found.');
    }
    return $o;
}

/** Changes status, writes history and tells the customer. */
function set_order_status(array $order, string $status, ?string $note, ?int $by, bool $notify = true): void
{
    $extra = $status === 'completed' ? ', completed_at = NOW()' : '';
    db()->prepare("UPDATE orders SET status = ?$extra WHERE id = ?")->execute([$status, $order['id']]);
    add_history((int) $order['id'], $status, $note, $by);
    if ($notify && $order['customer_id']) {
        $messages = [
            'scheduled' => 'Your order is scheduled for the ' . date('D, M j', strtotime($order['preferred_date'])) . ' trip.',
            'collected' => 'We picked up your empty gallons. They are on their way to be refilled.',
            'refilling' => 'Your gallons are being cleaned and refilled.',
            'ready_for_pickup' => 'Your order is ready. You can pick it up at the branch.',
            'out_for_delivery' => 'Your water is on the way!',
            'delivered' => 'Your order was delivered. Thank you!',
            'completed' => 'Your order is complete. Rate your experience?',
            'cancelled' => 'Your order was cancelled.' . ($note ? " Reason: $note" : ''),
            'pending' => 'Your order is back in the queue.' . ($note ? " $note" : ''),
        ];
        notify((int) $order['customer_id'], 'Order ' . $order['order_no'] . ': ' . ORDER_STATUS_LABELS[$status],
            $messages[$status] ?? ORDER_STATUS_LABELS[$status], (int) $order['id']);
        // Text messages only for the moments a customer must act on.
        if ($status === 'ready_for_pickup') {
            sms_customer((int) $order['customer_id'], 'Order ' . $order['order_no'] . ' is ready. You can pick it up at the branch.', (int) $order['id']);
        } elseif ($status === 'cancelled' && $by !== (int) $order['customer_id']) {
            sms_customer((int) $order['customer_id'], 'Order ' . $order['order_no'] . ' was cancelled by the branch.' . ($note ? " Reason: $note" : ''), (int) $order['id']);
        }
    }
}

/** Cancels an order: removes pending trip stops and returns stock. Caller handles the transaction. */
function cancel_order(array $order, string $reason, int $by): void
{
    if (in_array($order['status'], ['delivered', 'completed', 'cancelled', 'out_for_delivery'], true)) {
        throw new HttpError(409, 'This order can no longer be cancelled.');
    }
    db()->prepare("DELETE FROM trip_stops WHERE order_id = ? AND status = 'pending'")->execute([$order['id']]);
    $items = db()->prepare(
        'SELECT oi.product_id, oi.qty FROM order_items oi JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id = ? AND p.tracks_stock = 1'
    );
    $items->execute([$order['id']]);
    foreach ($items->fetchAll() as $it) {
        adjust_stock((int) $order['branch_id'], (int) $it['product_id'], (int) $it['qty'], 'cancelled_order',
            (int) $order['id'], null, $by);
    }
    db()->prepare('UPDATE orders SET cancel_reason = ? WHERE id = ?')->execute([$reason, $order['id']]);
    set_order_status($order, 'cancelled', $reason, $by);
    audit((int) $order['branch_id'], $by, 'order_cancelled', 'order', (int) $order['id'],
        $order['payment_status'] === 'paid' ? (float) $order['total'] : null, $order['payment_method'],
        $order['order_no'] . ' · ' . $reason . ($order['payment_status'] === 'paid' ? ' · was already paid: refund the customer' : ''));
}

function notify(int $userId, string $title, string $message, ?int $orderId = null, ?int $tripId = null): void
{
    db()->prepare('INSERT INTO notifications (user_id, order_id, trip_id, title, message) VALUES (?, ?, ?, ?, ?)')
        ->execute([$userId, $orderId, $tripId, mb_substr($title, 0, 100), mb_substr($message, 0, 255)]);
}

/** Notifies owners plus the managers of a branch. */
function notify_branch_staff(int $branchId, string $title, string $message, ?int $orderId = null, ?int $tripId = null): void
{
    $stmt = db()->prepare(
        "SELECT DISTINCT sa.user_id FROM staff_assignments sa JOIN users u ON u.id = sa.user_id
          WHERE sa.is_active = 1 AND u.is_active = 1
            AND (sa.role = 'owner' OR (sa.branch_id = ? AND sa.role = 'branch_manager'))"
    );
    $stmt->execute([$branchId]);
    foreach ($stmt->fetchAll(PDO::FETCH_COLUMN) as $uid) {
        notify((int) $uid, $title, $message, $orderId, $tripId);
    }
}

/** Saves an uploaded image (or PDF when allowed) and returns its stored file name. */
function save_upload(string $field, string $prefix, bool $required = false, bool $allowPdf = false): ?string
{
    $f = $_FILES[$field] ?? null;
    if (!$f || ($f['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) {
        if ($required) {
            throw new HttpError(422, 'Please attach a photo.', [$field => 'Please attach a photo.']);
        }
        return null;
    }
    if ($f['error'] !== UPLOAD_ERR_OK) {
        throw new HttpError(422, 'Upload failed. Try a smaller photo (max 8 MB).', [$field => 'Upload failed.']);
    }
    if ($f['size'] > 8 * 1024 * 1024) {
        throw new HttpError(422, 'Photo is too large (max 8 MB).', [$field => 'Max 8 MB.']);
    }
    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
    $types = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'image/heic' => 'heic', 'image/heif' => 'heic'];
    if ($allowPdf) {
        $types['application/pdf'] = 'pdf';
    }
    $ext = $types[$mime] ?? null;
    if ($ext === null) {
        throw new HttpError(422, $allowPdf ? 'Please upload a photo or a PDF.' : 'Please upload a JPG, PNG or WEBP image.',
            [$field => $allowPdf ? 'Photo or PDF only.' : 'Images only.']);
    }
    $dir = upload_dir();
    $name = $prefix . '-' . date('Ymd') . '-' . bin2hex(random_bytes(8)) . '.' . $ext;
    if (!move_uploaded_file($f['tmp_name'], $dir . '/' . $name)) {
        throw new HttpError(500, 'Could not save the uploaded photo.');
    }
    return $name;
}

function upload_dir(): string
{
    // UPLOAD_DIR lets the automated tests keep their sample photos out of the real uploads folder.
    $dir = getenv('UPLOAD_DIR') ?: __DIR__ . '/../uploads';
    if (!is_dir($dir)) {
        mkdir($dir, 0775, true);
    }
    return realpath($dir);
}

/** Turns a stored file name into the URL the front end can load. */
function upload_url(?string $name): ?string
{
    return $name ? '/api/uploads/' . rawurlencode($name) : null;
}

function format_address(array $a): string
{
    return implode(', ', array_filter([$a['street_house'] ?? null, $a['barangay'] ?? null, $a['city'] ?? null, $a['province'] ?? null]));
}

/** Full order payload for detail screens (customer, admin and driver). */
function order_detail(int $orderId): array
{
    $stmt = db()->prepare(
        'SELECT o.*, b.name AS branch_name, b.contact_number AS branch_phone, b.gcash_name, b.gcash_number,
                b.lat AS branch_lat, b.lng AS branch_lng,
                u.full_name AS customer_full_name, u.phone AS customer_phone, u.email AS customer_email, u.gallons_owed AS customer_gallons_owed,
                cb.full_name AS created_by_name, vb.full_name AS verified_by_name
           FROM orders o
           JOIN branches b ON b.id = o.branch_id
           LEFT JOIN users u ON u.id = o.customer_id
           LEFT JOIN users cb ON cb.id = o.created_by
           LEFT JOIN users vb ON vb.id = o.verified_by
          WHERE o.id = ?'
    );
    $stmt->execute([$orderId]);
    $o = $stmt->fetch();
    if (!$o) {
        throw new HttpError(404, 'Order not found.');
    }

    $address = null;
    if ($o['address_id']) {
        $a = db()->prepare('SELECT * FROM addresses WHERE id = ?');
        $a->execute([$o['address_id']]);
        if ($row = $a->fetch()) {
            $address = address_payload($row);
        }
    }

    $items = db()->prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id');
    $items->execute([$orderId]);
    $history = db()->prepare(
        'SELECT h.status, h.note, h.created_at, u.full_name AS by_name
           FROM order_status_history h LEFT JOIN users u ON u.id = h.changed_by
          WHERE h.order_id = ? ORDER BY h.created_at, h.id'
    );
    $history->execute([$orderId]);
    $stops = db()->prepare(
        'SELECT s.*, t.trip_no, t.trip_date, t.truck_name, t.status AS trip_status
           FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE s.order_id = ? AND t.status <> \'cancelled\' ORDER BY t.trip_date, t.trip_no'
    );
    $stops->execute([$orderId]);
    $charges = db()->prepare('SELECT kind, qty, unit_amount, amount, note, created_at FROM order_charges WHERE order_id = ? ORDER BY id');
    $charges->execute([$orderId]);
    $fb = db()->prepare('SELECT rating, comment, created_at FROM feedback WHERE order_id = ?');
    $fb->execute([$orderId]);
    $feedback = $fb->fetch() ?: null;

    $payload = order_summary($o);
    $payload += [
        'branch' => [
            'id' => (int) $o['branch_id'], 'name' => $o['branch_name'], 'contact_number' => $o['branch_phone'],
            'gcash_name' => $o['gcash_name'], 'gcash_number' => $o['gcash_number'],
            'lat' => (float) $o['branch_lat'], 'lng' => (float) $o['branch_lng'],
        ],
        'customer' => $o['customer_id'] ? [
            'id' => (int) $o['customer_id'], 'full_name' => $o['customer_full_name'],
            'phone' => $o['customer_phone'], 'email' => $o['customer_email'],
            'gallons_owed' => (int) $o['customer_gallons_owed'],
        ] : null,
        'address' => $address,
        'subtotal' => (float) $o['subtotal'],
        'delivery_fee' => (float) $o['delivery_fee'],
        'charges' => array_map(static fn ($c) => [
            'kind' => $c['kind'], 'label' => CHARGE_LABELS[$c['kind']], 'qty' => (int) $c['qty'],
            'unit_amount' => (float) $c['unit_amount'], 'amount' => (float) $c['amount'], 'note' => $c['note'], 'created_at' => $c['created_at'],
        ], $charges->fetchAll()),
        'eta' => order_eta($o),
        'gcash_ref_no' => $o['gcash_ref_no'],
        'gcash_screenshot_url' => upload_url($o['gcash_screenshot']),
        'verified_by' => $o['verified_by_name'],
        'cancel_reason' => $o['cancel_reason'],
        'notes' => $o['notes'],
        'created_by' => $o['created_by_name'],
        'completed_at' => $o['completed_at'],
        'items' => array_map(static fn ($i) => [
            'product_id' => (int) $i['product_id'],
            'product_name' => $i['product_name'],
            'qty' => (int) $i['qty'],
            'unit_price' => (float) $i['unit_price'],
            'delivery_fee_per_unit' => (float) $i['delivery_fee_per_unit'],
            'needs_empty_return' => (bool) $i['needs_empty_return'],
            'line_total' => (float) $i['line_total'],
        ], $items->fetchAll()),
        'history' => array_map(static fn ($h) => [
            'status' => $h['status'],
            'label' => ORDER_STATUS_LABELS[$h['status']] ?? ucfirst($h['status']),
            'note' => $h['note'],
            'by' => $h['by_name'],
            'at' => $h['created_at'],
        ], $history->fetchAll()),
        'stops' => array_map(static fn ($s) => [
            'id' => (int) $s['id'],
            'trip_id' => (int) $s['trip_id'],
            'trip_label' => 'Trip ' . $s['trip_no'] . ' · ' . date('M j', strtotime($s['trip_date'])) . ' · ' . $s['truck_name'],
            'trip_status' => $s['trip_status'],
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
            'proof_photo_url' => upload_url($s['proof_photo']),
            'done_at' => $s['done_at'],
        ], $stops->fetchAll()),
        'feedback' => $feedback ? [
            'rating' => (int) $feedback['rating'], 'comment' => $feedback['comment'], 'created_at' => $feedback['created_at'],
        ] : null,
    ];
    return $payload;
}

/** Compact order payload for lists. Works with a plain orders row (+ optional joined names). */
function order_summary(array $o): array
{
    return [
        'id' => (int) $o['id'],
        'order_no' => $o['order_no'],
        'branch_id' => (int) $o['branch_id'],
        'branch_name' => $o['branch_name'] ?? null,
        'customer_name' => $o['customer_full_name'] ?? $o['customer_name'] ?? null,
        'customer_phone' => $o['customer_phone'] ?? null,
        'source' => $o['source'],
        'fulfillment' => $o['fulfillment'],
        'is_express' => (bool) ($o['is_express'] ?? false),
        'status' => $o['status'],
        'status_label' => ORDER_STATUS_LABELS[$o['status']],
        'preferred_date' => $o['preferred_date'],
        'distance_km' => $o['distance_km'] === null ? null : (float) $o['distance_km'],
        'total' => (float) $o['total'],
        'express_fee' => (float) ($o['express_fee'] ?? 0),
        'charges_total' => (float) ($o['charges_total'] ?? 0),
        'payment_method' => $o['payment_method'],
        'payment_status' => $o['payment_status'],
        'items_text' => $o['items_text'] ?? null,
        'gallons' => isset($o['gallons']) ? (int) $o['gallons'] : null,
        'created_at' => $o['created_at'],
    ];
}

function address_payload(array $a): array
{
    return [
        'id' => (int) $a['id'],
        'label' => $a['label'],
        'recipient_name' => $a['recipient_name'],
        'contact_number' => $a['contact_number'],
        'alt_contact_number' => $a['alt_contact_number'],
        'province' => $a['province'],
        'city' => $a['city'],
        'barangay' => $a['barangay'],
        'street_house' => $a['street_house'],
        'landmark' => $a['landmark'],
        'delivery_notes' => $a['delivery_notes'],
        'lat' => (float) $a['lat'],
        'lng' => (float) $a['lng'],
        'is_default' => (bool) $a['is_default'],
        'full_address' => format_address($a),
    ];
}

/** SQL snippet: "3× 5-Gallon Refill, 1× New Gallon" for an order alias. */
function items_text_sql(string $alias = 'o'): string
{
    return "(SELECT GROUP_CONCAT(CONCAT(oi.qty, '× ', oi.product_name) ORDER BY oi.id SEPARATOR ', ')
               FROM order_items oi WHERE oi.order_id = $alias.id) AS items_text,
            (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi WHERE oi.order_id = $alias.id) AS gallons";
}

/**
 * What the crew should collect at a stop: the order total minus cash already collected on
 * earlier stops. Paid / GCash orders only owe the charges added at the door (unreturned or
 * damaged gallons), which are always paid in cash. (A GCash order only goes on a trip once its
 * payment is verified, so the crew never collects its total in cash.)
 */
function amount_due(string $method, string $paymentStatus, float $total, float $charges, float $alreadyCollected): float
{
    if ($paymentStatus === 'paid' || $method === 'gcash') {
        return money(max(0, $charges - $alreadyCollected));
    }
    return money(max(0, $total - $alreadyCollected));
}

function refill_qty(int $orderId): int
{
    $stmt = db()->prepare('SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE order_id = ? AND needs_empty_return = 1');
    $stmt->execute([$orderId]);
    return (int) $stmt->fetchColumn();
}

function total_qty(int $orderId): int
{
    $stmt = db()->prepare('SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE order_id = ?');
    $stmt->execute([$orderId]);
    return (int) $stmt->fetchColumn();
}

/** Runs $fn inside a DB transaction. */
function tx(callable $fn)
{
    $pdo = db();
    if ($pdo->inTransaction()) {
        return $fn(); // already inside an outer transaction
    }
    $pdo->beginTransaction();
    try {
        $result = $fn();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
}

/** Normalises PH mobile numbers to 09XXXXXXXXX, or returns '' if invalid. */
function normalize_ph_phone(string $phone): string
{
    $digits = preg_replace('/\D+/', '', $phone);
    if (preg_match('/^639\d{9}$/', $digits)) {
        $digits = '0' . substr($digits, 2);
    } elseif (preg_match('/^9\d{9}$/', $digits)) {
        $digits = '0' . $digits;
    }
    return preg_match('/^09\d{9}$/', $digits) ? $digits : '';
}
