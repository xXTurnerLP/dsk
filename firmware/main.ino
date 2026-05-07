// =============================================================================
// Paid Parking Management System — ESP32-DevKitC firmware
// -----------------------------------------------------------------------------
// The firmware is a dumb slave: it connects to a backend WebSocket server,
// receives binary command packets, executes them on hardware, and emits
// binary notification packets. It never makes decisions on its own.
//
// Hardware:
//   - ESP32-DevKitC
//   - I2C 16x2 LCD (PCF8574 backpack)
//   - RC522 RFID reader on hardware SPI
//   - 2x SG90 servos (ingress + egress barriers)
//
// Wire protocol summary (see proto:: namespace below for details):
//   In : [01]+lcd, [02]+servo, [03]+notif_cfg, [04]reset
//   Out: [64 (=100)] + notif_type + optional payload
// =============================================================================

#include <Arduino.h>
#include <WiFi.h>
#include <WebSocketsClient.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <SPI.h>
#include <MFRC522.h>
#include <ESP32Servo.h>

// =============================================================================
// CONFIGURATION  -- everything tweakable lives here
// =============================================================================
namespace cfg {

    // ---- WiFi ----
    constexpr const char* WIFI_SSID = "SSID";
    constexpr const char* WIFI_PASSWORD = "PASS";
    constexpr unsigned long WIFI_CONNECT_TIMEOUT_MS = 15000;

    // ---- WebSocket ----
    constexpr const char*   WS_HOST                    = "url";
    constexpr uint16_t      WS_PORT                    = 3000;
    constexpr const char*   WS_PATH                    = "/ws";
    constexpr const char*   WS_IDENTITY                = "parking-1";  // unique per device
    constexpr bool          WS_USE_SSL                 = false;    // true -> wss://
    constexpr unsigned long WS_RECONNECT_INTERVAL_MS   = 3000;

    // ---- I2C / LCD ----
    constexpr uint8_t I2C_SDA_PIN                      = 21;
    constexpr uint8_t I2C_SCL_PIN                      = 22;
    constexpr uint8_t LCD_I2C_ADDR                     = 0x27;     // 0x3F on some clones
    constexpr uint8_t LCD_COLS                         = 16;
    constexpr uint8_t LCD_ROWS                         = 2;

    // ---- RC522 RFID (hardware SPI: SCK=18, MISO=19, MOSI=23) ----
    constexpr uint8_t       RFID_SS_PIN                = 5;
    constexpr uint8_t       RFID_RST_PIN               = 17;
    constexpr unsigned long RFID_POLL_INTERVAL_MS      = 100;
    // Suppress repeated detections of the same UID within this window.
    // Set to 0 to fire NOTIF_RFID_DETECTED on every poll that sees a card.
    constexpr unsigned long RFID_DEDUPE_INTERVAL_MS    = 2000;

    // ---- Servos (SG90) ----
    constexpr uint8_t  SERVO_INGRESS_PIN               = 16;
    constexpr uint8_t  SERVO_EGRESS_PIN                = 4;
    constexpr uint8_t  SERVO_CLOSED_ANGLE              = 0;
    constexpr uint8_t  SERVO_OPEN_ANGLE                = 90;
    // Estimated full sweep time. Used to time NOTIF_BARRIER_DONE since SG90
    // gives no position feedback. Tune after seeing real movement under load.
    constexpr uint16_t SERVO_MOVE_TIME_MS              = 1000;
    constexpr uint16_t SERVO_MIN_PULSE_US              = 500;
    constexpr uint16_t SERVO_MAX_PULSE_US              = 2400;

    // ---- Serial ----
    constexpr unsigned long SERIAL_BAUD                = 115200;

    // ---- Misc ----
    constexpr size_t MAX_ERROR_MSG_LEN                 = 200;
}

// =============================================================================
// PROTOCOL
// -----------------------------------------------------------------------------
// All multi-byte ints are little-endian. All variable-length data is
// length-prefixed with a single byte (max 255 bytes per field).
// Each WS message is exactly one binary packet.
//
// ----- Inbound (backend -> firmware) -----
//   CMD_LCD          [0x01][topLen][topData..][botLen][botData..]
//                       len 0   = leave row unchanged
//                       len 255 = clear row (fill with spaces)
//                       len 1..254 = ASCII payload (truncated/padded to LCD_COLS)
//   CMD_SERVO        [0x02][barrierId][openBool]
//                       barrierId: 0=ingress, 1=egress
//                       openBool : 0=closed, !=0 open
//   CMD_NOTIF_CONFIG [0x03][notifType][enabledBool]
//   CMD_RESET        [0x04]
//
// ----- Outbound (firmware -> backend) -----
//   All notifications start with: [0x64 (=100)][notifType]
//
//   NOTIF_LCD_DONE       (0): no payload
//   NOTIF_BARRIER_DONE   (1): [barrierId][isOpen]
//   NOTIF_RFID_DETECTED  (2): [uidLen][uid..]
//   NOTIF_ERROR          (3): [msgLen][asciiMsg..]
//   NOTIF_ACK            (4): [ackedCmdId]
//   NOTIF_BOOT           (5): no payload
//   NOTIF_INIT           (6): no payload
// =============================================================================
namespace proto {

    enum CommandId : uint8_t {
        CMD_LCD             = 1,
        CMD_SERVO           = 2,
        CMD_NOTIF_CONFIG    = 3,
        CMD_RESET           = 4,
    };

    enum NotifType : uint8_t {
        NOTIF_LCD_DONE      = 0,
        NOTIF_BARRIER_DONE  = 1,
        NOTIF_RFID_DETECTED = 2,
        NOTIF_ERROR         = 3,
        NOTIF_ACK           = 4,
        NOTIF_BOOT          = 5,
        NOTIF_INIT          = 6,
        NOTIF_TYPE_COUNT
    };

    constexpr uint8_t NOTIF_PACKET_ID = 100;

    constexpr uint8_t LCD_LEN_KEEP    = 0;
    constexpr uint8_t LCD_LEN_CLEAR   = 255;

    constexpr uint8_t BARRIER_INGRESS = 0;
    constexpr uint8_t BARRIER_EGRESS  = 1;
    constexpr uint8_t BARRIER_COUNT   = 2;
}

// =============================================================================
// GLOBAL STATE
// =============================================================================
LiquidCrystal_I2C lcd(cfg::LCD_I2C_ADDR, cfg::LCD_COLS, cfg::LCD_ROWS);
MFRC522           rfid(cfg::RFID_SS_PIN, cfg::RFID_RST_PIN);
Servo             servoIngress;
Servo             servoEgress;
WebSocketsClient  ws;

// All notification types start enabled at power-up.
bool notifEnabled[proto::NOTIF_TYPE_COUNT];

struct PendingBarrier {
    bool          active    = false;
    uint8_t       barrierId = 0;
    bool          isOpen    = false;
    unsigned long doneAt    = 0;
};
PendingBarrier pendingBarriers[proto::BARRIER_COUNT];

struct RfidDedupe {
    uint8_t       lastUid[10] = {0};
    uint8_t       lastUidLen  = 0;
    unsigned long lastSeenAt  = 0;
};
RfidDedupe rfidDedupe;

unsigned long lastRfidPollAt   = 0;
bool          wsConnected      = false;
bool          bootNotifQueued  = true;   // set at boot, cleared after first WS connect
bool          initNotifQueued  = false;  // set after peripheral init, cleared after first WS connect

// =============================================================================
// UTILITIES
// =============================================================================
static void serialLog(const char* tag, const char* msg) {
    Serial.print('[');
    Serial.print(tag);
    Serial.print("] ");
    Serial.println(msg);
}

static void displayError(const char* line1, const char* line2) {
    Serial.print("[ERROR] ");
    Serial.println(line1);
    if (line2) {
        Serial.print("        ");
        Serial.println(line2);
    }
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print(line1);
    if (line2 && cfg::LCD_ROWS > 1) {
        lcd.setCursor(0, 1);
        lcd.print(line2);
    }
}

// =============================================================================
// NOTIFICATION SEND
// =============================================================================
static void sendNotif(proto::NotifType type,
                      const uint8_t* payload = nullptr,
                      size_t payloadLen = 0) {
    if (type >= proto::NOTIF_TYPE_COUNT) return;
    if (!notifEnabled[type]) return;
    if (!wsConnected) return;

    uint8_t buf[260];
    size_t pos = 0;
    buf[pos++] = proto::NOTIF_PACKET_ID;
    buf[pos++] = static_cast<uint8_t>(type);

    if (payload && payloadLen > 0) {
        if (payloadLen > sizeof(buf) - pos) payloadLen = sizeof(buf) - pos;
        memcpy(buf + pos, payload, payloadLen);
        pos += payloadLen;
    }
    ws.sendBIN(buf, pos);
}

static void sendAck(uint8_t cmdId) {
    sendNotif(proto::NOTIF_ACK, &cmdId, 1);
}

static void sendError(const char* msg) {
    size_t len = strlen(msg);
    if (len > cfg::MAX_ERROR_MSG_LEN) len = cfg::MAX_ERROR_MSG_LEN;
    uint8_t buf[1 + cfg::MAX_ERROR_MSG_LEN];
    buf[0] = static_cast<uint8_t>(len);
    memcpy(buf + 1, msg, len);
    sendNotif(proto::NOTIF_ERROR, buf, 1 + len);
    serialLog("ERR", msg);
}

// =============================================================================
// LCD COMMAND
// =============================================================================
static void applyLcdRow(uint8_t row, uint8_t lenField, const uint8_t* data) {
    if (lenField == proto::LCD_LEN_KEEP) return;

    lcd.setCursor(0, row);
    if (lenField == proto::LCD_LEN_CLEAR) {
        for (uint8_t i = 0; i < cfg::LCD_COLS; i++) lcd.print(' ');
        return;
    }

    uint8_t writeLen = (lenField > cfg::LCD_COLS) ? cfg::LCD_COLS : lenField;
    for (uint8_t i = 0; i < writeLen; i++) {
        char c = static_cast<char>(data[i]);
        if (c < 0x20 || c > 0x7E) c = '?';     // ASCII printable only
        lcd.print(c);
    }
    // Pad remainder of the row so old chars don't bleed through.
    for (uint8_t i = writeLen; i < cfg::LCD_COLS; i++) lcd.print(' ');
}

static void handleLcdCmd(const uint8_t* body, size_t len) {
    // Minimum packet: topLen + botLen, both as KEEP/CLEAR sentinels (no payload).
    if (len < 2) { sendError("LCD: too short"); return; }

    size_t pos = 0;

    // ---- Top row ----
    uint8_t topLen = body[pos++];
    const uint8_t* topData = nullptr;
    const bool topHasPayload =
        (topLen != proto::LCD_LEN_KEEP) && (topLen != proto::LCD_LEN_CLEAR);
    if (topHasPayload) {
        if (pos + topLen > len) { sendError("LCD: top truncated"); return; }
        topData = body + pos;
        pos += topLen;
    }

    // ---- Bottom row ----
    if (pos >= len) { sendError("LCD: missing bot"); return; }
    uint8_t botLen = body[pos++];
    const uint8_t* botData = nullptr;
    const bool botHasPayload =
        (botLen != proto::LCD_LEN_KEEP) && (botLen != proto::LCD_LEN_CLEAR);
    if (botHasPayload) {
        if (pos + botLen > len) { sendError("LCD: bot truncated"); return; }
        botData = body + pos;
        pos += botLen;
    }

    // Each row is independent: KEEP=skip, CLEAR=blank, otherwise write payload.
    applyLcdRow(0, topLen, topData);
    applyLcdRow(1, botLen, botData);

    sendNotif(proto::NOTIF_LCD_DONE);
}

// =============================================================================
// SERVO COMMAND
// =============================================================================
static void writeBarrierAngle(uint8_t barrierId, bool isOpen) {
    Servo* s = (barrierId == proto::BARRIER_INGRESS) ? &servoIngress : &servoEgress;
    uint8_t angle = isOpen ? cfg::SERVO_OPEN_ANGLE : cfg::SERVO_CLOSED_ANGLE;
    s->write(angle);
}

static void closeBarriersBlocking() {
    writeBarrierAngle(proto::BARRIER_INGRESS, false);
    writeBarrierAngle(proto::BARRIER_EGRESS,  false);
    delay(cfg::SERVO_MOVE_TIME_MS);
}

static void handleServoCmd(const uint8_t* body, size_t len) {
    if (len < 2) { sendError("Servo: too short"); return; }
    uint8_t barrierId = body[0];
    bool    isOpen    = body[1] != 0;
    if (barrierId >= proto::BARRIER_COUNT) { sendError("Servo: bad barrier id"); return; }

    writeBarrierAngle(barrierId, isOpen);

    PendingBarrier& pb = pendingBarriers[barrierId];
    pb.active    = true;
    pb.barrierId = barrierId;
    pb.isOpen    = isOpen;
    pb.doneAt    = millis() + cfg::SERVO_MOVE_TIME_MS;
}

static void servicePendingBarriers() {
    unsigned long now = millis();
    for (uint8_t i = 0; i < proto::BARRIER_COUNT; i++) {
        PendingBarrier& pb = pendingBarriers[i];
        // Signed-cast subtraction to handle millis() wrap correctly.
        if (pb.active && static_cast<int32_t>(now - pb.doneAt) >= 0) {
            pb.active = false;
            uint8_t payload[2] = {
                pb.barrierId,
                static_cast<uint8_t>(pb.isOpen ? 1 : 0)
            };
            sendNotif(proto::NOTIF_BARRIER_DONE, payload, sizeof(payload));
        }
    }
}

// =============================================================================
// NOTIFICATION CONFIG COMMAND
// =============================================================================
static void handleNotifConfigCmd(const uint8_t* body, size_t len) {
    if (len < 2) { sendError("NotifCfg: too short"); return; }
    uint8_t type    = body[0];
    bool    enabled = body[1] != 0;
    if (type >= proto::NOTIF_TYPE_COUNT) { sendError("NotifCfg: bad type"); return; }
    notifEnabled[type] = enabled;
}

// =============================================================================
// RESET COMMAND
// =============================================================================
static void doReset() {
    serialLog("RESET", "Closing barriers and restarting");
    closeBarriersBlocking();
    ws.loop();          // best-effort flush of pending sends
    Serial.flush();
    delay(50);
    ESP.restart();
}

// =============================================================================
// RFID
// =============================================================================
static void pollRfid() {
    unsigned long now = millis();
    if (now - lastRfidPollAt < cfg::RFID_POLL_INTERVAL_MS) return;
    lastRfidPollAt = now;

    if (!rfid.PICC_IsNewCardPresent()) return;
    if (!rfid.PICC_ReadCardSerial())   return;

    uint8_t uidLen = rfid.uid.size;
    if (uidLen == 0 || uidLen > sizeof(rfidDedupe.lastUid)) {
        rfid.PICC_HaltA();
        return;
    }

    // Dedupe identical UID re-reads.
    bool sameAsLast =
        (uidLen == rfidDedupe.lastUidLen) &&
        (memcmp(rfid.uid.uidByte, rfidDedupe.lastUid, uidLen) == 0);
    if (cfg::RFID_DEDUPE_INTERVAL_MS > 0 &&
        sameAsLast &&
        (now - rfidDedupe.lastSeenAt) < cfg::RFID_DEDUPE_INTERVAL_MS) {
        rfidDedupe.lastSeenAt = now;
        rfid.PICC_HaltA();
        return;
    }

    memcpy(rfidDedupe.lastUid, rfid.uid.uidByte, uidLen);
    rfidDedupe.lastUidLen = uidLen;
    rfidDedupe.lastSeenAt = now;

    uint8_t payload[1 + sizeof(rfidDedupe.lastUid)];
    payload[0] = uidLen;
    memcpy(payload + 1, rfid.uid.uidByte, uidLen);
    sendNotif(proto::NOTIF_RFID_DETECTED, payload, 1 + uidLen);

    rfid.PICC_HaltA();
}

// =============================================================================
// PACKET DISPATCH
// =============================================================================
static void handlePacket(const uint8_t* data, size_t len) {
    if (len < 1) { sendError("Empty packet"); return; }
    uint8_t cmdId = data[0];
    const uint8_t* body = data + 1;
    size_t bodyLen = len - 1;

    // ACK first, applies to all commands per spec.
    sendAck(cmdId);

    switch (cmdId) {
        case proto::CMD_LCD:           handleLcdCmd(body, bodyLen);          break;
        case proto::CMD_SERVO:         handleServoCmd(body, bodyLen);        break;
        case proto::CMD_NOTIF_CONFIG:  handleNotifConfigCmd(body, bodyLen);  break;
        case proto::CMD_RESET:         doReset();                            break;
        default:                       sendError("Unknown cmd id");          break;
    }
}

// =============================================================================
// WS EVENT HANDLER
// =============================================================================
static void onWsEvent(WStype_t type, uint8_t* payload, size_t len) {
    switch (type) {
        case WStype_CONNECTED:
            wsConnected = true;
            serialLog("WS", "Connected");
            // Flush queued boot/init notifications (BOOT first, then INIT).
            if (bootNotifQueued) { sendNotif(proto::NOTIF_BOOT); bootNotifQueued = false; }
            if (initNotifQueued) { sendNotif(proto::NOTIF_INIT); initNotifQueued = false; }
            break;

        case WStype_DISCONNECTED:
            wsConnected = false;
            serialLog("WS", "Disconnected");
            break;

        case WStype_BIN:
            handlePacket(payload, len);
            break;

        case WStype_TEXT:    // ignored — we are binary-only
        case WStype_PING:
        case WStype_PONG:
        case WStype_ERROR:
        default:
            break;
    }
}

// =============================================================================
// INIT HELPERS
// =============================================================================
static void initNotifConfig() {
    for (uint8_t i = 0; i < proto::NOTIF_TYPE_COUNT; i++) notifEnabled[i] = true;
}

static void initLcd() {
    Wire.begin(cfg::I2C_SDA_PIN, cfg::I2C_SCL_PIN);
    lcd.init();
    lcd.backlight();
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Booting...");
}

static void initRfidHw() {
    SPI.begin();
    rfid.PCD_Init();
}

static void initServosHw() {
    ESP32PWM::allocateTimer(0);
    ESP32PWM::allocateTimer(1);
    servoIngress.setPeriodHertz(50);
    servoEgress.setPeriodHertz(50);
    servoIngress.attach(cfg::SERVO_INGRESS_PIN, cfg::SERVO_MIN_PULSE_US, cfg::SERVO_MAX_PULSE_US);
    servoEgress.attach (cfg::SERVO_EGRESS_PIN,  cfg::SERVO_MIN_PULSE_US, cfg::SERVO_MAX_PULSE_US);
    servoIngress.write(cfg::SERVO_CLOSED_ANGLE);
    servoEgress.write (cfg::SERVO_CLOSED_ANGLE);
}

static void connectWifiBlocking() {
    Serial.print("[WiFi] Connecting to ");
    Serial.println(cfg::WIFI_SSID);
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("WiFi connect...");

    WiFi.mode(WIFI_STA);
    WiFi.begin(cfg::WIFI_SSID, cfg::WIFI_PASSWORD);

    unsigned long start = millis();
    while (WiFi.status() != WL_CONNECTED) {
        if (millis() - start > cfg::WIFI_CONNECT_TIMEOUT_MS) {
            displayError("WiFi timeout", "Restarting");
            delay(2000);
            ESP.restart();
        }
        delay(250);
        Serial.print('.');
    }
    Serial.println();
    Serial.print("[WiFi] OK ip=");
    Serial.println(WiFi.localIP());

    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("WiFi OK");
    lcd.setCursor(0, 1);
    lcd.print(WiFi.localIP());
}

static void initWsClient() {
    // Build the full URL path: "{WS_PATH}/{WS_IDENTITY}". The WebSockets
    // library copies this on begin(), so a stack buffer is safe.
    char fullPath[128];
    snprintf(fullPath, sizeof(fullPath), "%s/%s", cfg::WS_PATH, cfg::WS_IDENTITY);

    if (cfg::WS_USE_SSL) {
        ws.beginSSL(cfg::WS_HOST, cfg::WS_PORT, fullPath);
    } else {
        ws.begin(cfg::WS_HOST, cfg::WS_PORT, fullPath);
    }
    ws.onEvent(onWsEvent);
    ws.setReconnectInterval(cfg::WS_RECONNECT_INTERVAL_MS);
}

// =============================================================================
// SETUP / LOOP
// =============================================================================
void setup() {
    Serial.begin(cfg::SERIAL_BAUD);
    delay(100);
    Serial.println();
    serialLog("BOOT", "Parking firmware starting");

    initNotifConfig();
    initLcd();
    initServosHw();
    initRfidHw();

    // Peripherals are now in their default state — queue the INIT notification
    // (BOOT was already queued at global-init time).
    initNotifQueued = true;

    connectWifiBlocking();
    initWsClient();

    serialLog("BOOT", "Ready");
}

void loop() {
    // WiFi-drop safe state: close barriers and restart until WiFi comes back.
    if (WiFi.status() != WL_CONNECTED) {
        serialLog("WiFi", "Lost - entering safe state");
        displayError("WiFi lost", "Restarting...");
        closeBarriersBlocking();
        delay(1500);
        ESP.restart();
    }

    ws.loop();
    pollRfid();
    servicePendingBarriers();
}