// Frontend WebSocket event names. Imported by the backend (broadcast) and
// the frontend (subscribe / handle). Keep this file the single source of
// truth so a typo on either side fails fast.

export const WS_EVENT = Object.freeze({
    HELLO: 'hello',

    // Admin-broadcast events
    PARKING_DEVICE_CHANGED: 'parking:device_changed',
    PARKING_OCCUPANCY_CHANGED: 'parking:occupancy_changed',
    UNKNOWN_DEVICE_CHANGED: 'devices:unknown_changed',

    // Per-user (sendToUser) events
    RFID_DETECTED: 'rfid:detected',
    RFID_REGISTRATION_ERROR: 'rfid:registration_error',
    RFID_REGISTRATION_TIMEOUT: 'rfid:registration_timeout',
    SESSION_STARTED: 'session:started',
    SESSION_ENDED: 'session:ended',
    SESSION_EXIT_DENIED: 'session:exit_denied',
    BALANCE_UPDATED: 'balance:updated',
});
