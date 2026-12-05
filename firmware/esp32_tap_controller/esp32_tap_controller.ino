#include <Arduino.h>
#include <WiFi.h>        // [WIFI] Standard ESP32 Wi-Fi STA support
#include <HTTPClient.h>  // [WIFI] Lightweight HTTP POST telemetry client

// ============================================================================
// Microcontroller-Driven Public Drinking Water Tap Leakage Isolation Valve
// Hardware: ESP32 (38-Pin), YF-S201 Flow Sensor, 5V Relay + 12V NC Valve,
//           Active-LOW 3-Pin Buzzer (G27), Active-LOW Red LED (G25),
//           Manual Reset Pushbutton (G33)
// ============================================================================

// --- Pin Definitions (Matches Exact 38-Pin ESP32 Silkscreen) ---
#define FLOW_SENSOR_PIN   4     // G4  : YF-S201 pulse signal (via 10k/20k 3.3V divider)
#define VALVE_RELAY_PIN   26    // G26 : 5V Relay IN pin
#define BUZZER_PIN        27    // G27 : Active-LOW 3-Pin Buzzer I/O (beeps during fault)
#define FAULT_LED_PIN     25    // G25 : Active-LOW Red LED Cathode (solid ON during fault)
#define RESET_BTN_PIN     33    // G33 : Manual maintenance reset pushbutton to GND

// --- Hardware Polarity Flags ---
const bool RELAY_ACTIVE_LOW  = false;   // true = Relay energizes (opens NC valve) on LOW
const bool BUZZER_ACTIVE_LOW = true;   // true = Buzzer beeps when G27 is LOW
const bool LED_ACTIVE_LOW    = true;   // true = Red LED turns ON when G25 is LOW (wired to 3V3)

// --- Calibration & Leakage Thresholds ---
const float CALIBRATION_FACTOR       = 7.5;    // YF-S201: Frequency (Hz) = 7.5 * Flow (L/min)
const float MIN_FLOW_THRESHOLD       = 0.25;   // Ignore tiny air/drip noise below 0.25 L/min
const unsigned long FAULT_LIMIT_SEC  = 10;     // 10s for bench testing (CHANGE TO 300 FOR 5 MIN)
const unsigned long BEEP_INTERVAL_MS = 350;    // 350ms ON, 350ms OFF ("teee - teee - teee")

// --- [WIFI] Hotspot & Backend Configuration ---
const char* WIFI_SSID     = "ESP32_Tap";
const char* WIFI_PASSWORD = "taptest123";
const char* TELEMETRY_URL = "http://10.42.0.1:8000/api/telemetry";
const char* DEVICE_ID     = "tap-node-01";
const unsigned long WIFI_RETRY_MS  = 30000;
const unsigned long LOCK_SYNC_MS   = 1500;

// --- Runtime Telemetry Variables ---
volatile uint32_t pulseCount     = 0;
unsigned long lastSampleTime     = 0;
unsigned long continuousFlowSec  = 0;
float sessionVolumeLitres        = 0.0;
float lifetimeVolumeLitres       = 0.0;
uint32_t normalUseCycles         = 0;
uint32_t faultLockCount          = 0;
bool isFlowActive                = false;

// --- [WIFI] Non-blocking Wi-Fi Runtime State ---
unsigned long lastWifiRetryMs    = 0;
bool wifiWasConnected            = false;
WiFiClient wifiClient;

// --- Function Prototypes (Prevents C++ / .cpp.ino Forward-Declaration Errors) ---
void IRAM_ATTR onFlowPulse();
void setRelayState(bool openValveCmd);
void setBuzzerState(bool buzzerOn);
void setLedState(bool ledOn);
void openValve();
void lockValveAndWaitForReset();
void checkWiFiNonBlocking();                                              // [WIFI]
bool sendTelemetry(float flowLpm, bool valveOpen, bool alarmActive, const char* statusStr); // [WIFI]

// --- Interrupt Service Routine (Counts YF-S201 Pulses in Real Time) ---
void IRAM_ATTR onFlowPulse() {
  pulseCount++;
}

// --- Hardware Control Helpers ---
void setRelayState(bool openValveCmd) {
  digitalWrite(VALVE_RELAY_PIN, (RELAY_ACTIVE_LOW ? !openValveCmd : openValveCmd));
}

void setBuzzerState(bool buzzerOn) {
  digitalWrite(BUZZER_PIN, (BUZZER_ACTIVE_LOW ? !buzzerOn : buzzerOn));
}

void setLedState(bool ledOn) {
  digitalWrite(FAULT_LED_PIN, (LED_ACTIVE_LOW ? !ledOn : ledOn));
}

// --- [WIFI] Non-blocking Wi-Fi Connection & Reconnect Helper ---
void checkWiFiNonBlocking() {
  wl_status_t st = WiFi.status();
  if (st == WL_CONNECTED) {
    if (!wifiWasConnected) {
      wifiWasConnected = true;
      Serial.printf("[WIFI] Connected! IP: %s\n", WiFi.localIP().toString().c_str());
    }
    return;
  }
  wifiWasConnected = false;
  unsigned long now = millis();
  if (now - lastWifiRetryMs >= WIFI_RETRY_MS) {
    lastWifiRetryMs = now;
    Serial.printf("[WIFI] Waiting for IP (status=%d)...\n", (int)st);
    WiFi.reconnect();
  }
}

// --- [WIFI] Non-blocking HTTP Telemetry POST & Remote Reset Check ---
bool sendTelemetry(float flowLpm, bool valveOpen, bool alarmActive, const char* statusStr) {
  if (WiFi.status() != WL_CONNECTED) return false;

  HTTPClient http;
  if (!http.begin(wifiClient, TELEMETRY_URL)) return false;
  http.setConnectTimeout(300);  // Short timeout so unreachable host never stalls timers
  http.setTimeout(500);
  http.addHeader("Content-Type", "application/json");

  char payload[256];
  snprintf(payload, sizeof(payload),
           "{\"device_id\":\"%s\",\"flow_rate_lpm\":%.3f,\"total_liters\":%.4f,"
           "\"continuous_seconds\":%lu,\"valve_open\":%s,\"alarm_active\":%s,\"status\":\"%s\"}",
           DEVICE_ID,
           flowLpm,
           lifetimeVolumeLitres,
           continuousFlowSec,
           valveOpen ? "true" : "false",
           alarmActive ? "true" : "false",
           statusStr);

  int httpCode = http.POST(payload);
  bool remoteReset = false;
  if (httpCode >= 200 && httpCode < 300) {
    String resp = http.getString();
    if (resp.indexOf("\"reset\":true") >= 0 || resp.indexOf("\"reset\": true") >= 0) {
      remoteReset = true;
    }
  }
  http.end();
  return remoteReset;
}

// --- Open Valve & Reset Session Counters ---
void openValve() {
  continuousFlowSec   = 0;
  sessionVolumeLitres = 0.0;
  isFlowActive        = false;

  setRelayState(true);   // Energize relay -> NC solenoid valve opens
  setBuzzerState(false); // Silence buzzer
  setLedState(false);    // Turn off Red LED

  noInterrupts();
  pulseCount = 0;
  interrupts();
  lastSampleTime = millis();

  Serial.println("\n----------------------------------------------------------------------------------");
  Serial.println("[STATE: NORMAL_MONITORING] Solenoid Valve: OPEN | LED: OFF | Buzzer: OFF");
  Serial.printf("[CONFIG] Flow Threshold: >= %.2f L/min | Fault Isolation Limit: %lu sec\n",
                MIN_FLOW_THRESHOLD, FAULT_LIMIT_SEC);
  Serial.println("----------------------------------------------------------------------------------");
  Serial.println(" STATE   | PULSES/s | FREQ (Hz) | FLOW (L/min) | SESSION (L) | TOTAL (L) | TIMER");
  Serial.println("----------------------------------------------------------------------------------");
}

// --- Fault Isolation Lock: Solid Red LED + Pulsing Buzzer ("teee - teee - teee") ---
void lockValveAndWaitForReset() {
  faultLockCount++;
  setRelayState(false);  // De-energize relay -> NC solenoid valve snaps CLOSED
  setLedState(true);     // Keep Red LED constantly ON while valve is locked

  bool buzzerPulseState        = true;
  unsigned long lastBeepToggle = millis();
  unsigned long lastReminder   = millis();
  unsigned long lastLockSync   = 0; // [WIFI] Send LOCKED telemetry immediately on entry

  setBuzzerState(buzzerPulseState);  // Start first beep immediately

  Serial.println("\n==================================================================================");
  Serial.printf("[FAULT #%lu] CONTINUOUS FLOW LIMIT REACHED (%lu sec)!\n", faultLockCount, FAULT_LIMIT_SEC);
  Serial.printf("[ACTION]   Solenoid Valve: LOCKED CLOSED | Red LED: SOLID ON | Buzzer: PULSING\n");
  Serial.printf("[METRICS]  Water Dispensed Before Cutoff: %.3f L | Lifetime Total: %.3f L\n",
                sessionVolumeLitres, lifetimeVolumeLitres);
  Serial.println("[HOLD]     System halted. Fix tap/leak, then press MANUAL RESET (G33) to reopen.");
  Serial.println("==================================================================================\n");

  // Blocking safety hold until physical button press on G33 (or [WIFI] dashboard reset)
  while (true) {
    unsigned long now = millis();

    // 1. Toggle ONLY the buzzer every 350ms ("teee - teee - teee"); Red LED stays solid ON
    if (now - lastBeepToggle >= BEEP_INTERVAL_MS) {
      lastBeepToggle = now;
      buzzerPulseState = !buzzerPulseState;
      setBuzzerState(buzzerPulseState);
    }

    // 2. Instantaneous manual reset check on G33
    if (digitalRead(RESET_BTN_PIN) == LOW) {
      delay(50);  // Debounce check
      if (digitalRead(RESET_BTN_PIN) == LOW) {
        setBuzzerState(false);  // Silence buzzer immediately on press
        Serial.println("[INPUT] Reset button pressed... release button to confirm.");
        while (digitalRead(RESET_BTN_PIN) == LOW) {
          delay(10);
        }
        Serial.println("[RESET] Manual reset confirmed! Clearing fault state and reopening valve...");
        openValve();
        sendTelemetry(0.0f, true, false, "NORMAL"); // [WIFI] Notify dashboard of reset
        return;
      }
    }

    // [WIFI] 2b. Non-blocking Wi-Fi sync & remote dashboard reset check
    checkWiFiNonBlocking();
    if (now - lastLockSync >= LOCK_SYNC_MS) {
      lastLockSync = now;
      if (sendTelemetry(0.0f, false, true, "LOCKED")) {
        setBuzzerState(false);
        Serial.println("[WIFI] Remote dashboard reset received! Clearing fault state and reopening valve...");
        openValve();
        sendTelemetry(0.0f, true, false, "NORMAL");
        return;
      }
    }

    // 3. Print reminder every 5 seconds while locked
    if (now - lastReminder >= 5000) {
      lastReminder = now;
      Serial.println("[LOCKED] Valve remains CLOSED (LED ON). Waiting for MANUAL RESET button (G33)...");
    }

    delay(10);
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);

  // Pre-load safe output states BEFORE setting pinMode(OUTPUT) to prevent boot chirp/flicker
  setRelayState(true);
  setBuzzerState(false);
  setLedState(false);

  pinMode(FLOW_SENSOR_PIN, INPUT_PULLUP);
  pinMode(VALVE_RELAY_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(FAULT_LED_PIN, OUTPUT);
  pinMode(RESET_BTN_PIN, INPUT_PULLUP);

  Serial.println("\n==================================================================================");
  Serial.println("   PUBLIC DRINKING WATER TAP LEAKAGE ISOLATION SYSTEM - BOOT & SELF-CHECK");
  Serial.println("==================================================================================");
  Serial.printf(" Pins -> Sensor: G%d | Relay: G%d | Buzzer: G%d | Fault LED: G%d | Reset Btn: G%d\n",
                FLOW_SENSOR_PIN, VALVE_RELAY_PIN, BUZZER_PIN, FAULT_LED_PIN, RESET_BTN_PIN);
  Serial.printf(" Logic -> Relay Active-%s | Buzzer Active-%s | LED Active-%s | Cal Factor: %.1f\n",
                RELAY_ACTIVE_LOW ? "LOW" : "HIGH",
                BUZZER_ACTIVE_LOW ? "LOW" : "HIGH",
                LED_ACTIVE_LOW ? "LOW" : "HIGH",
                CALIBRATION_FACTOR);

  // Brief 250ms startup beep/LED check so you know buzzer & LED wiring works immediately
  Serial.println("[SELF-TEST] Testing Buzzer & Red LED (250ms)...");
  setBuzzerState(true);
  setLedState(true);
  delay(250);
  setBuzzerState(false);
  setLedState(false);
  Serial.println("[SELF-TEST] Indicator check complete.");

  // [WIFI] Non-blocking Wi-Fi STA initialization with static IP (bypasses DHCP delay)
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.config(IPAddress(10, 42, 0, 50), IPAddress(10, 42, 0, 1), IPAddress(255, 255, 255, 0));
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lastWifiRetryMs = millis();
  Serial.printf("[WIFI] Connecting in background to '%s' -> %s\n", WIFI_SSID, TELEMETRY_URL);

  attachInterrupt(digitalPinToInterrupt(FLOW_SENSOR_PIN), onFlowPulse, RISING);
  openValve();
}

void loop() {
  unsigned long now = millis();

  checkWiFiNonBlocking(); // [WIFI] Non-blocking reconnect if hotspot drops

  // Sample once every 1000 ms (1 second)
  if (now - lastSampleTime >= 1000) {
    noInterrupts();
    uint32_t pulses = pulseCount;
    pulseCount = 0;
    interrupts();

    float elapsedSec = (now - lastSampleTime) / 1000.0;
    lastSampleTime = now;

    float frequencyHz    = pulses / elapsedSec;
    float flowRateLPM    = frequencyHz / CALIBRATION_FACTOR;
    float volumeThisSec  = (flowRateLPM / 60.0) * elapsedSec;
    sessionVolumeLitres  += volumeThisSec;
    lifetimeVolumeLitres += volumeThisSec;

    const char* stateLabel = "IDLE   ";

    if (flowRateLPM >= MIN_FLOW_THRESHOLD) {
      if (!isFlowActive) {
        isFlowActive = true;
        Serial.println("[EVENT] Water flow started -> Continuous usage timer running.");
      }
      continuousFlowSec++;
      stateLabel = "FLOWING";
    } else {
      if (isFlowActive) {
        normalUseCycles++;
        Serial.printf("[NORMAL USE #%lu] Tap closed cleanly after %lu sec (%.3f L). Timer reset to 0s.\n",
                      normalUseCycles, continuousFlowSec, sessionVolumeLitres);
        sessionVolumeLitres = 0.0;
        isFlowActive = false;
      }
      continuousFlowSec = 0;
    }

    // Print aligned 1-second telemetry row
    Serial.printf(" %s | %8lu | %9.1f | %12.2f | %11.3f | %9.3f | %3lu / %lus\n",
                  stateLabel,
                  pulses,
                  frequencyHz,
                  flowRateLPM,
                  sessionVolumeLitres,
                  lifetimeVolumeLitres,
                  continuousFlowSec,
                  FAULT_LIMIT_SEC);

    // Trigger valve lock if continuous flow reaches threshold
    if (continuousFlowSec >= FAULT_LIMIT_SEC) {
      lockValveAndWaitForReset();
      return;
    }

    // [WIFI] Post 1-second telemetry to FastAPI backend & handle optional remote reset
    const char* apiStatus = (continuousFlowSec >= (FAULT_LIMIT_SEC / 2)) ? "WARNING" : "NORMAL";
    if (sendTelemetry(flowRateLPM, true, false, apiStatus)) {
      openValve();
    }
  }
}
