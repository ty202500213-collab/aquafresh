<?php
// Small JSON / request helpers shared by every route.

class HttpError extends Exception
{
    public int $status;
    public array $details;

    public function __construct(int $status, string $message, array $details = [])
    {
        parent::__construct($message);
        $this->status = $status;
        $this->details = $details;
    }
}

function json_response($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

/** Request body: decoded JSON, or $_POST for multipart/form uploads. */
function json_body(): array
{
    static $cached = null;
    if ($cached !== null) {
        return $cached;
    }
    $type = $_SERVER['CONTENT_TYPE'] ?? '';
    if (stripos($type, 'multipart/form-data') !== false || stripos($type, 'application/x-www-form-urlencoded') !== false) {
        return $cached = $_POST;
    }
    $raw = file_get_contents('php://input');
    if ($raw === '' || $raw === false) {
        return $cached = [];
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        throw new HttpError(400, 'Request body must be valid JSON.');
    }
    return $cached = $data;
}

/** Trimmed string field from a request body. */
function str_field(array $body, string $key): string
{
    return isset($body[$key]) && is_scalar($body[$key]) ? trim((string) $body[$key]) : '';
}

const NAME_SUFFIXES = ['Jr.', 'Sr.', 'II', 'III', 'IV', 'V'];

/**
 * First / middle (optional) / last / suffix (optional) name from a request body.
 * Returns [first, middle|null, last, suffix|null, errors]; error keys get $errPrefix (e.g. "new_customer.").
 */
function name_fields(array $body, string $errPrefix = ''): array
{
    $clean = static fn (string $k) => preg_replace('/\s+/u', ' ', str_field($body, $k));
    $first = $clean('first_name');
    $middle = $clean('middle_name');
    $last = $clean('last_name');
    $suffix = $clean('suffix');
    $errors = [];
    if ($first === '' || mb_strlen($first) > 60) {
        $errors[$errPrefix . 'first_name'] = 'Enter the first name.';
    }
    if (mb_strlen($middle) > 60) {
        $errors[$errPrefix . 'middle_name'] = 'Middle name is too long.';
    }
    if ($last === '' || mb_strlen($last) > 60) {
        $errors[$errPrefix . 'last_name'] = 'Enter the last name.';
    }
    if ($suffix !== '') {
        // Accept "jr", "JR.", "iii" etc. and store the standard spelling.
        $match = null;
        foreach (NAME_SUFFIXES as $s) {
            if (strcasecmp(rtrim($suffix, '.'), rtrim($s, '.')) === 0) {
                $match = $s;
            }
        }
        if ($match === null) {
            $errors[$errPrefix . 'suffix'] = 'Choose Jr., Sr., II, III, IV or V.';
        }
        $suffix = $match ?? '';
    }
    return [$first, $middle === '' ? null : $middle, $last, $suffix === '' ? null : $suffix, $errors];
}

/**
 * Server-side paging from ?page= and ?page_size= (10, 25, 50 or 100).
 * Returns [page, perPage, offset].
 */
function page_params(int $defaultSize = 25): array
{
    $per = query_int('page_size') ?? $defaultSize;
    if (!in_array($per, [10, 25, 50, 100], true)) {
        $per = $defaultSize;
    }
    $page = max(1, query_int('page') ?? 1);
    return [$page, $per, ($page - 1) * $per];
}

/** Paging block for list responses. */
function page_meta(int $page, int $per, int $total): array
{
    return ['total' => $total, 'page' => $page, 'page_size' => $per, 'pages' => max(1, (int) ceil($total / $per))];
}

/** "%text%" for LIKE, with % and _ escaped. */
function like_param(string $q): string
{
    return '%' . str_replace(['\\', '%', '_'], ['\\\\', '\%', '\_'], $q) . '%';
}

/** Optional string: null when empty. */
function opt_str(array $body, string $key, int $max = 255): ?string
{
    $v = str_field($body, $key);
    if ($v === '') {
        return null;
    }
    return mb_substr($v, 0, $max);
}

function int_field(array $body, string $key, ?int $default = null): ?int
{
    if (!isset($body[$key]) || $body[$key] === '' || $body[$key] === null) {
        return $default;
    }
    if (is_bool($body[$key])) {
        return $body[$key] ? 1 : 0;
    }
    if (!is_numeric($body[$key])) {
        return $default;
    }
    return (int) $body[$key];
}

function num_field(array $body, string $key, ?float $default = null): ?float
{
    if (!isset($body[$key]) || $body[$key] === '' || !is_numeric($body[$key])) {
        return $default;
    }
    return (float) $body[$key];
}

function bool_field(array $body, string $key, bool $default = false): bool
{
    if (!array_key_exists($key, $body)) {
        return $default;
    }
    $v = $body[$key];
    return $v === true || $v === 1 || $v === '1' || $v === 'true' || $v === 'on';
}

function query_param(string $key): string
{
    return isset($_GET[$key]) && is_scalar($_GET[$key]) ? trim((string) $_GET[$key]) : '';
}

function query_int(string $key): ?int
{
    $v = query_param($key);
    return $v !== '' && ctype_digit($v) ? (int) $v : null;
}

function query_date(string $key, ?string $default = null): ?string
{
    $v = query_param($key);
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) ? $v : $default;
}

function valid_date(string $v): bool
{
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m)) {
        return false;
    }
    return checkdate((int) $m[2], (int) $m[3], (int) $m[1]);
}

function valid_time(string $v): bool
{
    return (bool) preg_match('/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/', $v);
}

/** Throws 422 with field errors if any. */
function fail_if(array $errors, string $message = 'Please fix the highlighted fields.'): void
{
    if ($errors) {
        throw new HttpError(422, $message, $errors);
    }
}

function money($v): float
{
    return round((float) $v, 2);
}

function apply_cors(array $allowedOrigins): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin !== '' && in_array($origin, $allowedOrigins, true)) {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Access-Control-Allow-Credentials: true');
        header('Access-Control-Allow-Headers: Content-Type');
        header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
        header('Vary: Origin');
    }
}

/**
 * Tiny router. Patterns look like "/api/orders/{id}"; {id}-style params ending in "id"
 * match digits, others match one path segment. Handlers receive params in order.
 */
class Router
{
    private array $routes = [];

    public function add(string $method, string $pattern, callable $handler): void
    {
        $regex = preg_replace_callback('/\{(\w+)\}/', static function ($m) {
            return preg_match('/id$/i', $m[1]) ? '(\d+)' : '([^/]+)';
        }, $pattern);
        $this->routes[] = [$method, '#^' . $regex . '$#', $handler];
    }

    public function dispatch(string $method, string $path): void
    {
        $pathMatched = false;
        foreach ($this->routes as [$m, $regex, $handler]) {
            if (!preg_match($regex, $path, $params)) {
                continue;
            }
            $pathMatched = true;
            if ($m !== $method) {
                continue;
            }
            array_shift($params);
            $args = array_map(static fn ($p) => ctype_digit($p) ? (int) $p : urldecode($p), $params);
            $handler(...$args);
            return;
        }
        throw $pathMatched ? new HttpError(405, 'Method not allowed.') : new HttpError(404, 'Not found.');
    }
}
