<?php
// Audit log (money + inventory actions) and the daily cash closing.
//
// Cash closing: what should be in a branch's cash drawer for a day =
//   walk-in cash sales + cash paid at the counter + trip remittances received.
// The manager counts the drawer and closes the day; the owner reviews it.
// All amounts come from the audit log, which is written in the same transaction as each action.

const CASH_ACTIONS = ['walkin_sale', 'payment_received', 'remittance_received'];

/** GET /api/admin/audit — paged, filterable by branch, action, date and text. */
function route_audit_log(): void
{
    $user = require_manager();
    $p = [];
    $where = branch_scope_sql($user, 'a.branch_id', $p, query_int('branch_id'));
    $action = query_param('action');
    if ($action === 'money') {
        $where .= " AND a.action IN ('walkin_sale','payment_received','gcash_verified','gcash_rejected','cod_collected','charge_added',
                                     'order_cancelled','remittance_submitted','remittance_received','remittance_verified','cash_closing','cash_closing_reviewed')";
    } elseif ($action === 'inventory') {
        $where .= " AND a.action IN ('stock_adjusted','gallons_adjusted')";
    } elseif (isset(AUDIT_LABELS[$action])) {
        $where .= ' AND a.action = ?';
        $p[] = $action;
    }
    if ($from = query_date('from')) {
        $where .= ' AND a.created_at >= ?';
        $p[] = $from . ' 00:00:00';
    }
    if ($to = query_date('to')) {
        $where .= ' AND a.created_at <= ?';
        $p[] = $to . ' 23:59:59';
    }
    $q = query_param('q');
    if ($q !== '') {
        $where .= ' AND (a.details LIKE ? OR u.full_name LIKE ?)';
        array_push($p, like_param($q), like_param($q));
    }
    [$page, $per, $offset] = page_params(50);
    $count = db()->prepare("SELECT COUNT(*) FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE 1 = 1 $where");
    $count->execute($p);
    $total = (int) $count->fetchColumn();
    $stmt = db()->prepare(
        "SELECT a.*, u.full_name AS by_name, b.name AS branch_name FROM audit_log a
           LEFT JOIN users u ON u.id = a.user_id LEFT JOIN branches b ON b.id = a.branch_id
          WHERE 1 = 1 $where ORDER BY a.created_at DESC, a.id DESC LIMIT $per OFFSET $offset"
    );
    $stmt->execute($p);
    json_response(['entries' => array_map('audit_payload', $stmt->fetchAll())] + page_meta($page, $per, $total));
}

function audit_payload(array $a): array
{
    return [
        'id' => (int) $a['id'],
        'branch_name' => $a['branch_name'],
        'by' => $a['by_name'],
        'action' => $a['action'],
        'action_label' => AUDIT_LABELS[$a['action']] ?? $a['action'],
        'entity' => $a['entity'],
        'entity_id' => $a['entity_id'] === null ? null : (int) $a['entity_id'],
        'amount' => $a['amount'] === null ? null : (float) $a['amount'],
        'payment_method' => $a['payment_method'],
        'details' => $a['details'],
        'created_at' => $a['created_at'],
    ];
}

/** Totals for one branch and day, from the audit log and trips. */
function closing_summary(int $branchId, string $date): array
{
    $range = [$date . ' 00:00:00', $date . ' 23:59:59'];
    $sum = static function (string $action, ?string $method) use ($branchId, $range): float {
        $sql = 'SELECT COALESCE(SUM(amount), 0) FROM audit_log WHERE branch_id = ? AND action = ? AND created_at BETWEEN ? AND ?';
        $p = [$branchId, $action, ...$range];
        if ($method !== null) {
            $sql .= ' AND payment_method = ?';
            $p[] = $method;
        }
        $s = db()->prepare($sql);
        $s->execute($p);
        return money($s->fetchColumn());
    };
    $walkinCash = $sum('walkin_sale', 'cash');
    $counterCash = $sum('payment_received', 'cash');
    $remitted = $sum('remittance_received', null);
    $gcash = money($sum('walkin_sale', 'gcash') + $sum('gcash_verified', null) + $sum('payment_received', 'gcash'));
    $atDoor = $sum('cod_collected', null);

    // Cash still with drivers: finished trips whose cash the branch hasn't counted yet.
    $out = db()->prepare(
        "SELECT COALESCE(SUM(s.cash_collected), 0) FROM trip_stops s JOIN trips t ON t.id = s.trip_id
          WHERE t.branch_id = ? AND t.status = 'completed' AND s.status = 'done'
            AND NOT EXISTS (SELECT 1 FROM remittances r WHERE r.trip_id = t.id AND r.status <> 'pending')"
    );
    $out->execute([$branchId]);

    $lines = db()->prepare(
        "SELECT a.*, u.full_name AS by_name, NULL AS branch_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
          WHERE a.branch_id = ? AND a.created_at BETWEEN ? AND ?
            AND a.action IN ('walkin_sale','payment_received','remittance_received','gcash_verified')
          ORDER BY a.created_at, a.id"
    );
    $lines->execute([$branchId, ...$range]);
    $disc = db()->prepare(
        "SELECT COUNT(*) FROM remittances r JOIN trips t ON t.id = r.trip_id
          WHERE t.branch_id = ? AND r.status = 'discrepancy'"
    );
    $disc->execute([$branchId]);

    return [
        'date' => $date,
        'walkin_cash' => $walkinCash,
        'counter_cash' => $counterCash,
        'remittances' => $remitted,
        'expected_cash' => money($walkinCash + $counterCash + $remitted),
        'gcash' => $gcash,
        'collected_at_door' => $atDoor,
        'unremitted_cash' => money($out->fetchColumn()),
        'open_discrepancies' => (int) $disc->fetchColumn(),
        'lines' => array_map('audit_payload', $lines->fetchAll()),
    ];
}

function closing_payload(?array $c): ?array
{
    if (!$c) {
        return null;
    }
    return [
        'id' => (int) $c['id'],
        'branch_id' => (int) $c['branch_id'],
        'branch_name' => $c['branch_name'] ?? null,
        'closing_date' => $c['closing_date'],
        'expected_cash' => (float) $c['expected_cash'],
        'counted_cash' => (float) $c['counted_cash'],
        'difference' => (float) $c['difference'],
        'gcash_total' => (float) $c['gcash_total'],
        'unremitted_cash' => (float) $c['unremitted_cash'],
        'notes' => $c['notes'],
        'closed_by' => $c['closed_by_name'] ?? null,
        'closed_at' => $c['closed_at'],
        'reviewed_by' => $c['reviewed_by_name'] ?? null,
        'reviewed_at' => $c['reviewed_at'],
        'review_notes' => $c['review_notes'],
    ];
}

function load_closing(string $where, array $p): ?array
{
    $stmt = db()->prepare(
        "SELECT c.*, b.name AS branch_name, cu.full_name AS closed_by_name, ru.full_name AS reviewed_by_name
           FROM cash_closings c JOIN branches b ON b.id = c.branch_id
           JOIN users cu ON cu.id = c.closed_by LEFT JOIN users ru ON ru.id = c.reviewed_by
          WHERE $where"
    );
    $stmt->execute($p);
    return $stmt->fetch() ?: null;
}

/** GET /api/admin/cash-closing?branch_id=&date= — the day's summary and its closing (if done). */
function route_cash_closing(): void
{
    $user = require_manager();
    $branchId = query_int('branch_id');
    if (!$branchId) {
        throw new HttpError(422, 'Choose a branch.');
    }
    assert_branch_access($user, $branchId);
    $date = query_date('date', date('Y-m-d'));
    json_response([
        'branch' => branch_payload(load_branch($branchId, false)),
        'summary' => closing_summary($branchId, $date),
        'closing' => closing_payload(load_closing('c.branch_id = ? AND c.closing_date = ?', [$branchId, $date])),
    ]);
}

/** POST /api/admin/cash-closing {branch_id, date, counted_cash, notes} — the manager closes the day. */
function route_close_day(): void
{
    $user = require_manager();
    $body = json_body();
    $branchId = int_field($body, 'branch_id');
    if (!$branchId) {
        throw new HttpError(422, 'Choose a branch.');
    }
    assert_branch_access($user, $branchId);
    $date = str_field($body, 'date');
    if (!valid_date($date) || $date > date('Y-m-d')) {
        throw new HttpError(422, 'Choose today or an earlier day.', ['date' => 'Choose a valid day.']);
    }
    $counted = num_field($body, 'counted_cash');
    if ($counted === null || $counted < 0 || $counted > 10000000) {
        throw new HttpError(422, 'Enter the cash you counted.', ['counted_cash' => 'Enter the amount.']);
    }
    tx(static function () use ($user, $branchId, $date, $counted, $body) {
        $s = closing_summary($branchId, $date);
        $notes = opt_str($body, 'notes');
        if (abs($counted - $s['expected_cash']) >= 0.01 && !$notes) {
            throw new HttpError(422, sprintf('The drawer should have ₱%s. Explain the difference.', number_format($s['expected_cash'], 2)),
                ['notes' => 'Explain the difference.']);
        }
        $exists = db()->prepare('SELECT reviewed_at, expected_cash FROM cash_closings WHERE branch_id = ? AND closing_date = ? FOR UPDATE');
        $exists->execute([$branchId, $date]);
        $row = $exists->fetch();
        // A reviewed day stays locked unless more cash came in after it was closed (e.g. a late
        // remittance). Then the manager re-closes it and it goes back to the owner for review.
        if ($row && $row['reviewed_at'] !== null && abs((float) $row['expected_cash'] - $s['expected_cash']) < 0.01) {
            throw new HttpError(409, 'This day was already reviewed by the owner.');
        }
        if ($row) {
            // Re-closing replaces the counts and clears any earlier review.
            db()->prepare(
                'UPDATE cash_closings SET expected_cash = ?, counted_cash = ?, gcash_total = ?, unremitted_cash = ?, notes = ?, closed_by = ?, closed_at = NOW(),
                        reviewed_by = NULL, reviewed_at = NULL, review_notes = NULL
                  WHERE branch_id = ? AND closing_date = ?'
            )->execute([$s['expected_cash'], money($counted), $s['gcash'], $s['unremitted_cash'], $notes, $user['id'], $branchId, $date]);
        } else {
            db()->prepare(
                'INSERT INTO cash_closings (branch_id, closing_date, expected_cash, counted_cash, gcash_total, unremitted_cash, notes, closed_by, closed_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())'
            )->execute([$branchId, $date, $s['expected_cash'], money($counted), $s['gcash'], $s['unremitted_cash'], $notes, $user['id']]);
        }
        $diff = money($counted - $s['expected_cash']);
        audit($branchId, $user['id'], 'cash_closing', 'branch', $branchId, money($counted), 'cash',
            date('M j', strtotime($date)) . ' · expected ₱' . number_format($s['expected_cash'], 2)
            . ($diff != 0 ? ' · ' . ($diff < 0 ? 'SHORT ₱' : 'OVER ₱') . number_format(abs($diff), 2) : '') . ($notes ? ' · ' . $notes : ''));
        if ($diff != 0) {
            notify_owners('Cash closing ' . ($diff < 0 ? 'short' : 'over') . ' · ' . date('M j', strtotime($date)),
                sprintf('%s: expected ₱%s, counted ₱%s.', load_branch($branchId, false)['name'], number_format($s['expected_cash'], 2), number_format($counted, 2)));
        }
    });
    route_cash_closing_for($branchId, $date);
}

function route_cash_closing_for(int $branchId, string $date): void
{
    $_GET['branch_id'] = (string) $branchId;
    $_GET['date'] = $date;
    route_cash_closing();
}

/** POST /api/admin/cash-closings/{id}/review {notes} — owner only. */
function route_review_closing(int $id): void
{
    $user = require_role('owner');
    $notes = opt_str(json_body(), 'notes');
    $c = load_closing('c.id = ?', [$id]);
    if (!$c) {
        throw new HttpError(404, 'Closing not found.');
    }
    if ($c['reviewed_at'] !== null) {
        throw new HttpError(409, 'Already reviewed.');
    }
    if (abs((float) $c['difference']) >= 0.01 && !$notes) {
        throw new HttpError(422, 'This day is short or over. Add a review note.', ['notes' => 'Required when the count is off.']);
    }
    tx(static function () use ($user, $id, $notes, $c) {
        db()->prepare('UPDATE cash_closings SET reviewed_by = ?, reviewed_at = NOW(), review_notes = ? WHERE id = ?')
            ->execute([$user['id'], $notes, $id]);
        audit((int) $c['branch_id'], $user['id'], 'cash_closing_reviewed', 'closing', $id, (float) $c['counted_cash'], 'cash',
            date('M j', strtotime($c['closing_date'])) . ($notes ? ' · ' . $notes : ''));
    });
    json_response(['closing' => closing_payload(load_closing('c.id = ?', [$id]))]);
}

/** GET /api/admin/cash-closings — past closings, paged (filter: reviewed=0/1, from, to). */
function route_cash_closings(): void
{
    $user = require_manager();
    $p = [];
    $where = branch_scope_sql($user, 'c.branch_id', $p, query_int('branch_id'));
    $reviewed = query_param('reviewed');
    if ($reviewed === '0') {
        $where .= ' AND c.reviewed_at IS NULL';
    } elseif ($reviewed === '1') {
        $where .= ' AND c.reviewed_at IS NOT NULL';
    }
    if ($from = query_date('from')) {
        $where .= ' AND c.closing_date >= ?';
        $p[] = $from;
    }
    if ($to = query_date('to')) {
        $where .= ' AND c.closing_date <= ?';
        $p[] = $to;
    }
    [$page, $per, $offset] = page_params();
    $count = db()->prepare("SELECT COUNT(*) FROM cash_closings c WHERE 1 = 1 $where");
    $count->execute($p);
    $total = (int) $count->fetchColumn();
    $stmt = db()->prepare(
        "SELECT c.*, b.name AS branch_name, cu.full_name AS closed_by_name, ru.full_name AS reviewed_by_name
           FROM cash_closings c JOIN branches b ON b.id = c.branch_id
           JOIN users cu ON cu.id = c.closed_by LEFT JOIN users ru ON ru.id = c.reviewed_by
          WHERE 1 = 1 $where ORDER BY c.closing_date DESC, c.branch_id LIMIT $per OFFSET $offset"
    );
    $stmt->execute($p);
    json_response(['closings' => array_map('closing_payload', $stmt->fetchAll())] + page_meta($page, $per, $total));
}

function notify_owners(string $title, string $message): void
{
    $stmt = db()->query(
        "SELECT DISTINCT sa.user_id FROM staff_assignments sa JOIN users u ON u.id = sa.user_id
          WHERE sa.role = 'owner' AND sa.is_active = 1 AND u.is_active = 1"
    );
    foreach ($stmt->fetchAll(PDO::FETCH_COLUMN) as $uid) {
        notify((int) $uid, $title, $message);
    }
}
