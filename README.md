<p align="center">
  <img src="assets/readme/hero.svg" alt="Public Drinking Water Tap Leakage Isolation System (tap-node-01) — ESP32 Hardware Failsafe & Real-Time Telemetry Console" width="100%" />
</p>

<p align="center">
  <strong>Offline-first ESP32 hardware failsafe and real-time Wi-Fi telemetry console that detects unattended drinking water flow, isolates a 12V normally closed solenoid valve in 10 seconds, and streams live diagnostics to <code>zen-control-frontend</code>.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/MCU-ESP32%2038--Pin-E7352C?logo=espressif&logoColor=white" alt="ESP32 38-Pin" />
  <img src="https://img.shields.io/badge/Firmware-Arduino%20C%2B%2B-00979D?logo=arduino&logoColor=white" alt="Arduino C++" />
  <img src="https://img.shields.io/badge/Backend-FastAPI%20%2B%20WS-009688?logo=fastapi&logoColor=white" alt="FastAPI + WebSocket" />
  <img src="https://img.shields.io/badge/Frontend-React%2018%20%2B%20Vite-61DAFB?logo=react&logoColor=black" alt="React 18 + Vite" />
  <img src="https://img.shields.io/badge/Node%20ID-tap--node--01-0EA5E9" alt="tap-node-01" />
</p>

---

## System Architecture

<p align="center">
  <img src="assets/readme/architecture.svg" alt="tap-node-01 Hardware-to-Dashboard Telemetry & Failsafe Architecture" width="100%" />
</p>

### How It Works

1. **Offline-First Edge Failsafe (`firmware/esp32_tap_controller/esp32_tap_controller.ino`)**
   - Samples YF-S201 Hall-effect pulses over a `1000 ms` ISR window (`7.5 Hz` per `L/min`), enforces the `10s` continuous-flow cutoff (`FAULT_LIMIT_SEC = 10` for bench testing, `300` for 5-minute production runs), snaps the `12V` NC solenoid valve shut, and drives the red LED + `350 ms` pulsing buzzer **100% locally**.
   - Wi-Fi (`WiFi.setSleep(false)`) and `HTTPClient` calls (`300 ms` connect / `500 ms` read timeout) are strictly non-blocking so hotspot dropouts never interrupt valve isolation.
2. **In-Memory Telemetry & Command Bridge (`backend/main.py`)**
   - Maintains live `tap-node-01` state (`online` when `last_seen < 5s`), a 60-sample rolling history (`30` returned on `/api/status`), fault events, and usage cycles in memory.
   - Delivers atomic remote unlock flags (`{"reset": true}`) in the `POST /api/telemetry` HTTP response and broadcasts live frames over `WS /ws/devices/tap-node-01`.
3. **Real-Time Operator Console (`frontend/` — `zen-control-frontend`)**
   - React 18 + TypeScript + Recharts dashboard displaying live flow rate (`L/min`), cutoff countdown gauge, fault history, usage cycles, and one-click **Remote Unlock** with automatic `5s` HTTP polling fallback if the WebSocket disconnects.

---

## Quickstart & Setup

### 1. Host Hotspot Network (`ESP32_Tap`)

Configure a 2.4 GHz Wi-Fi hotspot on your Linux host with:
- **SSID:** `ESP32_Tap`
- **Password:** `taptest123`
- **Host Gateway IP:** `10.42.0.1/24` (ESP32 connects with static IP `10.42.0.50`)

Open TCP port `8000` if a host firewall is active:

```bash
# ufw
sudo ufw allow 8000/tcp
# or firewalld
sudo firewall-cmd --add-port=8000/tcp
2. Flash ESP32 Firmware (arduino-cli)Ensure your user is in uucp (Arch Linux) or dialout (Debian/Ubuntu) for /dev/ttyUSB0 access, and disconnect external 5V VIN while flashing over USB if your board lacks VBUS isolation:Basharduino-cli compile --fqbn esp32:esp32:esp32 firmware/esp32_tap_controller
arduino-cli upload -p /dev/ttyUSB0 --fqbn esp32:esp32:esp32 firmware/esp32_tap_controller
arduino-cli monitor -p /dev/ttyUSB0 -c baudrate=115200
Confirm serial boot output within ~2 seconds:Plaintext[WIFI] Connected! IP: 10.42.0.50
3. Start Backend & DashboardOption A — Single-command launch:Bash./dev.sh
Option B — Separate terminals:Bash# Terminal 1: FastAPI backend (:8000 reachable at 10.42.0.1:8000)
cd backend
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000

# Terminal 2: zen-control-frontend (:5173)
cd frontend
npm install
npm run dev -- --host 0.0.0.0
Open http://localhost:5173 and keep Simulate ESP32 Stream unchecked to view live hardware telemetry.Failsafe State Machine & RecoveryStateTrigger ConditionHardware & Telemetry BehaviorIDLE (NORMAL)Flow < 0.25 L/min (MIN_FLOW_THRESHOLD)Valve remains open (GPIO 26 HIGH); continuousFlowSec resets to 0s. Stopping an active stream increments normalUseCycles and closes the active UsageCycle.FLOWING (NORMAL / WARNING)Flow >= 0.25 L/minAccumulates continuousFlowSec and lifetimeVolumeLitres (Hz / 7.5). At >= 5s (FAULT_LIMIT_SEC / 2), ESP32 reports "WARNING".FAULT_LOCKED (LOCKED)continuousFlowSec >= 10s (FAULT_LIMIT_SEC)lockValveAndWaitForReset() de-energizes relay (GPIO 26 LOW) to snap the NC valve shut, holds Red LED ON (GPIO 25 LOW), pulses buzzer every 350 ms (GPIO 27 LOW), and posts "LOCKED" every 1.5s.Dual Recovery (RESET)GPIO 33 pushbutton press+release or Dashboard Remote Unlock ({"reset": true})Silences buzzer, turns off fault LED, clears session counters, re-energizes relay to open valve, and posts "NORMAL" to /api/telemetry.Hardware Bill of Materials & PinoutESP32 (38-Pin DevKit) Pin MappingComponentESP32 PinFirmware ConstantMode / PolarityWiring & Electrical NotesYF-S201 Flow SensorGPIO 4FLOW_SENSOR_PININPUT_PULLUP, RISING ISR5V pulse stepped down to 3.3V via 10kΩ / 20kΩ voltage divider; 7.5 Hz per L/min5V Single-Channel RelayGPIO 26VALVE_RELAY_PINOUTPUT (RELAY_ACTIVE_LOW = false)HIGH energizes coil to open 12V NC solenoid valve; LOW cuts power to lock shutActive-LOW 3-Pin BuzzerGPIO 27BUZZER_PINOUTPUT (BUZZER_ACTIVE_LOW = true)Pulses every 350 ms (LOW = ON) during FAULT_LOCKEDRed Fault LEDGPIO 25FAULT_LED_PINOUTPUT (LED_ACTIVE_LOW = true)Anode to 3V3 via series resistor, cathode to GPIO 25; solid ON when LOWManual Reset PushbuttonGPIO 33RESET_BTN_PININPUT_PULLUP (to GND)Active-LOW physical unlock with 50 ms debounce + release checkUSB-UART SerialGPIO 1 / 3Serial115200 baud250 ms boot self-test pulse and 1s tabular flow logsPower & Protection RailsComponentFunction12V 2A DC AdapterPrimary power rail supplying the 12V NC solenoid valve and LM2596 buck inputLM2596 5V Buck ConverterRegulates 12V down to 5.0V for ESP32 VIN, YF-S201 VCC, and relay coil (common GND shared)12V NC Solenoid ValveWired across relay COM + NO so power loss or fault lock immediately stops water flow1N4007 Flyback DiodeReverse-biased across solenoid valve terminals (cathode stripe to +12V switched side) to clamp inductive spikes10kΩ & 20kΩ ResistorsVoltage divider protecting GPIO 4 (3.3V tolerant) from YF-S201 5V pulsesAPI & WebSocket ReferenceCORS is enabled for all origins (*). The backend serves both direct ESP32/diagnostic endpoints and the /api/v1/* + WebSocket endpoints used by zen-control-frontend:Method & PathConsumerDescriptionPOST /api/telemetryESP32Ingests telemetry packet, updates state/history/cycles/faults, and returns {"reset": <bool>} (atomically cleared after delivery)GET /api/statusDiagnostics / RESTReturns live tap-node-01 state, online (last_seen < 5s), and last 30 history samplesPOST /api/resetDiagnostics / RESTQueues reset = True for the next ESP32 telemetry responseGET /api/devices/tap-node-01RESTReturns status and history payload for tap-node-01POST /api/devices/tap-node-01/resetRESTQueues reset = True for tap-node-01GET /healthHealthcheckReturns {"status": "ok"}GET /api/v1/devices/tap-node-01zen-control-frontendReturns Device metadata (state, valve_open, online, thresholds)POST /api/v1/devices/tap-node-01/resetzen-control-frontendQueues RESET_FAULT command delivered via /api/telemetryGET /api/v1/analytics/tap-node-01/summaryzen-control-frontendReturns live_flow_lpm, session_volume_l, lifetime_dispensed_l, estimated_water_saved_l, and timer limitsGET /api/v1/analytics/tap-node-01/telemetryzen-control-frontendReturns up to 60 recent TelemetryPacket samples for the live chartGET /api/v1/analytics/tap-node-01/faultszen-control-frontendReturns in-memory FaultEvent recordsGET /api/v1/analytics/tap-node-01/cycleszen-control-frontendReturns in-memory UsageCycle recordsWS /ws/devices/tap-node-01zen-control-frontendStreams TELEMETRY, STATE_CHANGE, COMMAND_ACK, CONFIG_UPDATED, and PING/PONG framesSample ESP32 Telemetry Exchange (POST /api/telemetry)Request (ESP32 → FastAPI):JSON{
  "device_id": "tap-node-01",
  "flow_rate_lpm": 2.400,
  "total_liters": 0.3200,
  "continuous_seconds": 6,
  "valve_open": true,
  "alarm_active": false,
  "status": "WARNING"
}
Response (FastAPI → ESP32):JSON{
  "reset": false
}
Repository StructurePlaintextevs-project-sem-v/
├── assets/
│   └── readme/
│       ├── hero.svg                            # Project-native hardware telemetry hero banner
│       └── architecture.svg                    # End-to-end ESP32, FastAPI & React pipeline diagram
├── dev.sh                                      # Launches FastAPI (:8000) and Vite (:5173) together
├── Makefile                                    # Install and frontend production build targets
├── backend/
│   ├── main.py                                 # Single-file FastAPI server, in-memory store & WebSocket hub
│   └── requirements.txt                        # Minimal runtime dependencies (fastapi, uvicorn)
├── firmware/
│   └── esp32_tap_controller/
│       └── esp32_tap_controller.ino            # ESP32 firmware with ISR flow metering & non-blocking HTTP sync
└── frontend/                                   # zen-control-frontend (React 18, TypeScript, Tailwind, Recharts)
    ├── .env / .env.example                     # VITE_API_URL & VITE_WS_URL (defaults to localhost:8000)
    ├── package.json                            # Scripts & dependencies
    ├── vite.config.ts                          # Dev proxy for /api and /ws -> localhost:8000
    └── src/
        ├── App.tsx                             # Dashboard layout, state sync, simulation toggle & remote unlock
        ├── api/
        │   ├── client.ts                       # REST client for /api/v1/*
        │   └── useDeviceSocket.ts              # WebSocket hook with backoff + 5s HTTP polling fallback
        ├── types/telemetry.ts                  # Shared TypeScript contracts & DeviceEvent union
        └── components/                         # TopNavbar, FaultBanner, ValveStatusCard, CutoffTimerGauge,
                                                # LiveFlowChart, KpiSummaryRow, FaultHistoryTable, UsageCyclesTable, ConfigModal

---

### 2. Project-Native SVG Assets (Save under `assets/readme/`)

#### `assets/readme/hero.svg`

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 370" width="1200" height="370" role="img" aria-label="Public Drinking Water Tap Leakage Isolation System Hero Banner">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#070B14" />
      <stop offset="55%" stop-color="#0B1220" />
      <stop offset="100%" stop-color="#0A192F" />
    </linearGradient>
    <linearGradient id="accentLine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#06B6D4" />
      <stop offset="100%" stop-color="#10B981" />
    </linearGradient>
    <pattern id="techGrid" width="28" height="28" patternUnits="userSpaceOnUse">
      <path d="M 28 0 L 0 0 0 28" fill="none" stroke="#1E293B" stroke-width="1" stroke-opacity="0.55" />
    </pattern>
  </defs>

  <!-- Canvas -->
  <rect width="1200" height="370" rx="16" fill="url(#bgGrad)" />
  <rect width="1200" height="370" rx="16" fill="url(#techGrid)" />
  <rect x="0.75" y="0.75" width="1198.5" height="368.5" rx="15.25" fill="none" stroke="#1E293B" stroke-width="1.5" />

  <!-- Top Left Node Status Pill -->
  <rect x="48" y="38" width="332" height="28" rx="14" fill="#083344" fill-opacity="0.7" stroke="#06B6D4" stroke-opacity="0.55" />
  <circle cx="66" cy="52" r="4.5" fill="#22D3EE" />
  <text x="80" y="56" fill="#67E8F9" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11.5" font-weight="700" letter-spacing="0.7">TAP-NODE-01 · 10.42.0.50 · ESP32_TAP</text>

  <!-- Title -->
  <text x="48" y="116" fill="#F8FAFC" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="38" font-weight="800" letter-spacing="-0.7">
    <tspan x="48" dy="0">Public Drinking Water Tap</tspan>
    <tspan x="48" dy="44" fill="#38BDF8">Leakage Isolation System</tspan>
  </text>
  <rect x="48" y="176" width="150" height="4" rx="2" fill="url(#accentLine)" />

  <!-- Subtitle -->
  <text x="48" y="214" fill="#CBD5E1" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="16" font-weight="400">
    <tspan x="48" dy="0">Offline-first ESP32 solenoid failsafe with 10s continuous-flow cutoff,</tspan>
    <tspan x="48" dy="24">FastAPI WebSocket bridge, and real-time zen-control-frontend console.</tspan>
  </text>

  <!-- Hardware Pinout Pills -->
  <g font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11.5" font-weight="600">
    <rect x="48" y="284" width="154" height="32" rx="8" fill="#0F172A" stroke="#334155" />
    <text x="125" y="304" text-anchor="middle" fill="#38BDF8">G4 · YF-S201 ISR</text>

    <rect x="212" y="284" width="166" height="32" rx="8" fill="#0F172A" stroke="#334155" />
    <text x="295" y="304" text-anchor="middle" fill="#34D399">G26 · 12V NC Valve</text>

    <rect x="388" y="284" width="194" height="32" rx="8" fill="#0F172A" stroke="#334155" />
    <text x="485" y="304" text-anchor="middle" fill="#FBBF24">G25/27/33 · Alarm/Reset</text>
  </g>

  <!-- Right Live Telemetry Console Preview Card -->
  <g transform="translate(636, 36)">
    <rect x="0" y="0" width="516" height="298" rx="14" fill="#090E1A" stroke="#334155" stroke-width="1.2" />

    <!-- Console Window Bar -->
    <rect x="0" y="0" width="516" height="40" rx="14" fill="#0F172A" />
    <rect x="0" y="28" width="516" height="12" fill="#0F172A" />
    <line x1="0" y1="40" x2="516" y2="40" stroke="#1E293B" />
    <circle cx="20" cy="20" r="5" fill="#EF4444" />
    <circle cx="36" cy="20" r="5" fill="#F59E0B" />
    <circle cx="52" cy="20" r="5" fill="#10B981" />
    <text x="72" y="24" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11.5" font-weight="600">ZEN-CONTROL · WS /ws/devices/tap-node-01</text>

    <!-- Live Flow Metric Box -->
    <rect x="20" y="56" width="228" height="96" rx="10" fill="#0F172A" stroke="#1E293B" />
    <text x="34" y="77" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="10.5" font-weight="700">LIVE FLOW RATE (YF-S201)</text>
    <text x="34" y="116" fill="#38BDF8" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="34" font-weight="800">2.40 <tspan fill="#64748B" font-size="15" font-weight="600">L/min</tspan></text>
    <text x="34" y="138" fill="#6EE7B7" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11">● Valve Energized (OPEN)</text>

    <!-- Cutoff Countdown Gauge Box -->
    <rect x="262" y="56" width="234" height="96" rx="10" fill="#451A03" fill-opacity="0.35" stroke="#F59E0B" stroke-opacity="0.55" />
    <text x="276" y="77" fill="#FCD34D" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="10.5" font-weight="700">CONTINUOUS FLOW TIMER</text>
    <text x="276" y="116" fill="#FBBF24" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="34" font-weight="800">06s <tspan fill="#D97706" font-size="16" font-weight="600">/ 10s</tspan></text>
    <!-- Progress Track -->
    <rect x="276" y="130" width="204" height="8" rx="4" fill="#1E293B" />
    <rect x="276" y="130" width="122" height="8" rx="4" fill="#F59E0B" />

    <!-- Bottom Telemetry Packet Strip -->
    <rect x="20" y="168" width="476" height="110" rx="10" fill="#0F172A" stroke="#1E293B" />
    <text x="34" y="190" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="10.5" font-weight="700">POST http://10.42.0.1:8000/api/telemetry · 200 OK</text>

    <g font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11.5">
      <text x="34" y="214" fill="#E2E8F0">{"device_id":"tap-node-01","status":"WARNING",</text>
      <text x="34" y="234" fill="#E2E8F0"> "total_liters":0.3200,"valve_open":true}</text>

      <rect x="34" y="246" width="214" height="22" rx="5" fill="#064E3B" fill-opacity="0.55" />
      <text x="44" y="261" fill="#6EE7B7">← {"reset": false}</text>

      <rect x="260" y="246" width="222" height="22" rx="5" fill="#1E293B" />
      <text x="270" y="261" fill="#7DD3FC">Non-blocking HTTP (500ms)</text>
    </g>
  </g>
</svg>
