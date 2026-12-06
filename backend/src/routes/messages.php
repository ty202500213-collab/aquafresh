<?php
// In-app chat per order ("Messenger" style) between the customer and the station side
// (branch staff and the trip crew). New messages also create a notification for the other side.

function message_side(array $user): string
{
    return $user['role'] === 'customer' ? 'customer' : 'station';
}

function message_payload(array $m, int $viewerId): array
{
    return [
        'id' => (int) $m['id'],
        'body' => $m['body'],
        'side' => $m['sender_side'],
        'sender_name' => $m['sender_name'],
        // Sent from the customer side = a customer message, even if that person was hired later.
        'sender_role' => $m['sender_side'] === 'customer' ? 'customer' : $m['sender_role'],
        'mine' => (int) $m['sender_id'] === $viewerId,
        'created_at' => $m['created_at'],
    ];
}

/** GET /api/orders/{id}/messages?after=ID — thread (or only newer messages) and marks them seen. */
function route_order_messages(int $orderId): void
{
    $user = require_login();
    $o = authorize_order_view($user, $orderId);
    $after = query_int('after') ?? 0;
    $stmt = db()->prepare(
        "SELECT m.*, u.full_name AS sender_name,
                COALESCE((SELECT sa.role FROM staff_assignments sa WHERE sa.user_id = m.sender_id AND sa.is_active = 1
                           ORDER BY FIELD(sa.role,'owner','branch_manager','delivery_staff') LIMIT 1), 'customer') AS sender_role
           FROM order_messages m JOIN users u ON u.id = m.sender_id
          WHERE m.order_id = ? AND m.id > ? ORDER BY m.id LIMIT 300"
    );
    $stmt->execute([$orderId, $after]);
    $rows = $stmt->fetchAll();

    $col = message_side($user) === 'customer' ? 'seen_by_customer' : 'seen_by_station';
    $other = message_side($user) === 'customer' ? 'station' : 'customer';
    db()->prepare("UPDATE order_messages SET $col = 1 WHERE order_id = ? AND sender_side = ? AND $col = 0")
        ->execute([$orderId, $other]);

    // Who the viewer is talking to, for the chat header.
    $peer = null;
    if (message_side($user) === 'station') {
        $c = db()->prepare(
            'SELECT COALESCE(a.recipient_name, u.full_name, o.customer_name) AS name, COALESCE(a.contact_number, u.phone) AS phone
               FROM orders o LEFT JOIN users u ON u.id = o.customer_id LEFT JOIN addresses a ON a.id = o.address_id WHERE o.id = ?'
        );
        $c->execute([$orderId]);
        $peer = $c->fetch();
    } else {
        $b = db()->prepare('SELECT name, contact_number AS phone FROM branches WHERE id = ?');
        $b->execute([$o['branch_id']]);
        $peer = $b->fetch();
    }

    json_response([
        'order' => ['id' => (int) $o['id'], 'order_no' => $o['order_no'], 'status' => $o['status']],
        'peer' => $peer ? ['name' => $peer['name'], 'phone' => $peer['phone']] : null,
        'can_send' => (bool) $o['customer_id'],
        'messages' => array_map(static fn ($m) => message_payload($m, $user['id']), $rows),
    ]);
}

/** POST /api/orders/{id}/messages {body} */
function route_send_message(int $orderId): void
{
    $user = require_login();
    $o = authorize_order_view($user, $orderId);
    if (!$o['customer_id']) {
        throw new HttpError(409, 'This walk-in order has no customer account to message.');
    }
    $body = trim(preg_replace('/[ \t]+/', ' ', str_field(json_body(), 'body')));
    if ($body === '') {
        throw new HttpError(422, 'Type a message.', ['body' => 'Type a message.']);
    }
    if (mb_strlen($body) > 1000) {
        throw new HttpError(422, 'Message is too long (1000 characters max).', ['body' => 'Too long.']);
    }
    // Light flood protection: max 20 messages per minute per user.
    $rate = db()->prepare('SELECT COUNT(*) FROM order_messages WHERE sender_id = ? AND created_at > NOW() - INTERVAL 1 MINUTE');
    $rate->execute([$user['id']]);
    if ((int) $rate->fetchColumn() >= 20) {
        throw new HttpError(429, 'You are sending messages too fast. Please wait a moment.');
    }

    $side = message_side($user);
    db()->prepare(
        'INSERT INTO order_messages (order_id, sender_id, sender_side, body, seen_by_customer, seen_by_station) VALUES (?, ?, ?, ?, ?, ?)'
    )->execute([$orderId, $user['id'], $side, $body, $side === 'customer' ? 1 : 0, $side === 'station' ? 1 : 0]);
    $id = (int) db()->lastInsertId();

    $preview = mb_strimwidth($body, 0, 120, '…');
    if ($side === 'station') {
        $who = $user['role'] === 'delivery_staff' ? 'your delivery crew' : 'AquaFresh';
        notify((int) $o['customer_id'], 'Message from ' . $who, $user['full_name'] . ': ' . $preview, $orderId);
    } else {
        notify_message_station($o, $user['full_name'] . ': ' . $preview);
    }

    $stmt = db()->prepare(
        "SELECT m.*, u.full_name AS sender_name, ? AS sender_role FROM order_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?"
    );
    $stmt->execute([$user['role'], $id]);
    json_response(['message' => message_payload($stmt->fetch(), $user['id'])], 201);
}

/** Customer replies go to the crew of the order's active trip; if none, to the branch staff. */
function notify_message_station(array $o, string $text): void
{
    $crew = db()->prepare(
        "SELECT DISTINCT c.user_id, t.id AS trip_id FROM trip_stops s JOIN trips t ON t.id = s.trip_id JOIN trip_crew c ON c.trip_id = t.id
           JOIN users u ON u.id = c.user_id
          WHERE s.order_id = ? AND t.status IN ('planned','on_the_way') AND u.password_hash IS NOT NULL"
    );
    $crew->execute([$o['id']]);
    $title = 'Customer message · ' . $o['order_no'];
    foreach ($crew->fetchAll() as $c) {
        notify((int) $c['user_id'], $title, $text, (int) $o['id'], (int) $c['trip_id']);
    }
    notify_branch_staff((int) $o['branch_id'], $title, $text, (int) $o['id']);
}

/** Unread chat counts per order for the current user (used for badges). */
function unread_message_counts(array $user, array $orderIds): array
{
    if (!$orderIds) {
        return [];
    }
    $side = message_side($user);
    $col = $side === 'customer' ? 'seen_by_customer' : 'seen_by_station';
    $other = $side === 'customer' ? 'station' : 'customer';
    $in = implode(',', array_fill(0, count($orderIds), '?'));
    $stmt = db()->prepare(
        "SELECT order_id, COUNT(*) AS n FROM order_messages
          WHERE order_id IN ($in) AND sender_side = ? AND $col = 0 GROUP BY order_id"
    );
    $stmt->execute([...array_map('intval', $orderIds), $other]);
    $out = [];
    foreach ($stmt->fetchAll() as $r) {
        $out[(int) $r['order_id']] = (int) $r['n'];
    }
    return $out;
}
