<?php
// Customers apply to work at a branch; the branch manager (delivery staff) or the owner (any position)
// approves or rejects. Approval adds a staff assignment to the SAME account, so the person keeps their
// login and order history.

const POSITION_LABELS = ['delivery_staff' => 'Delivery Staff', 'branch_manager' => 'Branch Manager'];
const APPLICATION_FILES = [
    'file_id' => ['Valid ID', true],
    'file_resume' => ['Resume / bio-data', false],
    'file_clearance' => ['Barangay or NBI clearance', false],
    'file_license' => ['Driver\'s license', false],
];

function application_payload(array $a, bool $withFiles = false): array
{
    $out = [
        'id' => (int) $a['id'],
        'user_id' => (int) $a['user_id'],
        'applicant_name' => $a['applicant_name'] ?? null,
        'branch_id' => (int) $a['branch_id'],
        'branch_name' => $a['branch_name'] ?? null,
        'position' => $a['position'],
        'position_label' => POSITION_LABELS[$a['position']],
        'contact_phone' => $a['contact_phone'],
        'contact_email' => $a['contact_email'],
        'home_address' => $a['home_address'],
        'experience' => $a['experience'],
        'status' => $a['status'],
        'reviewed_by' => $a['reviewed_by_name'] ?? null,
        'reviewed_at' => $a['reviewed_at'],
        'review_notes' => $a['review_notes'],
        'created_at' => $a['created_at'],
    ];
    if ($withFiles) {
        $f = db()->prepare('SELECT label, file_name FROM staff_application_files WHERE application_id = ? ORDER BY id');
        $f->execute([$a['id']]);
        $out['files'] = array_map(static fn ($x) => [
            'label' => $x['label'], 'url' => upload_url($x['file_name']), 'is_pdf' => str_ends_with($x['file_name'], '.pdf'),
        ], $f->fetchAll());
    }
    return $out;
}

function load_application(int $id, bool $lock = false): array
{
    $stmt = db()->prepare(
        'SELECT a.*, u.full_name AS applicant_name, b.name AS branch_name, r.full_name AS reviewed_by_name
           FROM staff_applications a JOIN users u ON u.id = a.user_id JOIN branches b ON b.id = a.branch_id
           LEFT JOIN users r ON r.id = a.reviewed_by
          WHERE a.id = ?' . ($lock ? ' FOR UPDATE' : '')
    );
    $stmt->execute([$id]);
    $a = $stmt->fetch();
    if (!$a) {
        throw new HttpError(404, 'Application not found.');
    }
    return $a;
}

// ---------------------------------------------------------------- customer

function route_my_applications(): void
{
    $user = require_role('customer');
    $stmt = db()->prepare(
        'SELECT a.*, b.name AS branch_name, r.full_name AS reviewed_by_name FROM staff_applications a
           JOIN branches b ON b.id = a.branch_id LEFT JOIN users r ON r.id = a.reviewed_by
          WHERE a.user_id = ? ORDER BY a.created_at DESC'
    );
    $stmt->execute([$user['id']]);
    json_response(['applications' => array_map(static fn ($a) => application_payload($a, true), $stmt->fetchAll())]);
}

/** POST /api/me/applications (multipart) — position, branch_id, contact_phone, contact_email, home_address, experience, file_* */
function route_apply(): void
{
    $user = require_role('customer');
    $body = json_body();
    $position = str_field($body, 'position');
    $branchId = int_field($body, 'branch_id');
    $phone = normalize_ph_phone(str_field($body, 'contact_phone'));
    $email = strtolower(str_field($body, 'contact_email'));
    $address = mb_substr(str_field($body, 'home_address'), 0, 255);
    $errors = [];
    if (!isset(POSITION_LABELS[$position])) {
        $errors['position'] = 'Choose the position.';
    }
    if (!$branchId) {
        $errors['branch_id'] = 'Choose the branch.';
    }
    if ($phone === '') {
        $errors['contact_phone'] = 'Enter a valid PH mobile number.';
    }
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        $errors['contact_email'] = 'Enter a valid email or leave it blank.';
    }
    if ($address === '') {
        $errors['home_address'] = 'Enter your home address.';
    }
    fail_if($errors);
    load_branch($branchId);

    $open = db()->prepare("SELECT 1 FROM staff_applications WHERE user_id = ? AND status = 'pending'");
    $open->execute([$user['id']]);
    if ($open->fetchColumn()) {
        throw new HttpError(409, 'You already have an application waiting for review.');
    }

    $id = tx(static function () use ($user, $position, $branchId, $phone, $email, $address, $body) {
        db()->prepare(
            'INSERT INTO staff_applications (user_id, branch_id, position, contact_phone, contact_email, home_address, experience)
             VALUES (?, ?, ?, ?, ?, ?, ?)'
        )->execute([$user['id'], $branchId, $position, $phone, $email ?: null, $address, opt_str($body, 'experience', 1000)]);
        $id = (int) db()->lastInsertId();
        $ins = db()->prepare('INSERT INTO staff_application_files (application_id, label, file_name) VALUES (?, ?, ?)');
        foreach (APPLICATION_FILES as $field => [$label, $required]) {
            $name = save_upload($field, 'app', $required, true);
            if ($name) {
                $ins->execute([$id, $label, $name]);
            }
        }
        notify_branch_staff($branchId, 'New job application', $user['full_name'] . ' applied as ' . POSITION_LABELS[$position] . '.');
        return $id;
    });
    json_response(['application' => application_payload(load_application($id), true)], 201);
}

// ---------------------------------------------------------------- managers

/** Managers see applications for their branches; the owner sees all. */
function assert_application_access(array $user, array $a): void
{
    assert_branch_access($user, (int) $a['branch_id']);
}

function route_admin_applications(): void
{
    $user = require_manager();
    $p = [];
    $where = branch_scope_sql($user, 'a.branch_id', $p, query_int('branch_id'));
    $status = query_param('status') ?: 'pending';
    if (in_array($status, ['pending', 'approved', 'rejected'], true)) {
        $where .= ' AND a.status = ?';
        $p[] = $status;
    }
    [$page, $per, $offset] = page_params();
    $count = db()->prepare("SELECT COUNT(*) FROM staff_applications a WHERE 1 = 1 $where");
    $count->execute($p);
    $total = (int) $count->fetchColumn();
    $stmt = db()->prepare(
        "SELECT a.*, u.full_name AS applicant_name, b.name AS branch_name, r.full_name AS reviewed_by_name
           FROM staff_applications a JOIN users u ON u.id = a.user_id JOIN branches b ON b.id = a.branch_id
           LEFT JOIN users r ON r.id = a.reviewed_by
          WHERE 1 = 1 $where ORDER BY a.created_at DESC LIMIT $per OFFSET $offset"
    );
    $stmt->execute($p);
    json_response(['applications' => array_map(static fn ($a) => application_payload($a), $stmt->fetchAll())] + page_meta($page, $per, $total));
}

function route_admin_application(int $id): void
{
    $user = require_manager();
    $a = load_application($id);
    assert_application_access($user, $a);
    $out = application_payload($a, true);
    $orders = db()->prepare("SELECT COUNT(*) FROM orders WHERE customer_id = ? AND status NOT IN ('completed','cancelled')");
    $orders->execute([$a['user_id']]);
    $out['open_orders'] = (int) $orders->fetchColumn();
    json_response(['application' => $out]);
}

/** POST /api/admin/applications/{id}/approve {branch_id?, role?, notes?} */
function route_approve_application(int $id): void
{
    $user = require_manager();
    $body = json_body();
    tx(static function () use ($user, $id, $body) {
        $a = load_application($id, true);
        assert_application_access($user, $a);
        if ($a['status'] !== 'pending') {
            throw new HttpError(409, 'This application was already reviewed.');
        }
        $role = str_field($body, 'role') ?: $a['position'];
        $branchId = int_field($body, 'branch_id') ?? (int) $a['branch_id'];
        assert_can_assign($user, $role, $branchId); // managers can only hire Delivery Staff at their branch
        $active = db()->prepare('SELECT is_active FROM users WHERE id = ?');
        $active->execute([$a['user_id']]);
        if (!(int) $active->fetchColumn()) {
            throw new HttpError(409, 'This account was deleted or deactivated.');
        }
        $staff = db()->prepare('SELECT 1 FROM staff_assignments WHERE user_id = ?');
        $staff->execute([$a['user_id']]);
        if ($staff->fetchColumn()) {
            throw new HttpError(409, 'This person is already on the staff.');
        }
        db()->prepare('INSERT INTO staff_assignments (user_id, branch_id, role) VALUES (?, ?, ?)')->execute([$a['user_id'], $branchId, $role]);
        $notes = opt_str($body, 'notes');
        db()->prepare("UPDATE staff_applications SET status = 'approved', reviewed_by = ?, reviewed_at = NOW(), review_notes = ? WHERE id = ?")
            ->execute([$user['id'], $notes, $id]);
        $branch = load_branch($branchId, false);
        notify((int) $a['user_id'], 'Welcome to the team!',
            'Your application was approved: ' . POSITION_LABELS[$role] . ' at ' . $branch['name'] . '. Log out and log in again to open the staff app.');
        audit($branchId, $user['id'], 'application_approved', 'user', (int) $a['user_id'], null, null,
            $a['applicant_name'] . ' → ' . POSITION_LABELS[$role] . ' at ' . $branch['name'] . ($notes ? ' · ' . $notes : ''));
    });
    route_admin_application($id);
}

/** POST /api/admin/applications/{id}/reject {notes} */
function route_reject_application(int $id): void
{
    $user = require_manager();
    $notes = opt_str(json_body(), 'notes');
    if (!$notes) {
        throw new HttpError(422, 'Tell the applicant why.', ['notes' => 'Enter a reason.']);
    }
    tx(static function () use ($user, $id, $notes) {
        $a = load_application($id, true);
        assert_application_access($user, $a);
        if ($a['status'] !== 'pending') {
            throw new HttpError(409, 'This application was already reviewed.');
        }
        if ($a['position'] === 'branch_manager' && !is_owner($user)) {
            throw new HttpError(403, 'Only the owner reviews Branch Manager applications.');
        }
        db()->prepare("UPDATE staff_applications SET status = 'rejected', reviewed_by = ?, reviewed_at = NOW(), review_notes = ? WHERE id = ?")
            ->execute([$user['id'], $notes, $id]);
        notify((int) $a['user_id'], 'About your job application', 'Thank you for applying. We can\'t take you on right now: ' . $notes);
        audit((int) $a['branch_id'], $user['id'], 'application_rejected', 'user', (int) $a['user_id'], null, null, $a['applicant_name'] . ' · ' . $notes);
    });
    route_admin_application($id);
}
