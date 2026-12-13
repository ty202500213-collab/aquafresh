<?php
// Front controller: every /api/* request lands here.
//
// Dev:    php -S localhost:8000 -t backend/public backend/public/index.php
// Apache: point a vhost/alias at backend/public (the .htaccess rewrites to this file)

declare(strict_types=1);

$config = require __DIR__ . '/../config/config.php';
date_default_timezone_set($config['timezone']);

require __DIR__ . '/../src/http.php';
require __DIR__ . '/../src/db.php';
require __DIR__ . '/../src/auth.php';
require __DIR__ . '/../src/domain.php';
require __DIR__ . '/../src/sms.php';
require __DIR__ . '/../src/routes/auth.php';
require __DIR__ . '/../src/routes/catalog.php';
require __DIR__ . '/../src/routes/customer.php';
require __DIR__ . '/../src/routes/admin_orders.php';
require __DIR__ . '/../src/routes/trips.php';
require __DIR__ . '/../src/routes/manage.php';
require __DIR__ . '/../src/routes/messages.php';
require __DIR__ . '/../src/routes/money.php';
require __DIR__ . '/../src/routes/applications.php';

apply_cors($config['allowed_origins']);
header('X-Content-Type-Options: nosniff');

$method = $_SERVER['REQUEST_METHOD'];
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// Everything from "/api" onward, so this works no matter which folder the API is served from.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
$apiPos = strpos($path, '/api/');
$path = $apiPos === false ? $path : substr($path, $apiPos);
$path = rtrim($path, '/') ?: '/';

$r = new Router();

$r->add('GET', '/api/health', static function () {
    db()->query('SELECT 1');
    json_response(['ok' => true, 'time' => date('c')]);
});

// Auth & account
$r->add('POST', '/api/auth/register', 'route_register');
$r->add('POST', '/api/auth/login', 'route_login');
$r->add('POST', '/api/auth/logout', 'route_logout');
$r->add('GET', '/api/auth/me', 'route_me');
$r->add('PUT', '/api/auth/profile', 'route_update_profile');
$r->add('PUT', '/api/auth/password', 'route_change_password');
$r->add('POST', '/api/auth/delete-account', 'route_delete_account');
$r->add('POST', '/api/auth/forgot', 'route_forgot_password');
$r->add('POST', '/api/auth/reset', 'route_reset_password');
$r->add('PUT', '/api/auth/sms-updates', 'route_sms_updates');

// Public catalogue
$r->add('GET', '/api/products', 'route_products');
$r->add('GET', '/api/branches', 'route_branches');
$r->add('GET', '/api/uploads/{name}', 'route_upload');

// Customer
$r->add('GET', '/api/addresses', 'route_addresses');
$r->add('POST', '/api/addresses', 'route_create_address');
$r->add('PUT', '/api/addresses/{id}', 'route_update_address');
$r->add('DELETE', '/api/addresses/{id}', 'route_delete_address');
$r->add('POST', '/api/addresses/{id}/default', 'route_default_address');
$r->add('POST', '/api/orders/quote', 'route_quote');
$r->add('GET', '/api/orders', 'route_my_orders');
$r->add('POST', '/api/orders', 'route_place_order');
$r->add('GET', '/api/orders/{id}', 'route_order_detail');
$r->add('POST', '/api/orders/{id}/cancel', 'route_cancel_my_order');
$r->add('POST', '/api/orders/{id}/gcash', 'route_gcash_proof');
$r->add('POST', '/api/orders/{id}/feedback', 'route_feedback');
$r->add('GET', '/api/me/summary', 'route_customer_summary');
$r->add('GET', '/api/me/applications', 'route_my_applications');
$r->add('POST', '/api/me/applications', 'route_apply');
$r->add('GET', '/api/orders/{id}/messages', 'route_order_messages');
$r->add('POST', '/api/orders/{id}/messages', 'route_send_message');

// Notifications (everyone)
$r->add('GET', '/api/notifications', 'route_notifications');
$r->add('GET', '/api/notifications/count', 'route_notifications_count');
$r->add('POST', '/api/notifications/read', 'route_notifications_read');

// Admin: orders & customers
$r->add('GET', '/api/admin/dashboard', 'route_admin_dashboard');
$r->add('GET', '/api/admin/orders', 'route_admin_orders');
$r->add('POST', '/api/admin/orders', 'route_admin_create_order');
$r->add('POST', '/api/admin/orders/quote', 'route_admin_quote');
$r->add('GET', '/api/admin/orders/{id}', 'route_admin_order_detail');
$r->add('POST', '/api/admin/orders/{id}/status', 'route_admin_order_status');
$r->add('POST', '/api/admin/orders/{id}/payment', 'route_admin_order_payment');
$r->add('POST', '/api/admin/orders/{id}/cancel', 'route_admin_order_cancel');
$r->add('GET', '/api/admin/customers', 'route_admin_customers');
$r->add('POST', '/api/admin/customers', 'route_admin_create_customer');
$r->add('GET', '/api/admin/customers/{id}', 'route_admin_customer');
$r->add('PUT', '/api/admin/customers/{id}/name', 'route_admin_customer_name');
$r->add('POST', '/api/admin/customers/{id}/addresses', 'route_admin_customer_address');

// Admin: trips & remittances
$r->add('GET', '/api/admin/trips', 'route_admin_trips');
$r->add('POST', '/api/admin/trips', 'route_create_trip');
$r->add('GET', '/api/admin/trip-candidates', 'route_trip_candidates');
$r->add('GET', '/api/admin/crew', 'route_crew_options');
$r->add('GET', '/api/admin/trips/{id}', 'route_admin_trip');
$r->add('PUT', '/api/admin/trips/{id}', 'route_update_trip');
$r->add('POST', '/api/admin/trips/{id}/stops', 'route_trip_add_stops');
$r->add('DELETE', '/api/admin/trips/{id}/stops/{stopId}', 'route_trip_remove_stop');
$r->add('POST', '/api/admin/trips/{id}/reorder', 'route_trip_reorder');
$r->add('POST', '/api/admin/trips/{id}/start', 'route_admin_start_trip');
$r->add('POST', '/api/admin/trips/{id}/finish', 'route_admin_finish_trip');
$r->add('POST', '/api/admin/trips/{id}/cancel', 'route_cancel_trip');
$r->add('POST', '/api/admin/trips/{id}/remittance', 'route_record_remittance');
$r->add('POST', '/api/admin/trips/{id}/remittance/verify', 'route_verify_remittance');
$r->add('GET', '/api/admin/remittances', 'route_remittances');
$r->add('GET', '/api/admin/dispatch', 'route_dispatch');

// Admin: money & audit
$r->add('GET', '/api/admin/audit', 'route_audit_log');
$r->add('GET', '/api/admin/cash-closing', 'route_cash_closing');
$r->add('POST', '/api/admin/cash-closing', 'route_close_day');
$r->add('GET', '/api/admin/cash-closings', 'route_cash_closings');
$r->add('POST', '/api/admin/cash-closings/{id}/review', 'route_review_closing');

// Admin: job applications
$r->add('GET', '/api/admin/applications', 'route_admin_applications');
$r->add('GET', '/api/admin/applications/{id}', 'route_admin_application');
$r->add('POST', '/api/admin/applications/{id}/approve', 'route_approve_application');
$r->add('POST', '/api/admin/applications/{id}/reject', 'route_reject_application');

// Admin: management
$r->add('GET', '/api/admin/staff', 'route_staff_list');
$r->add('POST', '/api/admin/staff', 'route_staff_create');
$r->add('PUT', '/api/admin/staff/{id}', 'route_staff_update');
$r->add('GET', '/api/admin/branches', 'route_admin_branches');
$r->add('POST', '/api/admin/branches', 'route_branch_create');
$r->add('PUT', '/api/admin/branches/{id}', 'route_branch_update');
$r->add('GET', '/api/admin/products', 'route_admin_products');
$r->add('POST', '/api/admin/products', 'route_product_create');
$r->add('PUT', '/api/admin/products/{id}', 'route_product_update');
$r->add('GET', '/api/admin/inventory', 'route_inventory');
$r->add('POST', '/api/admin/inventory/adjust', 'route_inventory_adjust');
$r->add('POST', '/api/admin/inventory/settings', 'route_inventory_settings');
$r->add('GET', '/api/admin/gallons', 'route_gallons');
$r->add('POST', '/api/admin/gallons/adjust', 'route_gallons_adjust');
$r->add('GET', '/api/admin/reports', 'route_reports');
$r->add('GET', '/api/admin/reports/export', 'route_reports_export');
$r->add('GET', '/api/admin/overview', 'route_owner_overview');
$r->add('GET', '/api/admin/feedback', 'route_feedback_list');

// Driver / crew
$r->add('GET', '/api/driver/trips', 'route_driver_trips');
$r->add('GET', '/api/driver/trips/{id}', 'route_driver_trip');
$r->add('POST', '/api/driver/trips/{id}/start', 'route_driver_start');
$r->add('POST', '/api/driver/trips/{id}/filled', 'route_driver_report_filled');
$r->add('POST', '/api/driver/trips/{id}/finish', 'route_driver_finish');
$r->add('POST', '/api/driver/trips/{id}/remittance', 'route_driver_remittance');
$r->add('POST', '/api/stops/{id}/done', 'route_stop_done');
$r->add('POST', '/api/stops/{id}/fail', 'route_stop_fail');

try {
    $r->dispatch($method, $path);
} catch (HttpError $e) {
    json_response(['error' => $e->getMessage(), 'fields' => $e->details ?: null], $e->status);
} catch (Throwable $e) {
    if (db_in_transaction()) {
        db()->rollBack();
    }
    error_log((string) $e);
    json_response(['error' => 'Something went wrong on the server.'], 500);
}

function db_in_transaction(): bool
{
    try {
        return db()->inTransaction();
    } catch (Throwable $e) {
        return false;
    }
}
