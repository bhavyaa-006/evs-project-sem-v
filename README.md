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
