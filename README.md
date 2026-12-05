# Public Drinking Water Tap Leakage Isolation System (`tap-node-01`)

Automated hardware failsafe and real-time telemetry console built on an **ESP32**, a single-file **FastAPI** backend, and the **`zen-control-frontend`** React dashboard.

Public drinking water taps left partially open or stuck open waste large volumes of water continuously. This system monitors flow in real time with a YF-S201 Hall-effect sensor, enforces a **10-second continuous-flow cutoff** (configurable to `300s` for production) directly on the ESP32, snaps a **12V Normally Closed (NC) solenoid valve** shut via a relay, triggers a local red LED + pulsing buzzer alarm, and exposes live flow telemetry and remote unlock control over Wi-Fi.

---

## System Architecture

```text
+----------------------------------+     HTTP POST (1s normal / 1.5s locked)     +----------------------------------+
|     ESP32 Tap Node (tap-node-01) | ------------------------------------------> |      FastAPI Server (:8000)      |
|  Static IP: 10.42.0.50           |       http://10.42.0.1:8000/api/telemetry   |  Host IP: 10.42.0.1 (0.0.0.0)    |
|  Hotspot:   ESP32_Tap (2.4 GHz)  | <------------------------------------------ |  In-memory state, history & WS   |
+----------------------------------+           JSON response {"reset": bool}     +----------------------------------+
   |       |       |       |                                                                |               ^
  G4      G26     G27/25  G33                                                      WS /ws/devices/          | REST
YF-S201  Relay   Buzzer  Reset                                                      tap-node-01             | /api/v1/*
Sensor  + Valve   + LED   Btn                                                               v               |
                                                                                 +----------------------------------+
                                                                                 |  zen-control-frontend (:5173)    |
                                                                                 |  React 18 + Vite + Recharts      |
                                                                                 +----------------------------------+
```

- **Offline-First Hardware Safety:** Flow sampling (`1000 ms` ISR window), the `10s` continuous-flow cutoff, relay latching, LED/buzzer alerts, and the `GPIO 33` manual reset loop run **100% locally on the ESP32**. Wi-Fi initialization (`WiFi.setSleep(false)`) and `HTTPClient` calls (`300 ms` connect / `500 ms` read timeout) are strictly non-blocking so hotspot drops never interrupt safety isolation.
- **In-Memory Telemetry Bridge:** `backend/main.py` stores live device state, a 60-sample rolling history (`30` returned on `/api/status`), fault events, and usage cycles in memory (`online` is `true` when `last_seen < 5s`), forwarding updates to `zen-control-frontend` over WebSocket (`/ws/devices/tap-node-01`) with a 5s HTTP polling fallback.

---

## Hardware Bill of Materials & Pinout

### ESP32 (38-Pin DevKit) Pin Mapping

Extracted from [esp32_tap_controller.ino](file:///home/zen/evs-project-sem-v/firmware/esp32_tap_controller/esp32_tap_controller.ino):

| Component | ESP32 Pin | Constant | Mode / Polarity | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **YF-S201 Flow Sensor** | `GPIO 4` | `FLOW_SENSOR_PIN` | `INPUT_PULLUP`, `RISING` ISR | Signal stepped down `5V → 3.3V` via `10kΩ / 20kΩ` voltage divider; `7.5 Hz` per `L/min` |
| **5V Single-Channel Relay** | `GPIO 26` | `VALVE_RELAY_PIN` | `OUTPUT` (`RELAY_ACTIVE_LOW = false`) | Energizes (`HIGH`) to open 12V NC solenoid valve; de-energizes (`LOW`) to lock closed |
| **Active-LOW 3-Pin Buzzer** | `GPIO 27` | `BUZZER_PIN` | `OUTPUT` (`BUZZER_ACTIVE_LOW = true`) | Pulses every `350 ms` (`LOW` = ON) during fault lock |
| **Red Fault LED** | `GPIO 25` | `FAULT_LED_PIN` | `OUTPUT` (`LED_ACTIVE_LOW = true`) | Anode to `3V3` (via current-limiting resistor), cathode to `GPIO 25`; solid ON when `LOW` |
| **Manual Reset Pushbutton** | `GPIO 33` | `RESET_BTN_PIN` | `INPUT_PULLUP` (to `GND`) | Active-LOW with `50 ms` debounce + release confirmation |
| **Serial Monitor** | `GPIO 1 / 3` | `Serial` | `115200` baud | USB-UART boot self-test and 1s tabular telemetry logs |

### Power & Protection Components

| Component | Role |
| :--- | :--- |
| **12V 2A DC Power Supply** | Main input rail powering the 12V NC solenoid valve and LM2596 buck converter |
| **LM2596 5V Buck Converter** | Steps `12V` down to regulated `5.0V` for ESP32 `VIN`, YF-S201 `VCC`, and 5V relay coil (common `GND` shared across all rails) |
| **12V Normally Closed (NC) Solenoid Valve** | Wired across relay `COM` + `NO` so power loss or fault lock immediately cuts water flow |
| **1N4007 Flyback Diode** | Wired in reverse bias across the solenoid valve terminals (cathode band to `+12V` switched side) to suppress inductive voltage spikes |
| **`10kΩ` & `20kΩ` Resistors** | Voltage divider protecting `GPIO 4` (`3.3V` logic) from the YF-S201's `5V` pulse output |

---

## Failsafe & Control Logic

1. **Startup Self-Test (`setup()`):** Pre-loads safe output levels (`valve open`, `buzzer off`, `LED off`), runs a `250 ms` buzzer + red LED verification pulse, initializes `WiFi_STA` with static IP `10.42.0.50`, and attaches the `GPIO 4` rising-edge interrupt.
2. **Operational States:**
   - **`IDLE` (`NORMAL`):** Flow `< 0.25 L/min` (`MIN_FLOW_THRESHOLD`). Continuous-flow timer resets to `0s`. Closing a previously active flow increments `normalUseCycles` and closes the active `UsageCycle` in the backend.
   - **`FLOWING` (`NORMAL` / `WARNING`):** Flow `>= 0.25 L/min`. Accumulates `continuousFlowSec` and `lifetimeVolumeLitres` (`Hz / 7.5`). Once `continuousFlowSec >= 5s` (`FAULT_LIMIT_SEC / 2`), ESP32 reports `"WARNING"` status.
   - **`FAULT_LOCKED` (`LOCKED`):** When `continuousFlowSec >= 10s` (`FAULT_LIMIT_SEC = 10` for bench testing; change to `300` for 5-minute production runs), `lockValveAndWaitForReset()` immediately de-energizes the relay, turns the Red LED solid ON, pulses the buzzer every `350 ms`, and holds the valve closed.
3. **Dual Recovery:**
   - **Physical Reset:** Pressing and releasing the `GPIO 33` pushbutton silences the buzzer, clears session counters, re-opens the valve, and posts `"NORMAL"` to `/api/telemetry`.
   - **Remote Dashboard Unlock:** Clicking **Remote Unlock** in `zen-control-frontend` queues `reset = True` on the backend. While locked, the ESP32 posts `"LOCKED"` every `1500 ms`; upon receiving `{"reset": true}`, it executes the same `openValve()` reset routine.

---

## Repository Structure

```text
evs-project-sem-v/
├── dev.sh                                      # Starts FastAPI (:8000) and Vite (:5173) together
├── Makefile                                    # Install and frontend production build targets
├── backend/
│   ├── main.py                                 # Single-file FastAPI server, in-memory store & WebSocket hub
│   └── requirements.txt                        # Minimal dependencies (fastapi, uvicorn)
├── firmware/
│   └── esp32_tap_controller/
│       └── esp32_tap_controller.ino            # Tested ESP32 firmware with non-blocking Wi-Fi & HTTP sync
└── frontend/                                   # zen-control-frontend (React 18, TypeScript, Tailwind, Recharts)
    ├── .env / .env.example                     # VITE_API_URL & VITE_WS_URL (defaults to localhost:8000)
    ├── package.json                            # Scripts & dependencies
    ├── vite.config.ts                          # Dev proxy for /api and /ws -> localhost:8000
    └── src/
        ├── App.tsx                             # Dashboard layout, state sync, simulation toggle, command flow
        ├── api/
        │   ├── client.ts                       # REST client for /api/v1/*
        │   └── useDeviceSocket.ts              # WebSocket hook with backoff + 5s HTTP polling fallback
        ├── types/telemetry.ts                  # Shared TypeScript contracts & DeviceEvent union
        └── components/                         # TopNavbar, FaultBanner, ValveStatusCard, CutoffTimerGauge,
                                                # LiveFlowChart, KpiSummaryRow, FaultHistoryTable, UsageCyclesTable, ConfigModal
```

---

## Quickstart & Setup Guide

### 1. Local Hotspot Network (`ESP32_Tap`)

Create a 2.4 GHz Wi-Fi hotspot on your Linux host with:
- **SSID:** `ESP32_Tap`
- **Password:** `taptest123`
- **Host Gateway IP:** `10.42.0.1/24` (default NetworkManager shared hotspot subnet; ESP32 uses static IP `10.42.0.50`)

Allow inbound TCP port `8000` from the hotspot interface if a firewall is active:
```bash
# ufw
sudo ufw allow 8000/tcp
# or firewalld
sudo firewall-cmd --add-port=8000/tcp
```

### 2. Firmware Flashing (`arduino-cli`)

Ensure your user belongs to `uucp` (Arch Linux) or `dialout` (Debian/Ubuntu) for `/dev/ttyUSB0` access, and disconnect external `5V VIN` while flashing over USB if your board lacks VBUS isolation.

```bash
# Compile
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/esp32_tap_controller

# Upload (hold BOOT briefly if "Connecting..." stalls)
arduino-cli upload -p /dev/ttyUSB0 --fqbn esp32:esp32:esp32 firmware/esp32_tap_controller

# Monitor boot self-test, Wi-Fi IP assignment, and 1s flow table
arduino-cli monitor -p /dev/ttyUSB0 -c baudrate=115200
```

Expected serial confirmation within ~2 seconds of boot:
```text
[WIFI] Connected! IP: 10.42.0.50
```

### 3. Backend & Frontend Launch

**Option A — Launch both services together:**
```bash
./dev.sh
```

**Option B — Launch in separate terminals:**
```bash
# Terminal 1: FastAPI backend (bound to 0.0.0.0:8000 so ESP32 at 10.42.0.50 can reach 10.42.0.1:8000)
cd backend
python -m venv .venv && .venv/bin/pip install -r requirements.txt   # first time only
.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000

# Terminal 2: zen-control-frontend (React + Vite on :5173)
cd frontend
npm install                                                        # first time only
npm run dev -- --host 0.0.0.0
```

Open `http://localhost:5173` in your browser (ensure **Simulate ESP32 Stream** is unchecked to view live hardware data).

---

## API & WebSocket Reference

CORS is enabled for all origins (`*`). The backend exposes both the minimal ESP32/status routes and the `/api/v1/*` + WebSocket routes consumed by `zen-control-frontend`:

| Method & Path | Consumer | Description |
| :--- | :--- | :--- |
| `POST /api/telemetry` | ESP32 | Ingests live telemetry, updates state/history/cycles/faults, and returns `{"reset": <bool>}` (atomically cleared once delivered) |
| `GET /api/status` | Diagnostics / REST | Returns live `tap-node-01` state, `online` (`last_seen < 5s`), and last 30 `history` samples |
| `POST /api/reset` | Diagnostics / REST | Queues `reset = True` for the next ESP32 telemetry response |
| `GET /api/devices/tap-node-01` | REST | Same status + `history` payload for `tap-node-01` |
| `POST /api/devices/tap-node-01/reset` | REST | Queues `reset = True` for `tap-node-01` |
| `GET /health` | Healthcheck | Returns `{"status": "ok"}` |
| `GET /api/v1/devices/tap-node-01` | `zen-control-frontend` | Returns `Device` metadata (`state`, `valve_open`, `online`, thresholds) |
| `POST /api/v1/devices/tap-node-01/reset` | `zen-control-frontend` | Queues remote unlock command (`RESET_FAULT`) delivered via `/api/telemetry` |
| `GET /api/v1/analytics/tap-node-01/summary` | `zen-control-frontend` | Returns `live_flow_lpm`, `session_volume_l`, `lifetime_dispensed_l`, `estimated_water_saved_l`, and timer limits |
| `GET /api/v1/analytics/tap-node-01/telemetry` | `zen-control-frontend` | Returns up to `60` recent `TelemetryPacket` readings for the live chart |
| `GET /api/v1/analytics/tap-node-01/faults` | `zen-control-frontend` | Returns in-memory `FaultEvent` history |
| `GET /api/v1/analytics/tap-node-01/cycles` | `zen-control-frontend` | Returns in-memory `UsageCycle` history |
| `WS /ws/devices/tap-node-01` | `zen-control-frontend` | Streams `TELEMETRY`, `STATE_CHANGE`, `COMMAND_ACK`, `CONFIG_UPDATED`, and `PING`/`PONG` frames |

### Sample ESP32 Telemetry Payload (`POST /api/telemetry`)

```json
{
  "device_id": "tap-node-01",
  "flow_rate_lpm": 2.400,
  "total_liters": 0.3200,
  "continuous_seconds": 6,
  "valve_open": true,
  "alarm_active": false,
  "status": "WARNING"
}
```

Response returned to the ESP32:
```json
{
  "reset": false
}
```
