<?php
declare(strict_types=1);
header('Content-Type: application/json');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
function reply(int $status, array $data): void {
    http_response_code($status);
    echo json_encode($data);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    reply(405, ['error'=>'Method not allowed']);
}
if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== 0) {
    reply(415, ['error'=>'Expected JSON']);
}
$raw = file_get_contents('php://input', false, null, 0, 8193);
if ($raw === false || strlen($raw) > 8192) reply(413, ['error'=>'Request too large']);
$input = json_decode($raw, true);
if (!is_array($input)) reply(400, ['error'=>'Invalid request']);
$grant = $input['grant_type'] ?? '';
$params = ['grant_type'=>$grant];
if ($grant === 'authorization_code' && is_string($input['code'] ?? null)) {
    $params['code'] = $input['code'];
    $params['redirect_uri'] = 'http://localhost:8791/callback';
} elseif ($grant === 'refresh_token' && is_string($input['refresh_token'] ?? null)) {
    $params['refresh_token'] = $input['refresh_token'];
} else reply(400, ['error'=>'Invalid grant']);
$id = '45c41754-9583-4e89-9b8b-ff649e818e0e';
$secret = getenv('RESTREAM_CLIENT_SECRET');
if (!$secret) {
    $private = dirname(__DIR__, 2) . '/.liturgia-restream-secret';
    if (is_readable($private)) $secret = trim((string)file_get_contents($private));
}
if (!$secret) reply(503, ['error'=>'Restream integration not configured']);
$ch = curl_init('https://api.restream.io/oauth/token');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => http_build_query($params),
    CURLOPT_USERPWD => $id . ':' . $secret,
    CURLOPT_HTTPAUTH => CURLAUTH_BASIC,
    CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded','Accept: application/json'],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 15,
    CURLOPT_FOLLOWLOCATION => false,
]);
$body = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
curl_close($ch);
if (!is_string($body) || $status === 0) reply(502, ['error'=>'Restream unavailable']);
if ($status < 200 || $status >= 300) {
    reply($status === 429 ? 429 : ($status >= 500 ? 502 : 400), ['error'=>'Restream rejected token request']);
}
$data = json_decode($body, true);
if (!is_array($data) || !is_string($data['access_token'] ?? null)) reply(502, ['error'=>'Invalid token response']);
reply(200, array_intersect_key($data, array_flip(['access_token','refresh_token','expires_in','token_type','scope'])));
