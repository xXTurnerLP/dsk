// =============================================================================
// Binary protocol codec — backend ↔ ESP32 firmware
// -----------------------------------------------------------------------------
// See firmware proto:: namespace for the source of truth. Briefly:
//
// Outbound (backend → firmware) packets start with a single command id byte:
//   0x01 LCD          [topLen][topData..][botLen][botData..]
//   0x02 SERVO        [barrierId][openBool]
//   0x03 NOTIF_CONFIG [notifType][enabledBool]
//   0x04 RESET        (no body)
//
// Inbound (firmware → backend) packets start with [0x64][notifType]:
//   0 LCD_DONE      (no payload)
//   1 BARRIER_DONE  [barrierId][isOpen]
//   2 RFID_DETECTED [uidLen][uid..]
//   3 ERROR         [msgLen][asciiMsg..]
//   4 ACK           [ackedCmdId]
//   5 BOOT          (no payload, queued at power-on, sent on first connect)
//   6 INIT          (no payload, queued after peripheral init)
//
// LCD length sentinels: 0 = leave row unchanged, 255 = clear row,
// 1..254 = ASCII bytes (truncated/padded by firmware to 16 cols).
// =============================================================================

export const CMD = Object.freeze({
    LCD: 0x01,
    SERVO: 0x02,
    NOTIF_CONFIG: 0x03,
    RESET: 0x04,
});

export const NOTIF = Object.freeze({
    LCD_DONE: 0,
    BARRIER_DONE: 1,
    RFID_DETECTED: 2,
    ERROR: 3,
    ACK: 4,
    BOOT: 5,
    INIT: 6,
});

export const NOTIF_PACKET_ID = 0x64;
export const LCD_LEN_KEEP = 0;
export const LCD_LEN_CLEAR = 255;
export const LCD_COLS = 16;

export const BARRIER = Object.freeze({
    INGRESS: 0,
    EGRESS: 1,
});

// Encode one LCD row according to the sentinel rules.
//   text === null/undefined  -> [LEN_KEEP]                (don't touch the row)
//   text === ''              -> [LEN_CLEAR]               (blank the row)
//   text === '...'           -> [len][ascii bytes]        (write up to 16 chars)
function encodeLcdRow(text) {
    if (text === null || text === undefined) {
        return Buffer.from([LCD_LEN_KEEP]);
    }
    if (text === '') {
        return Buffer.from([LCD_LEN_CLEAR]);
    }
    const ascii = Buffer.from(String(text).slice(0, LCD_COLS), 'ascii');
    return Buffer.concat([Buffer.from([ascii.length]), ascii]);
}

export function encodeLcd(top, bottom) {
    return Buffer.concat([
        Buffer.from([CMD.LCD]),
        encodeLcdRow(top),
        encodeLcdRow(bottom),
    ]);
}

export function encodeServo(barrierId, isOpen) {
    return Buffer.from([CMD.SERVO, barrierId & 0xff, isOpen ? 1 : 0]);
}

export function encodeNotifConfig(notifType, enabled) {
    return Buffer.from([CMD.NOTIF_CONFIG, notifType & 0xff, enabled ? 1 : 0]);
}

export function encodeReset() {
    return Buffer.from([CMD.RESET]);
}

// Decode a notification packet from the firmware. Returns a tagged object;
// throws on malformed input — the caller should log and drop bad packets
// rather than crashing the connection.
export function decodeNotif(raw) {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (buf.length < 2) {
        throw new Error('packet too short');
    }
    if (buf[0] !== NOTIF_PACKET_ID) {
        throw new Error(`bad packet id 0x${buf[0].toString(16)}`);
    }
    const type = buf[1];

    switch (type) {
        case NOTIF.LCD_DONE:
        case NOTIF.BOOT:
        case NOTIF.INIT:
            return { type };

        case NOTIF.BARRIER_DONE: {
            if (buf.length < 4) throw new Error('BARRIER_DONE truncated');
            return { type, barrierId: buf[2], isOpen: buf[3] !== 0 };
        }

        case NOTIF.RFID_DETECTED: {
            if (buf.length < 3) throw new Error('RFID_DETECTED truncated');
            const uidLen = buf[2];
            if (buf.length < 3 + uidLen) throw new Error('RFID_DETECTED uid truncated');
            const uidHex = buf.subarray(3, 3 + uidLen).toString('hex');
            return { type, uidHex };
        }

        case NOTIF.ERROR: {
            if (buf.length < 3) throw new Error('ERROR truncated');
            const msgLen = buf[2];
            const message = buf.subarray(3, 3 + msgLen).toString('ascii');
            return { type, message };
        }

        case NOTIF.ACK: {
            if (buf.length < 3) throw new Error('ACK truncated');
            return { type, cmdId: buf[2] };
        }

        default:
            throw new Error(`unknown notif type ${type}`);
    }
}

// Friendly name for a NOTIF.* value — used in log lines so traces are readable.
export function notifName(type) {
    return Object.keys(NOTIF).find((k) => NOTIF[k] === type) || `UNKNOWN(${type})`;
}
