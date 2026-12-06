<?php
// Session-based login and role checks.
//
// Roles come from staff_assignments. A user with no active assignment is a customer.
// When a user holds several roles, the highest one decides which portal they see.

const ROLE_PRIORITY = ['owner', 'branch_manager', 'delivery_staff'];

function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    session_name('aquafresh_sid');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => '/',
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    session_start();
}

/** Full user payload sent to the front end (never includes the password hash). */
function load_user(int $userId): ?array
{
    $stmt = db()->prepare(
        'SELECT id, full_name, first_name, middle_name, last_name, suffix, name_needs_review, email, phone, sms_updates, is_active FROM users WHERE id = ?'
    );
    $stmt->execute([$userId]);
    $user = $stmt->fetch();
    if (!$user || !(int) $user['is_active']) {
        return null;
    }

    $stmt = db()->prepare(
        'SELECT sa.branch_id, b.name AS branch_name, sa.role
           FROM staff_assignments sa
           LEFT JOIN branches b ON b.id = sa.branch_id
          WHERE sa.user_id = ? AND sa.is_active = 1'
    );
    $stmt->execute([$userId]);
    $assignments = $stmt->fetchAll();

    $role = 'customer';
    foreach (ROLE_PRIORITY as $candidate) {
        if (in_array($candidate, array_column($assignments, 'role'), true)) {
            $role = $candidate;
            break;
        }
    }

    return [
        'id' => (int) $user['id'],
        'full_name' => $user['full_name'],
        'first_name' => $user['first_name'],
        'middle_name' => $user['middle_name'],
        'last_name' => $user['last_name'],
        'suffix' => $user['suffix'],
        'name_needs_review' => (bool) $user['name_needs_review'],
        'email' => $user['email'],
        'phone' => $user['phone'],
        'sms_updates' => (bool) $user['sms_updates'],
        'role' => $role,
        'assignments' => array_map(static fn ($a) => [
            'branch_id' => $a['branch_id'] === null ? null : (int) $a['branch_id'],
            'branch_name' => $a['branch_name'] ?? 'All branches',
            'role' => $a['role'],
        ], $assignments),
    ];
}

function current_user(): ?array
{
    start_session();
    if (empty($_SESSION['user_id'])) {
        return null;
    }
    $user = load_user((int) $_SESSION['user_id']);
    if ($user === null) {
        // Account was deactivated or deleted since login.
        $_SESSION = [];
        session_destroy();
    }
    return $user;
}

function require_login(): array
{
    $user = current_user();
    if ($user === null) {
        throw new HttpError(401, 'Please log in first.');
    }
    return $user;
}

/** Throws 403 unless the logged-in user holds one of the given roles. */
function require_role(string ...$roles): array
{
    $user = require_login();
    if (!in_array($user['role'], $roles, true)) {
        throw new HttpError(403, 'You do not have access to this action.');
    }
    return $user;
}

function login_user(int $userId): void
{
    start_session();
    session_regenerate_id(true);
    $_SESSION['user_id'] = $userId;
    db()->prepare('UPDATE users SET last_login_at = NOW() WHERE id = ?')->execute([$userId]);
}

const STAFF_ROLES = ['owner', 'branch_manager'];

function is_owner(array $user): bool
{
    return $user['role'] === 'owner';
}

/**
 * Branch ids this staff member may manage, or null for "every branch" (owner).
 * Only admin-panel roles count (owner / branch_manager).
 */
function staff_branch_ids(array $user): ?array
{
    if (is_owner($user)) {
        return null;
    }
    $ids = [];
    foreach ($user['assignments'] as $a) {
        if ($a['branch_id'] !== null && $a['role'] === 'branch_manager') {
            $ids[] = (int) $a['branch_id'];
        }
    }
    return array_values(array_unique($ids));
}

/** Role this user holds at a specific branch (highest), or null. Owner counts everywhere. */
function role_at_branch(array $user, int $branchId): ?string
{
    if (is_owner($user)) {
        return 'owner';
    }
    foreach (ROLE_PRIORITY as $r) {
        foreach ($user['assignments'] as $a) {
            if ($a['role'] === $r && (int) $a['branch_id'] === $branchId) {
                return $r;
            }
        }
    }
    return null;
}

function assert_branch_access(array $user, int $branchId): void
{
    $ids = staff_branch_ids($user);
    if ($ids !== null && !in_array($branchId, $ids, true)) {
        throw new HttpError(403, 'You do not have access to this branch.');
    }
}

/**
 * SQL fragment limiting a branch column to the user's branches, plus an optional
 * ?branch_id= filter. Appends bind values to $params.
 */
function branch_scope_sql(array $user, string $column, array &$params, ?int $filterBranch = null): string
{
    $ids = staff_branch_ids($user);
    if ($filterBranch !== null) {
        if ($ids !== null && !in_array($filterBranch, $ids, true)) {
            throw new HttpError(403, 'You do not have access to this branch.');
        }
        $params[] = $filterBranch;
        return " AND $column = ?";
    }
    if ($ids === null) {
        return '';
    }
    if (!$ids) {
        return ' AND 1 = 0';
    }
    foreach ($ids as $id) {
        $params[] = $id;
    }
    return " AND $column IN (" . implode(',', array_fill(0, count($ids), '?')) . ')';
}

function logout_user(): void
{
    start_session();
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $p = session_get_cookie_params();
        setcookie(session_name(), '', time() - 3600, $p['path'], $p['domain'], $p['secure'], $p['httponly']);
    }
    session_destroy();
}
