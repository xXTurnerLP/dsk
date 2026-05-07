-- =============================================================================
-- Paid Parking Management System — Postgres schema
-- =============================================================================
-- One file, top-to-bottom, no migrations. Re-runnable: every CREATE uses
-- IF NOT EXISTS so applying twice is a no-op. To wipe and re-seed, drop the
-- database (or `TRUNCATE ... CASCADE`) and run `npm run seed` again.
-- All money is stored as integer cents. All timestamps are TIMESTAMPTZ (UTC).
-- =============================================================================


-- ---------- USERS -----------------------------------------------------------
-- Two roles: 'user' (drivers) and 'admin' (operators). Login is by username.
-- credit_balance_cents is the user's parking-credit wallet (recharged via
-- Stripe Checkout; debited on session exit).
CREATE TABLE IF NOT EXISTS users (
    id                   BIGSERIAL PRIMARY KEY,
    username             TEXT UNIQUE NOT NULL,
    password_hash        TEXT NOT NULL,
    role                 TEXT NOT NULL CHECK (role IN ('user', 'admin')),
    credit_balance_cents BIGINT NOT NULL DEFAULT 0 CHECK (credit_balance_cents >= 0),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- ---------- PARKINGS --------------------------------------------------------
-- One row per physical parking facility. device_token is the unique secret
-- baked into the firmware's WS_PATH (`/ws/<device_token>`); it identifies
-- which parking a hardware connection belongs to.
CREATE TABLE IF NOT EXISTS parkings (
    id                   BIGSERIAL PRIMARY KEY,
    name                 TEXT NOT NULL,
    capacity             INT NOT NULL CHECK (capacity > 0),
    price_per_hour_cents INT NOT NULL DEFAULT 400 CHECK (price_per_hour_cents >= 0),
    device_token         TEXT UNIQUE NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- ---------- RFID TAGS -------------------------------------------------------
-- A physical access card. uid_hex is the lowercase-hex encoding of the UID
-- read from the card (firmware sends raw bytes; backend hex-encodes for
-- storage and display). user_id NULL = unassigned (sitting in the tag store).
CREATE TABLE IF NOT EXISTS rfid_tags (
    id          BIGSERIAL PRIMARY KEY,
    uid_hex     TEXT UNIQUE NOT NULL,
    label       TEXT NOT NULL,
    user_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- ---------- PARKING SESSIONS ------------------------------------------------
-- One row per stay. exited_at NULL = session is still active (user is
-- currently parked). paid_amount_cents is the total credit deducted from the
-- user's wallet for this stay (settled at exit; could be split if we ever
-- support partial settlements, but for now it's a single deduction).
CREATE TABLE IF NOT EXISTS parking_sessions (
    id                BIGSERIAL PRIMARY KEY,
    parking_id        BIGINT NOT NULL REFERENCES parkings(id) ON DELETE RESTRICT,
    user_id           BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    rfid_tag_id       BIGINT NOT NULL REFERENCES rfid_tags(id) ON DELETE RESTRICT,
    entered_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    exited_at         TIMESTAMPTZ,
    paid_amount_cents INT NOT NULL DEFAULT 0
);

-- Partial indexes — fast lookups for "is this user/tag/parking currently in
-- an active session?" without scanning historical rows.
CREATE INDEX IF NOT EXISTS idx_parking_sessions_active_user
    ON parking_sessions(user_id) WHERE exited_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_parking_sessions_active_parking
    ON parking_sessions(parking_id) WHERE exited_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_parking_sessions_active_tag
    ON parking_sessions(rfid_tag_id) WHERE exited_at IS NULL;


-- ---------- PAYMENTS --------------------------------------------------------
-- One row per Stripe Checkout Session created when a user recharges credit.
-- 'pending' until Stripe webhook (or polling fallback) flips it to
-- 'completed' / 'expired' / 'failed'. amount_cents is what was on the
-- Checkout page; this is also the amount added to the wallet on completion.
CREATE TABLE IF NOT EXISTS payments (
    id                BIGSERIAL PRIMARY KEY,
    user_id           BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    stripe_session_id TEXT UNIQUE NOT NULL,
    amount_cents      INT NOT NULL CHECK (amount_cents > 0),
    status            TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'expired', 'failed')),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_payments_user
    ON payments(user_id, created_at DESC);


-- ---------- CREDIT TRANSACTIONS (LEDGER) ------------------------------------
-- Append-only ledger of every credit movement. Used to audit balances and
-- to render the user's transaction history. balance_after_cents is the
-- snapshot of users.credit_balance_cents immediately after this row was
-- written, so the dashboard can show a running balance without recomputing.
-- The CHECK constraint enforces that exactly the right reference is set
-- depending on `reason`.
CREATE TABLE IF NOT EXISTS credit_transactions (
    id                   BIGSERIAL PRIMARY KEY,
    user_id              BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    delta_cents          BIGINT NOT NULL,
    reason               TEXT NOT NULL CHECK (reason IN ('recharge', 'parking_session')),
    parking_session_id   BIGINT REFERENCES parking_sessions(id) ON DELETE SET NULL,
    payment_id           BIGINT REFERENCES payments(id) ON DELETE SET NULL,
    balance_after_cents  BIGINT NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

    CHECK (
        (reason = 'recharge'        AND payment_id IS NOT NULL AND parking_session_id IS NULL) OR
        (reason = 'parking_session' AND parking_session_id IS NOT NULL AND payment_id IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_credit_transactions_user
    ON credit_transactions(user_id, created_at DESC);
