<?php
declare(strict_types=1);

/**
 * Shared configuration for the FireCracker Product API.
 *
 * FC_API_KEY gates every write operation (create / update / delete)
 * that comes from the admin panel. Change it before you deploy, and
 * keep it out of version control if this repo is public.
 */
define('FC_DATA_FILE', __DIR__ . '/../product.json');
define('FC_API_KEY', 'fc_admin_2026_change_me');

header('Content-Type: application/json; charset=utf-8');
// Loosen/tighten as needed. For same-origin admin usage (the normal case
// here, since the admin panel and the API live on the same domain) you
// can remove the CORS headers entirely.
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, X-API-Key');
header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}
