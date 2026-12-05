<?php
// /api/auth/* — sign up, log in, log out, current user, profile, password.

function validate_profile(array $body, ?int $selfId, bool $requireEmail = true): array
{
    [$first, $middle, $last, $suffix, $errors] = name_fields($body);
    $email = strtolower(str_field($body, 'email'));
    $phone = normalize_ph_phone(str_field($body, 'phone'));

    if ($email === '' && !$requireEmail) {
        $email = null;
    } elseif (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 150) {
        $errors['email'] = 'Enter a valid email address.';
    }
    if ($phone === '') {
        $errors['phone'] = 'Enter a valid PH mobile number, e.g. 0917 123 4567.';
    }

    if (!$errors) {
        $stmt = db()->prepare('SELECT id, email, phone, password_hash FROM users WHERE (email = ? OR phone = ?) AND id <> ?');
        $stmt->execute([$email ?? '', $phone, $selfId ?? 0]);
        foreach ($stmt->fetchAll() as $row) {
            if ($email !== null && $row['email'] === $email) {
                $errors['email'] = 'This email is already registered.';
            }
            if ($row['phone'] === $phone) {
                $errors['phone'] = 'This number is already registered.';
            }
        }
    }
    return [[$first, $middle, $last, $suffix], $email, $phone, $errors];
}

function route_register(): void
{
    $body = json_body();
    $password = isset($body['password']) && is_string($body['password']) ? $body['password'] : '';

    // A phone-order customer (no password yet) can claim their account by signing up with that number.
    $claimId = null;
    $phone = normalize_ph_phone(str_field($body, 'phone'));
    if ($phone !== '') {
        $stmt = db()->prepare(
            'SELECT u.id FROM users u WHERE u.phone = ? AND u.password_hash IS NULL
               AND NOT EXISTS (SELECT 1 FROM staff_assignments sa WHERE sa.user_id = u.id)'
        );
        $stmt->execute([$phone]);
        $claimId = $stmt->fetchColumn() ?: null;
    }

    [$name, $email, $phone, $errors] = validate_profile($body, $claimId ? (int) $claimId : null);
    if (strlen($password) < 8) {
        $errors['password'] = 'Password must be at least 8 characters.';
    }
    if (empty($body['privacy_consent'])) {
        $errors['privacy_consent'] = 'Please agree to the Data Privacy notice to continue.';
    }
    fail_if($errors);

    $hash = password_hash($password, PASSWORD_DEFAULT);
    if ($claimId) {
        db()->prepare('UPDATE users SET first_name = ?, middle_name = ?, last_name = ?, suffix = ?, name_needs_review = 0, email = ?, password_hash = ?, privacy_consent_at = NOW() WHERE id = ?')
            ->execute([...$name, $email, $hash, $claimId]);
        $userId = (int) $claimId;
    } else {
        db()->prepare(
            'INSERT INTO users (first_name, middle_name, last_name, suffix, email, phone, password_hash, privacy_consent_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())'
        )->execute([...$name, $email, $phone, $hash]);
        $userId = (int) db()->lastInsertId();
    }

    login_user($userId);
    json_response(['user' => load_user($userId)], 201);
}

function route_login(): void
{
    $body = json_body();
    $login = str_field($body, 'login');
    $password = isset($body['password']) && is_string($body['password']) ? $body['password'] : '';
    if ($login === '' || $password === '') {
        throw new HttpError(422, 'Enter your email or phone and password.');
    }

    // Simple brute-force brake per session.
    start_session();
    $fails = $_SESSION['login_fails'] ?? [];
    $fails = array_values(array_filter($fails, static fn ($t) => $t > time() - 300));
    if (count($fails) >= 8) {
        throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
    }

    $phone = normalize_ph_phone($login);
    $stmt = db()->prepare(
        'SELECT id, password_hash, is_active FROM users WHERE email = ? OR (phone = ? AND ? <> \'\') LIMIT 1'
    );
    $stmt->execute([strtolower($login), $phone, $phone]);
    $row = $stmt->fetch();

    // Same message for unknown user and wrong password, so accounts can't be probed.
    if (!$row || $row['password_hash'] === null || !password_verify($password, $row['password_hash'])) {
        $fails[] = time();
        $_SESSION['login_fails'] = $fails;
        throw new HttpError(401, 'Incorrect email/phone or password.');
    }
    if (!(int) $row['is_active']) {
        throw new HttpError(403, 'This account has been deactivated. Please contact the branch.');
    }

    unset($_SESSION['login_fails']);
    login_user((int) $row['id']);
    json_response(['user' => load_user((int) $row['id'])]);
}

function route_logout(): void
{
    logout_user();
    json_response(['ok' => true]);
}

function route_me(): void
{
    json_response(['user' => current_user()]);
}

function route_update_profile(): void
{
    $user = require_login();
    [$name, $email, $phone, $errors] = validate_profile(json_body(), $user['id']);
    fail_if($errors);
    db()->prepare('UPDATE users SET first_name = ?, middle_name = ?, last_name = ?, suffix = ?, name_needs_review = 0, email = ?, phone = ? WHERE id = ?')
        ->execute([...$name, $email, $phone, $user['id']]);
    json_response(['user' => load_user($user['id'])]);
}

function route_change_password(): void
{
    $user = require_login();
    $body = json_body();
    $current = isset($body['current_password']) && is_string($body['current_password']) ? $body['current_password'] : '';
    $new = isset($body['new_password']) && is_string($body['new_password']) ? $body['new_password'] : '';

    $stmt = db()->prepare('SELECT password_hash FROM users WHERE id = ?');
    $stmt->execute([$user['id']]);
    $hash = $stmt->fetchColumn();
    $errors = [];
    if (!$hash || !password_verify($current, $hash)) {
        $errors['current_password'] = 'Current password is incorrect.';
    }
    if (strlen($new) < 8) {
        $errors['new_password'] = 'New password must be at least 8 characters.';
    }
    fail_if($errors);
    db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?')
        ->execute([password_hash($new, PASSWORD_DEFAULT), $user['id']]);
    json_response(['ok' => true]);
}

function route_delete_account(): void
{
    $user = require_role('customer');
    $body = json_body();
    $password = isset($body['password']) && is_string($body['password']) ? $body['password'] : '';
    $stmt = db()->prepare('SELECT password_hash FROM users WHERE id = ?');
    $stmt->execute([$user['id']]);
    if (!password_verify($password, (string) $stmt->fetchColumn())) {
        throw new HttpError(422, 'Password is incorrect.', ['password' => 'Password is incorrect.']);
    }
    $open = db()->prepare("SELECT COUNT(*) FROM orders WHERE customer_id = ? AND status NOT IN ('completed','cancelled')");
    $open->execute([$user['id']]);
    if ((int) $open->fetchColumn() > 0) {
        throw new HttpError(409, 'You still have open orders. Please wait until they are completed.');
    }
    // Data Privacy Act: anonymise personal data but keep sales records.
    tx(static function () use ($user) {
        db()->prepare(
            "UPDATE users SET first_name = 'Deleted', middle_name = NULL, last_name = 'customer', suffix = NULL, name_needs_review = 0, email = NULL, phone = NULL, password_hash = NULL,
                    is_active = 0 WHERE id = ?"
        )->execute([$user['id']]);
        db()->prepare(
            "UPDATE addresses SET recipient_name = 'Deleted', contact_number = '', alt_contact_number = NULL,
                    street_house = 'Removed', landmark = NULL, delivery_notes = NULL, is_deleted = 1 WHERE user_id = ?"
        )->execute([$user['id']]);
    });
    logout_user();
    json_response(['ok' => true]);
}
