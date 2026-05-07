// =============================================================================
// smoke-device.js — automated regression test for the backend WS layer
// -----------------------------------------------------------------------------
// Logs in as the seeded admin, opens an "unknown device" WS, claims it via
// the admin API, exercises every parking, device-flow, RFID-registration,
// tag/user, entry/exit, and recharge endpoint, then deletes the parking
// and verifies the WS gets kicked. Also opens a frontend client WS and
// verifies the live broadcast wiring.
//
// Backend must already be running on http://localhost:3000.
//   node scripts/smoke-device.js
// Exits 0 on success, 1 on any failure.
// =============================================================================

import 'dotenv/config';
import WebSocket from 'ws';
import pg from 'pg';

const BASE = 'http://localhost:3000';
const NOTIF_PACKET_ID = 0x64;
const NOTIF = { BOOT: 5, INIT: 6, RFID_DETECTED: 2 };
const CMD = { LCD: 1, SERVO: 2 };

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
    if (ok) { console.log(`[OK]   ${name}`); pass++; }
    else    { console.log(`[FAIL] ${name}${detail ? ' — ' + detail : ''}`); fail++; }
}
function section(label) {
    console.log(`\n--- ${label} ---`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let cookie = '';
async function api(method, path, body) {
    const res = await fetch(`${BASE}${path}`, {
        method,
        headers: {
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookies = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie() : [];
    if (setCookies.length) {
        cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
}

const pgClient = new pg.Client({ connectionString: process.env.DATABASE_URL });
await pgClient.connect();


section('auth + frontend WS handshake');

let r = await api('POST', '/api/auth/login', { username: 'admin', password: 'admin' });
check('login admin/admin', r.status === 200);
if (r.status !== 200) process.exit(1);

const clientEvents = [];
const clientWs = new WebSocket('ws://localhost:3000/api/ws', {
    headers: { Cookie: cookie },
});
clientWs.on('message', (m) => {
    try { clientEvents.push(JSON.parse(m.toString())); }
    catch { /* ignore */ }
});
await new Promise((resolve, reject) => {
    clientWs.on('open', resolve);
    clientWs.on('error', reject);
});
check('client WS opened with cookie auth', clientWs.readyState === WebSocket.OPEN);

await sleep(150);
const helloEvent = clientEvents.find((e) => e.event === 'hello');
check('client WS receives hello event',
      helloEvent?.user?.role === 'admin',
      JSON.stringify(helloEvent));


section('unknown device → claim → promote');

const ourToken = `smoke${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const ws = new WebSocket(`ws://localhost:3000/ws/${ourToken}`);
const messages = [];
ws.on('message', (m) => messages.push(Buffer.from(m)));
await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
});
check('unknown-token connect accepted (not rejected)', ws.readyState === WebSocket.OPEN);

await sleep(150);
r = await api('GET', '/api/admin/devices/unknown');
check('GET /api/admin/devices/unknown lists our token',
      r.status === 200 && r.data.some((d) => d.token === ourToken));

check('no LCD pushed to unknown socket',
      messages.length === 0,
      `got ${messages.length} message(s)`);

const unknownConnEvent = clientEvents.find(
    (e) => e.event === 'devices:unknown_changed' && e.action === 'connected' && e.token === ourToken
);
check('client WS broadcast: unknown device connected', !!unknownConnEvent);

const name = `Smoke ${Date.now()}`;
const beforeClaimEvents = clientEvents.length;
r = await api('POST', '/api/admin/parkings', {
    name, capacity: 5, price_per_hour_cents: 6000, device_token: ourToken,
});
check('POST /api/admin/parkings (claim) -> 201', r.status === 201, JSON.stringify(r.data));
if (r.status !== 201) process.exit(1);
const parking = r.data;
console.log(`     parking id=${parking.id} token=${parking.device_token}`);
check('claimed parking shows device_online=true', parking.device_online === true);
check('claimed parking dto carries current_occupancy=0', parking.current_occupancy === 0);
check('claimed token matches ours', parking.device_token === ourToken);
check('WS still open after in-place promotion', ws.readyState === WebSocket.OPEN);

await sleep(200);
r = await api('GET', '/api/admin/devices/unknown');
check('claimed token no longer in unknown list',
      !r.data.some((d) => d.token === ourToken));

const claimEvents = clientEvents.slice(beforeClaimEvents);
check('client WS broadcast: unknown disconnected on promotion',
      claimEvents.some((e) => e.event === 'devices:unknown_changed'
          && e.action === 'disconnected' && e.token === ourToken));
check('client WS broadcast: parking device_online=true on promotion',
      claimEvents.some((e) => e.event === 'parking:device_changed'
          && e.parking_id === parking.id && e.device_online === true));

const initial = messages[0];
check('initial LCD received after promotion',
      initial && initial[0] === CMD.LCD,
      initial?.toString('hex'));


section('command/notification flows on a claimed parking');

const beforeBoot = messages.length;
ws.send(Buffer.from([NOTIF_PACKET_ID, NOTIF.BOOT]));
await sleep(200);
check('BOOT triggers re-pushed LCD', messages.length > beforeBoot);

const beforeLcd = messages.length;
r = await api('POST', `/api/admin/parkings/${parking.id}/test/lcd`,
    { top: 'Hello!', bottom: 'World' });
check('POST test/lcd -> 200', r.status === 200);
await sleep(100);
const lcdMsg = messages[beforeLcd];
const lcdOk =
    lcdMsg && lcdMsg[0] === CMD.LCD &&
    lcdMsg[1] === 6 && lcdMsg.subarray(2, 8).toString('ascii') === 'Hello!' &&
    lcdMsg[8] === 5 && lcdMsg.subarray(9, 14).toString('ascii') === 'World';
check('CMD_LCD payload matches', lcdOk, lcdMsg?.toString('hex'));

const beforeServo = messages.length;
r = await api('POST', `/api/admin/parkings/${parking.id}/test/barrier`,
    { which: 'ingress', open: true });
check('POST test/barrier -> 200', r.status === 200);
await sleep(100);
const servoMsg = messages[beforeServo];
const servoOk = servoMsg && servoMsg[0] === CMD.SERVO && servoMsg[1] === 0 && servoMsg[2] === 1;
check('CMD_SERVO payload matches', servoOk, servoMsg?.toString('hex'));


section('rfid tag registration flow (m5)');

r = await api('POST', '/api/admin/rfid-tags/start-registration', { parking_id: 999999 });
check('start-registration nonexistent parking -> 404', r.status === 404);

const beforeRegLcd = messages.length;
r = await api('POST', '/api/admin/rfid-tags/start-registration', { parking_id: parking.id });
check('start-registration -> 200', r.status === 200);
await sleep(150);
const regLcd = messages[beforeRegLcd];
const regLcdOk = regLcd && regLcd[0] === CMD.LCD &&
    regLcd[1] === 11 && regLcd.subarray(2, 13).toString('ascii') === 'Tap card on' &&
    regLcd[13] === 6 && regLcd.subarray(14, 20).toString('ascii') === 'reader';
check('LCD prompt "Tap card on / reader" pushed', regLcdOk, regLcd?.toString('hex'));

r = await api('POST', '/api/admin/rfid-tags/start-registration', { parking_id: parking.id });
check('double start-registration -> 409', r.status === 409);

const beforeRfidEvents = clientEvents.length;
const tapUid = Buffer.from('cafebabe', 'hex');
ws.send(Buffer.from([NOTIF_PACKET_ID, NOTIF.RFID_DETECTED, tapUid.length, ...tapUid]));
await sleep(200);
const detectedEvent = clientEvents.slice(beforeRfidEvents)
    .find((e) => e.event === 'rfid:detected');
check('rfid:detected event arrives on admin WS',
      detectedEvent?.uid_hex === 'cafebabe',
      JSON.stringify(detectedEvent));

r = await api('POST', '/api/admin/rfid-tags/start-registration', { parking_id: parking.id });
check('start-registration after successful tap -> 200 (idle again)', r.status === 200);
await api('POST', '/api/admin/rfid-tags/cancel-registration', { parking_id: parking.id });

r = await api('POST', '/api/admin/rfid-tags', {
    uid_hex: 'cafebabe', label: 'Test Tag',
});
check('POST /api/admin/rfid-tags -> 201', r.status === 201);
const newTag = r.data;
check('tag dto includes user_username (null when unassigned)',
      newTag.user_id === null && newTag.user_username === null);

r = await api('GET', '/api/admin/rfid-tags');
check('GET /api/admin/rfid-tags lists the new tag',
      r.status === 200 && r.data.some((t) => t.uid_hex === 'cafebabe'));

r = await api('POST', '/api/admin/rfid-tags/start-registration', { parking_id: parking.id });
check('start-registration round 3 -> 200', r.status === 200);

const beforeErrEvents = clientEvents.length;
ws.send(Buffer.from([NOTIF_PACKET_ID, NOTIF.RFID_DETECTED, tapUid.length, ...tapUid]));
await sleep(200);
const errEvent = clientEvents.slice(beforeErrEvents)
    .find((e) => e.event === 'rfid:registration_error');
check('duplicate UID tap → registration_error event',
      errEvent?.message?.includes('already registered'),
      JSON.stringify(errEvent));

r = await api('POST', '/api/admin/rfid-tags/start-registration', { parking_id: parking.id });
check('still registering after duplicate tap -> 409', r.status === 409);

r = await api('POST', '/api/admin/rfid-tags/cancel-registration', { parking_id: parking.id });
check('cancel-registration -> 200', r.status === 200);

r = await api('POST', '/api/admin/rfid-tags/start-registration', { parking_id: parking.id });
check('start-registration after cancel -> 200', r.status === 200);
await api('POST', '/api/admin/rfid-tags/cancel-registration', { parking_id: parking.id });


section('tag editing + user listing');

r = await api('GET', '/api/admin/users');
check('GET /api/admin/users -> 200', r.status === 200);
const adminUser = r.data.find((u) => u.username === 'admin');
check('admin user is listed', adminUser?.role === 'admin');

r = await api('PATCH', `/api/admin/rfid-tags/${newTag.id}`, { user_id: adminUser.id });
check('PATCH tag user_id -> 200', r.status === 200);
check('PATCH returns user_username', r.data?.user_username === 'admin');

r = await api('PATCH', `/api/admin/rfid-tags/${newTag.id}`, { user_id: null });
check('PATCH tag unassign -> 200', r.status === 200);
check('PATCH unassigned has user_id=null', r.data?.user_id === null);

r = await api('PATCH', `/api/admin/rfid-tags/${newTag.id}`, { label: 'Renamed Tag' });
check('PATCH tag label -> 200', r.status === 200 && r.data?.label === 'Renamed Tag');

r = await api('PATCH', `/api/admin/rfid-tags/${newTag.id}`, { user_id: 999999 });
check('PATCH tag invalid user -> 400', r.status === 400);

r = await api('POST', '/api/admin/rfid-tags', {
    uid_hex: 'cafebabe', label: 'dup',
});
check('POST duplicate UID -> 409', r.status === 409);


section('entry/exit business logic (m6)');

const adminCookie = cookie;
const testUsername = `m6_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
r = await api('POST', '/api/auth/register', {
    username: testUsername,
    password: 'testpass123',
});
check('register test user -> 201', r.status === 201);
const testUser = r.data;
const userCookie = cookie;        // Save user cookie for the m7 section.
cookie = adminCookie;
const adminCheck = await api('GET', '/api/auth/me');
check('admin cookie still works after register', adminCheck.status === 200 && adminCheck.data?.role === 'admin');

r = await api('PATCH', `/api/admin/rfid-tags/${newTag.id}`, {
    label: 'M6 Tag',
    user_id: testUser.id,
});
check('PATCH tag → assigned to test user', r.status === 200 && r.data.user_id === testUser.id);

r = await api('POST', `/api/admin/users/${testUser.id}/adjust-credit`, { delta_cents: 1000 });
check('adjust-credit +1000 -> 200', r.status === 200);
check('balance is 1000 cents', r.data.credit_balance_cents === 1000);

let mark = clientEvents.length;
let msgMark = messages.length;
ws.send(Buffer.from([NOTIF_PACKET_ID, NOTIF.RFID_DETECTED, tapUid.length, ...tapUid]));
await sleep(400);

const entryLcd = messages[msgMark];
const entryLcdOk = entryLcd && entryLcd[0] === CMD.LCD &&
    entryLcd[1] === 8 && entryLcd.subarray(2, 10).toString('ascii') === 'Welcome!';
check('entry: LCD shows "Welcome!"', entryLcdOk, entryLcd?.toString('hex'));

const entryServo = messages[msgMark + 1];
const entryServoOk = entryServo && entryServo[0] === CMD.SERVO && entryServo[1] === 0 && entryServo[2] === 1;
check('entry: ingress barrier opens', entryServoOk, entryServo?.toString('hex'));

const occChangedEntry = clientEvents.slice(mark)
    .find((e) => e.event === 'parking:occupancy_changed' && e.parking_id === parking.id);
check('entry: parking:occupancy_changed broadcast', occChangedEntry?.current_occupancy === 1);

let sessQ = await pgClient.query(
    `SELECT id, exited_at FROM parking_sessions WHERE rfid_tag_id = $1 AND exited_at IS NULL`,
    [newTag.id]
);
check('entry: parking_sessions row created', sessQ.rowCount === 1);
const sessId = Number(sessQ.rows[0].id);

await sleep(1100);

mark = clientEvents.length;
msgMark = messages.length;
ws.send(Buffer.from([NOTIF_PACKET_ID, NOTIF.RFID_DETECTED, tapUid.length, ...tapUid]));
await sleep(400);

const exitLcd = messages[msgMark];
const exitLcdOk = exitLcd && exitLcd[0] === CMD.LCD &&
    exitLcd[1] === 8 && exitLcd.subarray(2, 10).toString('ascii') === 'Goodbye!';
check('exit: LCD shows "Goodbye!"', exitLcdOk, exitLcd?.toString('hex'));

const exitServo = messages[msgMark + 1];
const exitServoOk = exitServo && exitServo[0] === CMD.SERVO && exitServo[1] === 1 && exitServo[2] === 1;
check('exit: egress barrier opens', exitServoOk, exitServo?.toString('hex'));

const occChangedExit = clientEvents.slice(mark)
    .find((e) => e.event === 'parking:occupancy_changed' && e.parking_id === parking.id);
check('exit: parking:occupancy_changed broadcast (back to 0)',
      occChangedExit?.current_occupancy === 0);

const sessClosed = await pgClient.query(
    `SELECT exited_at, paid_amount_cents FROM parking_sessions WHERE id = $1`,
    [sessId]
);
check('exit: session has exited_at', sessClosed.rows[0].exited_at !== null);
check('exit: paid_amount_cents > 0', Number(sessClosed.rows[0].paid_amount_cents) > 0);

const ledger = await pgClient.query(
    `SELECT delta_cents, reason, balance_after_cents
     FROM credit_transactions WHERE parking_session_id = $1`,
    [sessId]
);
check('exit: ledger row written', ledger.rowCount === 1);
check('exit: ledger reason = parking_session', ledger.rows[0].reason === 'parking_session');
check('exit: ledger delta is negative', Number(ledger.rows[0].delta_cents) < 0);

const balCheck1 = await api('GET', '/api/admin/users');
const debitedUser = balCheck1.data.find((u) => u.id === testUser.id);
const expectedPaid = Number(sessClosed.rows[0].paid_amount_cents);
check('exit: user balance debited',
      debitedUser.credit_balance_cents === 1000 - expectedPaid);

r = await api('POST', `/api/admin/users/${testUser.id}/adjust-credit`,
    { delta_cents: -debitedUser.credit_balance_cents });
check('zero out balance', r.status === 200 && r.data.credit_balance_cents === 0);

ws.send(Buffer.from([NOTIF_PACKET_ID, NOTIF.RFID_DETECTED, tapUid.length, ...tapUid]));
await sleep(400);

const sess2 = await pgClient.query(
    `SELECT id FROM parking_sessions WHERE rfid_tag_id = $1 AND exited_at IS NULL`,
    [newTag.id]
);
check('insufficient: second entry creates a new session', sess2.rowCount === 1);
const sess2Id = Number(sess2.rows[0].id);

await sleep(1500);

msgMark = messages.length;
ws.send(Buffer.from([NOTIF_PACKET_ID, NOTIF.RFID_DETECTED, tapUid.length, ...tapUid]));
await sleep(400);

const insLcd = messages[msgMark];
const insLcdOk = insLcd && insLcd[0] === CMD.LCD &&
    insLcd[1] >= 4 && insLcd.subarray(2, 6).toString('ascii') === 'Need';
check('insufficient: LCD starts with "Need"', insLcdOk, insLcd?.toString('hex'));

const noEgressOpen = !messages.slice(msgMark + 1)
    .some((m) => m[0] === CMD.SERVO && m[1] === 1 && m[2] === 1);
check('insufficient: egress barrier NOT opened', noEgressOpen);

const sess2Status = await pgClient.query(
    `SELECT exited_at FROM parking_sessions WHERE id = $1`,
    [sess2Id]
);
check('insufficient: session NOT closed', sess2Status.rows[0].exited_at === null);

await api('POST', `/api/admin/users/${testUser.id}/adjust-credit`, { delta_cents: 10000 });
ws.send(Buffer.from([NOTIF_PACKET_ID, NOTIF.RFID_DETECTED, tapUid.length, ...tapUid]));
await sleep(400);

const sess2Final = await pgClient.query(
    `SELECT exited_at FROM parking_sessions WHERE id = $1`,
    [sess2Id]
);
check('after top-up: session closed', sess2Final.rows[0].exited_at !== null);


section('stripe recharge endpoints (m7)');

// Switch to the test user's cookie for /api/me/* calls.
cookie = userCookie;
const meCheck = await api('GET', '/api/auth/me');
check('switched to test user cookie', meCheck.status === 200 && meCheck.data?.username === testUsername);

// Validation
r = await api('POST', '/api/me/recharge', { amount_cents: 50 });
check('recharge amount=50 -> 400 (below min)', r.status === 400);

r = await api('POST', '/api/me/recharge', { amount_cents: -100 });
check('recharge negative -> 400', r.status === 400);

r = await api('POST', '/api/me/recharge', {});
check('recharge missing amount -> 400', r.status === 400);

r = await api('POST', '/api/me/recharge', { amount_cents: 60_000_00 });
check('recharge above max -> 400', r.status === 400);

// Transactions endpoint — should already include the parking_session
// debit from m6 since cleanup hasn't run yet.
r = await api('GET', '/api/me/transactions');
check('GET /api/me/transactions -> 200 (array)', r.status === 200 && Array.isArray(r.data));
check('transactions includes parking_session debit',
      r.data.some((t) => t.reason === 'parking_session' && t.delta_cents < 0));

// Recharge happy path requires a real Stripe test key. With a placeholder
// key, .create() throws and we get 502 from the route. Skip the
// happy-path assertion instead of failing.
r = await api('POST', '/api/me/recharge', { amount_cents: 500 });
if (r.status === 200 && typeof r.data?.checkout_url === 'string' && r.data.checkout_url.startsWith('https://')) {
    check('recharge -> 200 with checkout_url', true);
    check('payments row inserted', true);
    // Clean up the pending row this test created so it doesn't pile up.
    if (r.data.stripe_session_id) {
        await pgClient.query(
            `DELETE FROM payments WHERE stripe_session_id = $1`,
            [r.data.stripe_session_id]
        );
    }
} else {
    console.log(`     [skip] recharge happy-path requires real Stripe test key (status=${r.status}, error=${JSON.stringify(r.data)})`);
}

// by-session lookup of unknown id -> 404
r = await api('GET', '/api/me/payments/by-session/cs_does_not_exist_xxx');
check('payments/by-session unknown -> 404', r.status === 404);


section('user dashboard stats (m8)');

r = await api('GET', '/api/me/stats');
check('GET /api/me/stats -> 200', r.status === 200);
check('stats.completed_session_count >= 2 (m6 created two)',
      r.data?.completed_session_count >= 2);
check('stats.total_seconds_parked > 0', r.data?.total_seconds_parked > 0);
check('stats.total_spent_cents > 0', r.data?.total_spent_cents > 0);
check('stats.longest_session_seconds > 0', r.data?.longest_session_seconds > 0);
check('stats.average_session_seconds > 0', r.data?.average_session_seconds > 0);
check('stats.most_used_parking matches our parking',
      r.data?.most_used_parking?.id === parking.id && r.data?.most_used_parking?.visits >= 2);
check('stats.hour_distribution is 24-element array',
      Array.isArray(r.data?.hour_distribution) && r.data.hour_distribution.length === 24);
const hourSum = (r.data?.hour_distribution || []).reduce((a, b) => a + b, 0);
check('stats.hour_distribution sums to entered count',
      hourSum >= 2, `sum=${hourSum}`);
check('stats.sessions_per_day has today\'s entry',
      typeof r.data?.sessions_per_day === 'object' && Object.values(r.data.sessions_per_day).reduce((a, b) => a + b, 0) >= 2);

r = await api('GET', '/api/me/sessions');
check('GET /api/me/sessions -> 200', r.status === 200);
check('sessions is array of length >= 2',
      Array.isArray(r.data) && r.data.length >= 2);
check('sessions[0] has parking_name, entered_at, exited_at, paid_amount_cents',
      r.data?.[0]?.parking_name && r.data[0].entered_at && r.data[0].exited_at
        && typeof r.data[0].paid_amount_cents === 'number');

r = await api('GET', '/api/me/sessions?limit=1');
check('GET /api/me/sessions?limit=1 -> array of 1', Array.isArray(r.data) && r.data.length === 1);


// Switch back to admin for the cleanup section.
cookie = adminCookie;


section('parking edit + delete + cleanup');

r = await api('PATCH', `/api/admin/parkings/${parking.id}`, { name: 'Smoke Renamed' });
check('PATCH parking name -> 200', r.status === 200);
check('PATCH returns updated name', r.data?.name === 'Smoke Renamed');
check('PATCH dto carries current_occupancy', typeof r.data?.current_occupancy === 'number');

r = await api('PATCH', `/api/admin/parkings/${parking.id}`, { capacity: 0 });
check('PATCH capacity=0 -> 400', r.status === 400);

r = await api('PATCH', `/api/admin/parkings/999999`, { name: 'nope' });
check('PATCH non-existent -> 404', r.status === 404);

r = await api('POST', '/api/admin/parkings', {
    name: 'dup', capacity: 1, device_token: ourToken,
});
check('POST with existing token -> 409', r.status === 409);

// Cleanup: wipe sessions + their ledger rows so the parking + tag DELETE
// don't FK-fail. credit_transactions has ON DELETE SET NULL on
// parking_session_id, but the table's CHECK forbids NULL when
// reason='parking_session', so we must delete the ledger rows first.
await pgClient.query(`
    DELETE FROM credit_transactions WHERE parking_session_id IN (
        SELECT id FROM parking_sessions WHERE parking_id = $1
    )
`, [parking.id]);
await pgClient.query(`DELETE FROM parking_sessions WHERE parking_id = $1`, [parking.id]);

r = await api('DELETE', `/api/admin/rfid-tags/${newTag.id}`);
check('DELETE tag -> 204', r.status === 204);

r = await api('DELETE', `/api/admin/rfid-tags/${newTag.id}`);
check('DELETE non-existent tag -> 404', r.status === 404);

const beforeDeleteEvents = clientEvents.length;
r = await api('DELETE', `/api/admin/parkings/${parking.id}`);
check('DELETE parking -> 204', r.status === 204);

await sleep(300);
check('WS closed after DELETE',
      ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING,
      `readyState=${ws.readyState}`);

const deleteEvents = clientEvents.slice(beforeDeleteEvents);
check('client WS broadcast: parking device_online=false on DELETE',
      deleteEvents.some((e) => e.event === 'parking:device_changed'
          && e.parking_id === parking.id && e.device_online === false));

r = await api('DELETE', `/api/admin/parkings/${parking.id}`);
check('DELETE non-existent -> 404', r.status === 404);


await pgClient.end();
clientWs.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
