<?php
// Text messages (SMS).
//
// A text is queued inside the request's database transaction, so it disappears if the request
// fails, and is sent after the response. Every text is kept in sms_messages with its status.
//   driver 'log'       → appended to backend/storage/sms-outbox.log (default; free, for testing)
//   driver 'semaphore' → sent through https://semaphore.co (needs SEMAPHORE_API_KEY)

function sms_config(): array
{
    return $GLOBALS['config']['sms'] ?? ['driver' => 'log'];
}

/**
 * Queues a text to a Philippine mobile number. $stored replaces the body in the database
 * (used to keep reset codes out of it). Returns false when the number isn't a valid 09XX number.
 */
function queue_sms(?int $userId, string $phone, string $body, string $purpose = 'order_update', ?int $orderId = null, ?string $stored = null): bool
{
    $phone = normalize_ph_phone($phone);
    if ($phone === '') {
        return false;
    }
    db()->prepare('INSERT INTO sms_messages (user_id, order_id, phone, purpose, body) VALUES (?, ?, ?, ?, ?)')
        ->execute([$userId, $orderId, $phone, $purpose, mb_substr($stored ?? $body, 0, 480)]);
    $GLOBALS['sms_outbox'][(int) db()->lastInsertId()] = $body;
    static $registered = false;
    if (!$registered) {
        $registered = true;
        register_shutdown_function('flush_sms_outbox');
    }
    return true;
}

/** Order update for a customer, unless they turned texts off. */
function sms_customer(?int $userId, string $text, ?int $orderId = null): void
{
    if (!$userId) {
        return;
    }
    $stmt = db()->prepare('SELECT phone, sms_updates, is_active FROM users WHERE id = ?');
    $stmt->execute([$userId]);
    $u = $stmt->fetch();
    if (!$u || !$u['phone'] || !(int) $u['sms_updates'] || !(int) $u['is_active']) {
        return;
    }
    queue_sms($userId, $u['phone'], 'AquaFresh: ' . $text, 'order_update', $orderId);
}

/** Runs after the response: sends the texts whose rows were committed. */
function flush_sms_outbox(): void
{
    $out = $GLOBALS['sms_outbox'] ?? [];
    $GLOBALS['sms_outbox'] = [];
    if (!$out) {
        return;
    }
    if (function_exists('fastcgi_finish_request')) {
        fastcgi_finish_request();
    }
    try {
        $ids = array_keys($out);
        $stmt = db()->prepare("SELECT id, phone FROM sms_messages WHERE status = 'queued' AND id IN ("
            . implode(',', array_fill(0, count($ids), '?')) . ')');
        $stmt->execute($ids);
        foreach ($stmt->fetchAll() as $row) {
            [$status, $ref, $error] = sms_send($row['phone'], $out[(int) $row['id']]);
            db()->prepare('UPDATE sms_messages SET status = ?, provider_ref = ?, error = ?, sent_at = NOW() WHERE id = ?')
                ->execute([$status, $ref, $error === null ? null : mb_substr($error, 0, 255), $row['id']]);
        }
    } catch (Throwable $e) {
        error_log('SMS: ' . $e->getMessage());
    }
}

/** Sends one text. Returns [status, provider reference, error]. */
function sms_send(string $phone, string $text): array
{
    $c = sms_config();
    if (($c['driver'] ?? 'log') === 'semaphore') {
        $key = (string) ($c['semaphore_api_key'] ?? '');
        if ($key === '') {
            return ['failed', null, 'SEMAPHORE_API_KEY is not set.'];
        }
        $fields = ['apikey' => $key, 'number' => $phone, 'message' => $text];
        if (!empty($c['sender_name'])) {
            $fields['sendername'] = $c['sender_name'];
        }
        $ctx = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/x-www-form-urlencoded\r\n",
            'content' => http_build_query($fields),
            'timeout' => 10,
            'ignore_errors' => true,
        ]]);
        $res = @file_get_contents('https://api.semaphore.co/api/v4/messages', false, $ctx);
        if ($res === false) {
            return ['failed', null, 'Could not reach Semaphore.'];
        }
        $json = json_decode($res, true);
        $first = is_array($json) && isset($json[0]) && is_array($json[0]) ? $json[0] : null;
        if ($first && isset($first['message_id'])) {
            return ['sent', (string) $first['message_id'], null];
        }
        return ['failed', null, $res];
    }
    // Test mode: write the text to a log file instead of sending it.
    $dir = getenv('SMS_LOG_DIR') ?: __DIR__ . '/../storage';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    @file_put_contents($dir . '/sms-outbox.log', '[' . date('Y-m-d H:i:s') . "] to $phone\n$text\n\n", FILE_APPEND | LOCK_EX);
    return ['logged', null, null];
}
