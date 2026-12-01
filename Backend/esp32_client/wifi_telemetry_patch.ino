#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <string.h>
#include <WiFi.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>

// Configure these values before flashing. Use HTTPS with the API's CA certificate
// outside a trusted local network; TLS certificate checks are never disabled.
const char *WIFI_SSID = "replace-me";
const char *WIFI_PASSWORD = "replace-me";
const char *API_BASE_URL = "http://192.168.1.10:8000";
const char *API_ROOT_CA = ""; // Paste the server's PEM root/intermediate CA for HTTPS.
const char *DEVICE_ID = "tap-001";
const char *DEVICE_KEY = "replace-with-the-provisioned-device-key";
const char *API_PREFIX = "/api/v1";

constexpr uint8_t FLOW_SENSOR_PIN = 4;
constexpr uint8_t VALVE_RELAY_PIN = 26;
constexpr uint8_t BUZZER_PIN = 27;
constexpr uint8_t FAULT_LED_PIN = 25;
constexpr uint8_t RESET_BTN_PIN = 33;
constexpr float CALIBRATION_FACTOR = 7.5f;
float minFlowThresholdLpm = 0.25f;
uint32_t faultLimitSec = 300; // Set the backend device limit to 10 for bench testing.
constexpr uint32_t BUZZER_INTERVAL_MS = 350;

volatile uint32_t flowPulses = 0;
Preferences preferences;
WiFiClient plainClient;
WiFiClientSecure secureClient;

bool faultLatched = false;
bool manualValveClosed = false;
bool valveOpen = true;
bool buzzerOn = false;
bool cleanCyclePending = false;
bool physicalResetPending = false;
uint32_t continuousFlowSec = 0;
uint64_t continuousFlowMs = 0;
float flowRateLpm = 0.0f;
float sessionVolumeL = 0.0f;
uint32_t lastSampleMs = 0;
uint32_t lastTelemetryMs = 0;
uint32_t lastCommandPollMs = 0;
uint32_t lastBuzzerToggleMs = 0;
uint32_t lastButtonChangeMs = 0;
uint32_t lastReconnectMs = 0;
bool previousButtonReading = HIGH;

void IRAM_ATTR onFlowPulse() {
  ++flowPulses;
}

String apiUrl(const String &path) {
  return String(API_BASE_URL) + API_PREFIX + path;
}

bool beginHttp(HTTPClient &http, const String &url) {
  if (url.startsWith("https://")) {
    if (strlen(API_ROOT_CA) == 0) {
      Serial.println("HTTPS configured but API_ROOT_CA is empty.");
      return false;
    }
    secureClient.setCACert(API_ROOT_CA);
    return http.begin(secureClient, url);
  }
  return http.begin(plainClient, url);
}

void setValve(bool open) {
  valveOpen = open;
  digitalWrite(VALVE_RELAY_PIN, open ? LOW : HIGH); // Active-LOW relay.
}

void setFault(bool latched) {
  const bool changed = faultLatched != latched;
  faultLatched = latched;
  if (changed) preferences.putBool("fault", faultLatched);
  if (faultLatched) {
    manualValveClosed = false;
    setValve(false);
    digitalWrite(FAULT_LED_PIN, LOW); // Active-LOW red LED.
  } else {
    digitalWrite(FAULT_LED_PIN, HIGH);
    digitalWrite(BUZZER_PIN, HIGH);
    buzzerOn = false;
    continuousFlowSec = 0;
    continuousFlowMs = 0;
    sessionVolumeL = 0.0f;
    cleanCyclePending = false;
    setValve(!manualValveClosed);
  }
}

void applyOutputs() {
  if (faultLatched) {
    setValve(false);
    digitalWrite(FAULT_LED_PIN, LOW);
    const uint32_t now = millis();
    if (now - lastBuzzerToggleMs >= BUZZER_INTERVAL_MS) {
      lastBuzzerToggleMs = now;
      buzzerOn = !buzzerOn;
      digitalWrite(BUZZER_PIN, buzzerOn ? LOW : HIGH);
    }
  } else {
    digitalWrite(FAULT_LED_PIN, HIGH);
    digitalWrite(BUZZER_PIN, HIGH);
    buzzerOn = false;
    setValve(!manualValveClosed);
  }
}

void resetFromButton(bool physical = false) {
  const bool wasFaulted = faultLatched;
  setFault(false);
  if (physical && wasFaulted) physicalResetPending = true;
}

void checkPhysicalReset() {
  const bool reading = digitalRead(RESET_BTN_PIN);
  const uint32_t now = millis();
  if (reading != previousButtonReading) {
    previousButtonReading = reading;
    lastButtonChangeMs = now;
  }
  if (reading == LOW && now - lastButtonChangeMs >= 40) {
    resetFromButton(true);
    while (digitalRead(RESET_BTN_PIN) == LOW) {
      delay(5);
    }
    previousButtonReading = HIGH;
  }
}

bool postJson(const String &path, JsonDocument &document, String *responseBody = nullptr) {
  if (WiFi.status() != WL_CONNECTED) return false;
  HTTPClient http;
  if (!beginHttp(http, apiUrl(path))) return false;
  http.setConnectTimeout(1000);
  http.setTimeout(1000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-ID", DEVICE_ID);
  http.addHeader("X-Device-Key", DEVICE_KEY);
  String body;
  serializeJson(document, body);
  const int status = http.POST(body);
  if (responseBody && status > 0) *responseBody = http.getString();
  http.end();
  return status >= 200 && status < 300;
}

void sendTelemetry() {
  JsonDocument body;
  body["flow_rate_lpm"] = flowRateLpm;
  body["continuous_flow_sec"] = continuousFlowSec;
  body["valve_open"] = valveOpen;
  body["manual_reset"] = physicalResetPending;
  body["session_volume_l"] = sessionVolumeL;

  String response;
  if (!postJson("/devices/telemetry", body, &response)) return;
  JsonDocument reply;
  if (deserializeJson(reply, response)) return;
  if (reply["state"] == "FAULT_LOCKED") {
    setFault(true);
  } else if (reply["command"] == "VALVE_CLOSE") {
    manualValveClosed = true;
    setValve(false);
  }
  minFlowThresholdLpm = reply["flow_threshold_lpm"] | minFlowThresholdLpm;
  faultLimitSec = reply["fault_limit_sec"] | faultLimitSec;
  if (cleanCyclePending && reply["state"] == "IDLE") {
    sessionVolumeL = 0.0f;
    cleanCyclePending = false;
  }
  if (physicalResetPending && reply["state"] != "FAULT_LOCKED") {
    physicalResetPending = false;
  }
}

void acknowledgeCommand(const String &commandId, bool success, const char *message) {
  JsonDocument body;
  body["success"] = success;
  body["message"] = message;
  String ignored;
  postJson("/devices/commands/" + commandId + "/ack", body, &ignored);
}

void executeCommand(const String &commandId, const String &name) {
  bool success = true;
  const char *message = "Command applied";
  if (name == "RESET") {
    resetFromButton();
  } else if (name == "VALVE_CLOSE") {
    manualValveClosed = true;
    setValve(false);
  } else if (name == "VALVE_OPEN") {
    if (faultLatched) {
      success = false;
      message = "Fault remains latched; reset is required before opening";
    } else {
      manualValveClosed = false;
      setValve(true);
    }
  } else {
    success = false;
    message = "Unsupported command";
  }
  acknowledgeCommand(commandId, success, message);
}

void pollCommands() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  if (!beginHttp(http, apiUrl("/devices/commands/next"))) return;
  http.setConnectTimeout(1000);
  http.setTimeout(1000);
  http.addHeader("X-Device-ID", DEVICE_ID);
  http.addHeader("X-Device-Key", DEVICE_KEY);
  const int status = http.GET();
  if (status == HTTP_CODE_OK) {
    JsonDocument reply;
    const String response = http.getString();
    if (!deserializeJson(reply, response) && !reply.isNull()) {
      const String commandId = reply["id"] | "";
      const String name = reply["command"] | "";
      if (commandId.length() && name.length()) executeCommand(commandId, name);
    }
  }
  http.end();
}

void sampleFlow() {
  const uint32_t now = millis();
  const uint32_t elapsedMs = now - lastSampleMs;
  if (elapsedMs < 1000) return;
  lastSampleMs = now;

  noInterrupts();
  const uint32_t pulses = flowPulses;
  flowPulses = 0;
  interrupts();

  const float elapsedSeconds = elapsedMs / 1000.0f;
  flowRateLpm = (pulses / elapsedSeconds) / CALIBRATION_FACTOR;
  if (flowRateLpm >= minFlowThresholdLpm && valveOpen && !faultLatched) {
    continuousFlowMs += elapsedMs;
    continuousFlowSec = continuousFlowMs / 1000;
    sessionVolumeL += flowRateLpm * elapsedMs / 60000.0f;
    cleanCyclePending = false;
    if (continuousFlowSec >= faultLimitSec) setFault(true);
  } else if (!faultLatched && continuousFlowSec > 0) {
    if (!manualValveClosed) {
      continuousFlowSec = 0;
      continuousFlowMs = 0;
      cleanCyclePending = true; // Keep volume until the IDLE sample is stored by API.
    } else {
      sessionVolumeL = 0.0f;
    }
  }
}

void connectWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  const uint32_t started = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - started < 20000) {
    delay(250);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(FLOW_SENSOR_PIN, INPUT_PULLUP);
  digitalWrite(VALVE_RELAY_PIN, HIGH);
  pinMode(VALVE_RELAY_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(FAULT_LED_PIN, OUTPUT);
  pinMode(RESET_BTN_PIN, INPUT_PULLUP);
  digitalWrite(BUZZER_PIN, HIGH);
  digitalWrite(FAULT_LED_PIN, HIGH);
  attachInterrupt(digitalPinToInterrupt(FLOW_SENSOR_PIN), onFlowPulse, RISING);

  preferences.begin("tap-system", false);
  faultLatched = preferences.getBool("fault", false);
  setValve(!faultLatched);
  if (faultLatched) digitalWrite(FAULT_LED_PIN, LOW);
  connectWiFi();
  lastSampleMs = millis();
  lastTelemetryMs = lastCommandPollMs = lastReconnectMs = millis();
}

void loop() {
  checkPhysicalReset();
  sampleFlow();
  applyOutputs();

  const uint32_t now = millis();
  if (now - lastTelemetryMs >= 1000) {
    lastTelemetryMs = now;
    sendTelemetry();
  }
  if (now - lastCommandPollMs >= 1500) {
    lastCommandPollMs = now;
    pollCommands();
  }
  if (WiFi.status() != WL_CONNECTED && now - lastReconnectMs >= 10000) {
    lastReconnectMs = now;
    WiFi.reconnect();
  }
  delay(5);
}
