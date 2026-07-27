<?php
/* ============================================================
   FireCracker — SMTP mailer endpoint
   ------------------------------------------------------------
   Receives JSON from script.js and delivers it over Gmail SMTP.
   Self-contained: no Composer / PHPMailer required.

   SETUP
   1. Upload this file to the same folder as index.html
   2. Set your app password below (or as an env var SMTP_PASS)
   3. In script.js set:  MAIL.ENDPOINT = 'send-mail.php';

   SECURITY
   Never put the password in JavaScript. It only belongs here,
   on the server, where visitors cannot read it.
   ============================================================ */

// ---------- CONFIG ----------
$SMTP_HOST = 'smtp.gmail.com';
$SMTP_PORT = 587;
$SMTP_USER = 'crewmatrix2026@gmail.com';

// Gmail app password. Displayed by Google in 4 groups, but must be
// used WITHOUT spaces. Prefer an env var on a live server.
$SMTP_PASS = getenv('SMTP_PASS') ?: 'zjttlegvsjaotpoo';

$FROM      = 'crewmatrix2026@gmail.com';
$FROM_NAME = 'Fire Cracker';
$ADMIN     = 'crewmatrix2026@gmail.com';   // order + enquiry alerts
$ALLOW_ORIGIN = '*';           // tighten to your domain in production
// -----------------------------

// strip any spaces in case the password was pasted as "zjtt legv sjao tpoo"
$SMTP_PASS = preg_replace('/\s+/', '', $SMTP_PASS);

header('Access-Control-Allow-Origin: ' . $ALLOW_ORIGIN);
header('Access-Control-Allow-Headers: Content-Type');
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { exit; }

/* ---------- SELF TEST ----------
   Visit  send-mail.php?test=1              → checks the SMTP login
   Visit  send-mail.php?test=you@mail.com   → sends a real test email
   Remove or protect this block once live.                          */
if (isset($_GET['test'])) {
    $probe = trim($_GET['test']);
    $to    = filter_var($probe, FILTER_VALIDATE_EMAIL) ? $probe : null;
    $data  = [
        'to'      => $to ?: $ADMIN,
        'subject' => 'FireCracker SMTP test — ' . date('d M Y H:i'),
        'html'    => '<div style="font-family:Arial;padding:30px;background:#f4f1ea">
                      <div style="max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:32px">
                      <h2 style="color:#222;margin:0 0 10px">SMTP is working ✅</h2>
                      <p style="color:#666;font-size:14px;line-height:1.7">Your FireCracker mailer connected to
                      Gmail and delivered this message successfully. Order invoices and contact emails will now send.</p>
                      <p style="color:#999;font-size:12px">Sent ' . date('r') . '</p></div></div>',
    ];
    $_SERVER['REQUEST_METHOD'] = 'POST';
} else {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        http_response_code(405);
        exit(json_encode(['error' => 'Method not allowed']));
    }
}

if (!isset($data)) {
    $raw  = file_get_contents('php://input');
    $data = json_decode($raw, true);
}

if (!$data || empty($data['to']) || empty($data['subject']) || empty($data['html'])) {
    http_response_code(400);
    exit(json_encode(['error' => 'Missing to, subject or html']));
}
if (!filter_var($data['to'], FILTER_VALIDATE_EMAIL)) {
    http_response_code(400);
    exit(json_encode(['error' => 'Invalid recipient address']));
}

$to      = $data['to'];
$subject = $data['subject'];
$html    = $data['html'];
$replyTo = !empty($data['replyTo']) && filter_var($data['replyTo'], FILTER_VALIDATE_EMAIL)
           ? $data['replyTo'] : $FROM;

/* ---------- minimal SMTP client ---------- */
function smtp_line($fp, $expect, &$err) {
    $res = '';
    while ($line = fgets($fp, 515)) {
        $res .= $line;
        if (isset($line[3]) && $line[3] === ' ') break;
    }
    if (substr($res, 0, 3) != $expect) { $err = trim($res); return false; }
    return true;
}
function smtp_send($fp, $cmd, $expect, &$err) {
    fwrite($fp, $cmd . "\r\n");
    return smtp_line($fp, $expect, $err);
}

$err = '';
$fp = @stream_socket_client(
    "tcp://{$SMTP_HOST}:{$SMTP_PORT}", $errno, $errstr, 20,
    STREAM_CLIENT_CONNECT,
    stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true]])
);
if (!$fp) {
    http_response_code(500);
    exit(json_encode([
        'error' => "Connection failed: $errstr ($errno)",
        'hint'  => 'Your host may block outbound port 587. Ask them to open it, or use a mail relay.'
    ]));
}
stream_set_timeout($fp, 20);

$host = $_SERVER['SERVER_NAME'] ?? 'localhost';
$ok = smtp_line($fp, '220', $err)
   && smtp_send($fp, "EHLO $host", '250', $err)
   && smtp_send($fp, 'STARTTLS', '220', $err);

if ($ok) {
    if (!stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
        $ok = false; $err = 'TLS negotiation failed';
    }
}
$ok = $ok
   && smtp_send($fp, "EHLO $host", '250', $err)
   && smtp_send($fp, 'AUTH LOGIN', '334', $err)
   && smtp_send($fp, base64_encode($SMTP_USER), '334', $err)
   && smtp_send($fp, base64_encode($SMTP_PASS), '235', $err)
   && smtp_send($fp, "MAIL FROM:<{$FROM}>", '250', $err)
   && smtp_send($fp, "RCPT TO:<{$to}>", '250', $err)
   && smtp_send($fp, 'DATA', '354', $err);

if (!$ok) {
    @fclose($fp);
    http_response_code(500);
    $hint = '';
    if (strpos($err, '535') !== false) {
        $hint = 'Gmail rejected the login. Confirm 2-Step Verification is ON and the '
              . '16-character App Password is correct (no spaces).';
    }
    exit(json_encode(array_filter(['error' => 'SMTP error: ' . $err, 'hint' => $hint])));
}

/* ---------- build the MIME message ---------- */
$boundary = 'fc' . md5(uniqid('', true));
$encName  = '=?UTF-8?B?' . base64_encode($FROM_NAME) . '?=';
$encSubj  = '=?UTF-8?B?' . base64_encode($subject) . '?=';
$plain    = trim(html_entity_decode(strip_tags(preg_replace('/<(style|script)\b[^>]*>.*?<\/\1>/is', '', $html)), ENT_QUOTES, 'UTF-8'));
$plain    = preg_replace("/\n{3,}/", "\n\n", $plain);

$msg  = "Date: " . date('r') . "\r\n";
$msg .= "From: {$encName} <{$FROM}>\r\n";
$msg .= "To: <{$to}>\r\n";
$msg .= "Reply-To: <{$replyTo}>\r\n";
$msg .= "Subject: {$encSubj}\r\n";
$msg .= "Message-ID: <" . uniqid('', true) . "@{$host}>\r\n";
$msg .= "MIME-Version: 1.0\r\n";
$msg .= "Content-Type: multipart/alternative; boundary=\"{$boundary}\"\r\n\r\n";

$msg .= "--{$boundary}\r\n";
$msg .= "Content-Type: text/plain; charset=UTF-8\r\n";
$msg .= "Content-Transfer-Encoding: base64\r\n\r\n";
$msg .= chunk_split(base64_encode($plain)) . "\r\n";

$msg .= "--{$boundary}\r\n";
$msg .= "Content-Type: text/html; charset=UTF-8\r\n";
$msg .= "Content-Transfer-Encoding: base64\r\n\r\n";
$msg .= chunk_split(base64_encode($html)) . "\r\n";

$msg .= "--{$boundary}--\r\n";

// dot-stuffing per RFC 5321
$msg = preg_replace('/^\./m', '..', $msg);

fwrite($fp, $msg . "\r\n.\r\n");
$sent = smtp_line($fp, '250', $err);
smtp_send($fp, 'QUIT', '221', $e2);
fclose($fp);

if (!$sent) {
    http_response_code(500);
    exit(json_encode(['error' => 'Send failed: ' . $err]));
}
echo json_encode(['ok' => true, 'to' => $to]);
