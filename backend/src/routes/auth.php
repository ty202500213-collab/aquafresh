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

    $row = find_login_user($login);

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

/** The account an email or mobile number logs in to, or null. */
function find_login_user(string $login): ?array
{
    $phone = normalize_ph_phone($login);
    $stmt = db()->prepare(
        'SELECT id, phone, password_hash, is_active FROM users WHERE email = ? OR (phone = ? AND ? <> \'\') LIMIT 1'
    );
    $stmt->execute([strtolower($login), $phone, $phone]);
    return $stmt->fetch() ?: null;
}

/**
 * POST /api/auth/forgot — texts a 6-digit reset code to the account's mobile number.
 * Answers the same whether or not the account exists, so accounts can't be probed.
 */
function route_forgot_password(): void
{
    $login = str_field(json_body(), 'login');
    if ($login === '') {
        throw new HttpError(422, 'Enter your email or mobile number.', ['login' => 'Enter your email or mobile number.']);
    }
    start_session();
    $asks = array_values(array_filter($_SESSION['reset_asks'] ?? [], static fn ($t) => $t > time() - 900));
    if (count($asks) >= 5) {
        throw new HttpError(429, 'Too many requests. Please wait a few minutes and try again.');
    }
    $asks[] = time();
    $_SESSION['reset_asks'] = $asks;

    $row = find_login_user($login);
    if ($row && (int) $row['is_active'] && $row['phone'] && $row['password_hash'] !== null) {
        tx(static function () use ($row) {
            // At most 3 codes per account every 15 minutes.
            $n = db()->prepare('SELECT COUNT(*) FROM password_resets WHERE user_id = ? AND created_at > NOW() - INTERVAL 15 MINUTE');
            $n->execute([$row['id']]);
            if ((int) $n->fetchColumn() >= 3) {
                return;
            }
            // A new code replaces any earlier one.
            db()->prepare('UPDATE password_resets SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL')->execute([$row['id']]);
            $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
            db()->prepare('INSERT INTO password_resets (user_id, code_hash, expires_at) VALUES (?, ?, NOW() + INTERVAL 10 MINUTE)')
                ->execute([$row['id'], password_hash($code, PASSWORD_DEFAULT)]);
            $text = "AquaFresh: Your password reset code is $code. It expires in 10 minutes. Never share this code with anyone.";
            queue_sms((int) $row['id'], $row['phone'], $text, 'password_reset', null, str_replace($code, '******', $text));
        });
    }
    json_response(['ok' => true]);
}

/** POST /api/auth/reset — sets a new password with the texted code (5 wrong tries cancel the code). */
function route_reset_password(): void
{
    $body = json_body();
    $login = str_field($body, 'login');
    $code = preg_replace('/\D+/', '', str_field($body, 'code'));
    $new = isset($body['new_password']) && is_string($body['new_password']) ? $body['new_password'] : '';
    $errors = [];
    if (strlen($code) !== 6) {
        $errors['code'] = 'Enter the 6-digit code from the text.';
    }
    if (strlen($new) < 8) {
        $errors['new_password'] = 'Password must be at least 8 characters.';
    }
    fail_if($errors);

    $row = $login === '' ? null : find_login_user($login);
    $ok = tx(static function () use ($row, $code, $new) {
        if (!$row || !(int) $row['is_active'] || $row['password_hash'] === null) {
            return false;
        }
        $s = db()->prepare(
            'SELECT * FROM password_resets WHERE user_id = ? AND used_at IS NULL AND expires_at > NOW() ORDER BY id DESC LIMIT 1 FOR UPDATE'
        );
        $s->execute([$row['id']]);
        $r = $s->fetch();
        if (!$r) {
            return false;
        }
        if (!password_verify($code, $r['code_hash'])) {
            $tries = (int) $r['attempts'] + 1;
            db()->prepare('UPDATE password_resets SET attempts = ?, used_at = IF(? >= 5, NOW(), NULL) WHERE id = ?')
                ->execute([$tries, $tries, $r['id']]);
            return false;
        }
        db()->prepare('UPDATE password_resets SET used_at = NOW() WHERE id = ?')->execute([$r['id']]);
        db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash($new, PASSWORD_DEFAULT), $row['id']]);
        notify((int) $row['id'], 'Password changed',
            'Your password was reset with a code sent to your phone. If this wasn\'t you, contact the branch right away.');
        return true;
    });
    if (!$ok) {
        throw new HttpError(422, 'That code is wrong or has expired. Check the text or request a new code.', ['code' => 'Wrong or expired code.']);
    }
    json_response(['ok' => true]);
}

/** PUT /api/auth/sms-updates — turns order text messages on or off. */
function route_sms_updates(): void
{
    $user = require_login();
    $on = bool_field(json_body(), 'enabled', true);
    db()->prepare('UPDATE users SET sms_updates = ? WHERE id = ?')->execute([$on ? 1 : 0, $user['id']]);
    json_response(['user' => load_user($user['id'])]);
}
