<?php
declare(strict_types=1);

/**
 * FireCracker Product API
 * ------------------------------------------------------------------
 * A small file-backed REST API that lets products-admin.html perform
 * real create / update / delete operations against product.json, so
 * changes made in the admin panel are visible to every visitor of the
 * storefront (not just saved to one browser's localStorage).
 *
 *   GET    api/products.php               -> whole catalogue (same shape as product.json)
 *   GET    api/products.php?id=5          -> single product by id
 *   GET    api/products.php?slug=xyz      -> single product by slug
 *   POST   api/products.php               -> create a product   (needs X-API-Key)
 *   PUT    api/products.php?id=5          -> replace a product  (needs X-API-Key)
 *   PATCH  api/products.php?id=5          -> partially update   (needs X-API-Key)
 *   DELETE api/products.php?id=5          -> delete a product   (needs X-API-Key)
 *
 * product.json is read/written with file locking so two admins saving
 * at the same time can't corrupt the file.
 * ------------------------------------------------------------------
 */

require __DIR__ . '/config.php';

/* ---------------- helpers ---------------- */

function fc_fail(int $code, string $msg): void {
    http_response_code($code);
    echo json_encode(['ok' => false, 'error' => $msg]);
    exit;
}

function fc_ok(array $payload): void {
    echo json_encode(['ok' => true] + $payload);
    exit;
}

function fc_read_data(): array {
    if (!file_exists(FC_DATA_FILE)) {
        fc_fail(500, 'product.json not found on the server.');
    }
    $fp = fopen(FC_DATA_FILE, 'r');
    if (!$fp) fc_fail(500, 'Could not open product.json for reading.');
    flock($fp, LOCK_SH);
    $raw = stream_get_contents($fp);
    flock($fp, LOCK_UN);
    fclose($fp);

    $data = json_decode((string)$raw, true);
    if (!is_array($data)) fc_fail(500, 'product.json contains invalid JSON.');

    $data += ['store' => new stdClass(), 'coupons' => [], 'categories' => [], 'brands' => [], 'products' => []];
    return $data;
}

function fc_write_data(array $data): void {
    $fp = fopen(FC_DATA_FILE, 'c+');
    if (!$fp) fc_fail(500, 'Could not open product.json for writing.');
    if (!flock($fp, LOCK_EX)) { fclose($fp); fc_fail(500, 'Could not lock product.json for writing.'); }

    $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($json === false) { flock($fp, LOCK_UN); fclose($fp); fc_fail(500, 'Failed to encode product.json.'); }

    ftruncate($fp, 0);
    rewind($fp);
    fwrite($fp, $json);
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
}

function fc_body(): array {
    $raw = file_get_contents('php://input');
    $d = json_decode((string)$raw, true);
    return is_array($d) ? $d : [];
}

function fc_require_key(): void {
    $key = $_SERVER['HTTP_X_API_KEY'] ?? '';
    if (!hash_equals(FC_API_KEY, (string)$key)) {
        fc_fail(401, 'Invalid or missing API key.');
    }
}

function fc_slugify(string $s): string {
    $s = strtolower(trim($s));
    $s = preg_replace('/[^a-z0-9]+/', '-', $s) ?? '';
    return trim($s, '-');
}

/** @param array<int,array> $products */
function fc_find_index(array $products, ?string $id, ?string $slug): int {
    foreach ($products as $i => $p) {
        if ($id !== null && $id !== '' && (string)($p['id'] ?? '') === $id) return $i;
        if ($slug !== null && $slug !== '' && ($p['slug'] ?? '') === $slug) return $i;
    }
    return -1;
}

/* ---------------- router ---------------- */

$method = $_SERVER['REQUEST_METHOD'];
$id     = isset($_GET['id']) ? (string)$_GET['id'] : null;
$slug   = isset($_GET['slug']) ? (string)$_GET['slug'] : null;

$data = fc_read_data();

switch ($method) {

    case 'GET':
        if ($id !== null || $slug !== null) {
            $idx = fc_find_index($data['products'], $id, $slug);
            if ($idx === -1) fc_fail(404, 'Product not found.');
            fc_ok(['product' => $data['products'][$idx]]);
        }
        // Whole catalogue, same shape as product.json — the storefront
        // could point loadData() at this endpoint instead of the raw
        // file if you want every read to go through the API too.
        fc_ok($data);
        break;

    case 'POST':
        fc_require_key();
        $in = fc_body();
        if (empty($in['name']) || empty($in['sku'])) {
            fc_fail(422, 'Fields "name" and "sku" are required.');
        }

        $maxId = 0;
        foreach ($data['products'] as $p) $maxId = max($maxId, (int)($p['id'] ?? 0));
        $in['id'] = $maxId + 1;

        $slugCandidate = !empty($in['slug']) ? fc_slugify((string)$in['slug']) : fc_slugify((string)$in['name']);
        $base = $slugCandidate ?: 'product';
        $n = 2;
        while (fc_find_index($data['products'], null, $slugCandidate) !== -1) {
            $slugCandidate = $base . '-' . $n++;
        }
        $in['slug'] = $slugCandidate;

        array_unshift($data['products'], $in);
        fc_write_data($data);
        fc_ok(['product' => $in]);
        break;

    case 'PUT':
    case 'PATCH':
        fc_require_key();
        if ($id === null && $slug === null) fc_fail(400, 'Pass ?id= or ?slug= to identify the product.');
        $idx = fc_find_index($data['products'], $id, $slug);
        if ($idx === -1) fc_fail(404, 'Product not found.');

        $existing = $data['products'][$idx];
        $in = fc_body();
        $in['id'] = $existing['id']; // id is immutable

        $newSlug = !empty($in['slug']) ? fc_slugify((string)$in['slug']) : $existing['slug'];
        if ($newSlug !== $existing['slug']) {
            $slugTaken = function (string $s) use ($data, $idx): bool {
                foreach ($data['products'] as $i => $p) {
                    if ($i !== $idx && ($p['slug'] ?? '') === $s) return true;
                }
                return false;
            };
            $base = $newSlug ?: 'product'; $n = 2;
            while ($slugTaken($newSlug)) { $newSlug = $base . '-' . $n++; }
        }
        $in['slug'] = $newSlug;

        $data['products'][$idx] = $method === 'PATCH' ? array_merge($existing, $in) : $in;
        fc_write_data($data);
        fc_ok(['product' => $data['products'][$idx]]);
        break;

    case 'DELETE':
        fc_require_key();
        if ($id === null && $slug === null) fc_fail(400, 'Pass ?id= or ?slug= to identify the product.');
        $idx = fc_find_index($data['products'], $id, $slug);
        if ($idx === -1) fc_fail(404, 'Product not found.');

        $removed = $data['products'][$idx];
        array_splice($data['products'], $idx, 1);
        fc_write_data($data);
        fc_ok(['product' => $removed]);
        break;

    default:
        fc_fail(405, 'Method not allowed.');
}
