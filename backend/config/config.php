<?php
// Database + app settings. Values can be overridden with environment variables.
$env = static function (string $key, string $default): string {
    $value = getenv($key);
    return $value === false ? $default : $value;
};

return [
    'db' => [
        'host' => $env('DB_HOST', '127.0.0.1'),
        'port' => $env('DB_PORT', '3306'),
        'name' => $env('DB_NAME', 'water_station'),
        'user' => $env('DB_USER', 'root'),
        'pass' => $env('DB_PASS', ''),   // XAMPP default: root with no password
    ],
    // Front-end origins allowed to call the API directly (the Vite dev proxy doesn't need this).
    'allowed_origins' => ['http://localhost:5173', 'http://127.0.0.1:5173'],
    'timezone' => 'Asia/Manila',
    // Text messages. driver 'log' (default) writes them to backend/storage/sms-outbox.log instead of
    // sending, for testing. driver 'semaphore' sends real SMS through https://semaphore.co: set
    // SMS_DRIVER=semaphore and SEMAPHORE_API_KEY (and SEMAPHORE_SENDER once your sender name is approved).
    'sms' => [
        'driver' => $env('SMS_DRIVER', 'log'),
        'semaphore_api_key' => $env('SEMAPHORE_API_KEY', ''),
        'sender_name' => $env('SEMAPHORE_SENDER', ''),
    ],
];
