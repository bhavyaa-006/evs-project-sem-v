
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
   - Samples YF-S201 Hall-effect pulses over a `1000 ms` ISR window (`7.5 Hz` per `L/min`), enforces the `10s` continuous-flow cutoff (`FAULT_LIMIT_SEC = 10` for bench testing, `300` for 5-minute production runs), snaps the `12V` NC solenoid valve shut, and drives the red LED + `350 ms` pulsing buzzer locally on the microcontroller.
   - Wi-Fi (`WiFi.setSleep(false)`) and `HTTPClient` calls (`300 ms` connect / `500 ms` read timeout) are non-blocking so hotspot dropouts do not interrupt valve isolation.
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

```

### 2. Flash ESP32 Firmware (`arduino-cli`)

Ensure your user is in `uucp` (Arch Linux) or `dialout` (Debian/Ubuntu) for `/dev/ttyUSB0` access, and disconnect external `5V VIN` / `V5` while flashing over USB if your board lacks VBUS isolation:

```bash
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/esp32_tap_controller
arduino-cli upload -p /dev/ttyUSB0 --fqbn esp32:esp32:esp32 firmware/esp32_tap_controller
arduino-cli monitor -p /dev/ttyUSB0 -c baudrate=115200

```

Confirm serial boot output within ~2 seconds:

```text
[WIFI] Connected! IP: 10.42.0.50

```

### 3. Start Backend & Dashboard

**Option A — Single-command launch:**

```bash
./dev.sh

```

**Option B — Separate terminals:**

```bash
# Terminal 1: FastAPI backend (:8000 reachable at 10.42.0.1:8000)
cd backend
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000

# Terminal 2: zen-control-frontend (:5173)
cd frontend
npm install
npm run dev -- --host 0.0.0.0

```

Open `http://localhost:5173` and keep **Simulate ESP32 Stream** unchecked to view live hardware telemetry.

---

## Failsafe State Machine & Recovery

| State | Trigger Condition | Hardware & Telemetry Behavior |
| --- | --- | --- |
| **`IDLE` (`NORMAL`)** | Flow `< 0.25 L/min` (`MIN_FLOW_THRESHOLD`) | Valve remains open (`GPIO 26` `HIGH`); `continuousFlowSec` resets to `0s`. Stopping an active stream increments `normalUseCycles` and closes the active `UsageCycle`. |
| **`FLOWING` (`NORMAL` / `WARNING`)** | Flow `>= 0.25 L/min` | Accumulates `continuousFlowSec` and `lifetimeVolumeLitres` (`Hz / 7.5`). At `>= 5s` (`FAULT_LIMIT_SEC / 2`), ESP32 reports `"WARNING"`. |
| **`FAULT_LOCKED` (`LOCKED`)** | `continuousFlowSec >= 10s` (`FAULT_LIMIT_SEC`) | `lockValveAndWaitForReset()` de-energizes relay (`GPIO 26` `LOW`) to snap the NC valve shut, holds Red LED ON (`GPIO 25` `LOW`), pulses buzzer every `350 ms` (`GPIO 27` `LOW`), and posts `"LOCKED"` every `1.5s`. |
| **Dual Recovery (`RESET`)** | `GPIO 33` pushbutton press+release **or** Dashboard **Remote Unlock** (`{"reset": true}`) | Silences buzzer, turns off fault LED, clears session counters, re-energizes relay to open valve, and posts `"NORMAL"` to `/api/telemetry`. |

---

## Complete Pin-to-Pin Wiring & Plumbing Reference

### 1. Power Distribution Rails (`12V`, `5.0V` & Common Ground)

| Source Rail / Pin | Destination Connection | Notes |
| --- | --- | --- |
| **12V DC Adapter (`+`)** | Splits to **LM2596 `IN+**` and **Relay `COM**` (middle screw terminal) | Main 12V supply for buck input and solenoid switched common |
| **12V DC Adapter (`-`)** | Splits to **LM2596 `IN-**`, **12V Solenoid Valve (`Wire 2`)**, and **Breadboard Blue (`-`) Common GND Rail** | Shared ground reference across 12V, 5V, and 3.3V domains |
| **LM2596 Buck Converter `OUT+**` | **Breadboard Red (`+`) 5V Rail** | Dial output trimpot to `5.0V` before connecting logic boards |
| **LM2596 Buck Converter `OUT-**` | **Breadboard Blue (`-`) Common GND Rail** | Common ground return |
| **ESP32 `V5` (or `VIN`)** | **Breadboard Red (`+`) 5V Rail** | Disconnect when flashing via USB, or power via USB during serial monitoring |
| **ESP32 `GND**` | **Breadboard Blue (`-`) Common GND Rail** | Common ground reference for GPIO signals |
| **ESP32 `3V3**` | **3-Pin Buzzer `VCC**` and **Red LED Anode (`+`)** (via `220Ω` resistor) | Regulated 3.3V supply for active-LOW indicators |

### 2. ESP32 (38-Pin DevKit) GPIO Pinout Table

| Component | Component Pin / Wire | ESP32 Pin | Intermediate Component / Polarity |
| --- | --- | --- | --- |
| **YF-S201 Flow Sensor** | Red (`VCC`) | — | `5.0V` Red Rail |
|  | Black (`GND`) | — | Common `GND` Rail |
|  | Yellow (`Signal`) | **`GPIO 4`** | Through `10kΩ / 20kΩ` voltage divider (`Yellow → 10kΩ → G4 tap → 20kΩ [two 10kΩ in series] → GND`) |
| **5V 1-Channel Relay** | `VCC` | — | `5.0V` Red Rail |
|  | `GND` | — | Common `GND` Rail |
|  | `IN` | **`GPIO 26`** | Direct jumper (`RELAY_ACTIVE_LOW = false`) |
| **12V NC Solenoid Valve** | `Wire 1` (`+12V` switched) | — | Relay `NO` screw terminal |
|  | `Wire 2` (`12V -`) | — | 12V Adapter `-` |
| **1N4007 Flyback Diode** | Silver Band (Cathode) | — | Relay `NO` (`+12V`) — bridged directly across the two solenoid valve wires |
|  | Black Body (Anode) | — | 12V Adapter `-` |
| **Red Fault LED** | Long Leg (Anode `+`) | — | `220Ω` resistor → ESP32 `3V3` |
|  | Short Leg (Cathode `-`) | **`GPIO 25`** | Direct jumper (`LED_ACTIVE_LOW = true` — solid ON when valve locks) |
| **3-Pin Active-LOW Buzzer** | `VCC` | — | ESP32 `3V3` |
|  | `GND` | — | Common `GND` Rail |
|  | `I/O` | **`GPIO 27`** | Direct jumper (`BUZZER_ACTIVE_LOW = true` — pulses every `350 ms` on fault) |
| **Manual Reset Pushbutton** | Corner Pin 1 | **`GPIO 33`** | Direct jumper (`INPUT_PULLUP` enabled in firmware) |
|  | Diagonally Opposite Pin 2 | — | Common `GND` Rail |

### 3. Physical Plumbing Stack (Top-to-Bottom Vertical Flow)

1. **Water Supply Inlet** — Pressurized tap line or elevated `1.5–2 m` gravity head
2. **YF-S201 Flow Sensor** — Mounted upstream with molded flow arrow pointing **downward**
3. **12V NC Solenoid Valve** — Mounted directly below the sensor with molded flow arrow pointing **downward**
4. **Tap Outlet** — Dispensing nozzle

---

## API & WebSocket Reference

CORS is enabled for all origins (`*`). The backend serves both direct ESP32/diagnostic endpoints and the `/api/v1/*` + WebSocket endpoints used by `zen-control-frontend`:

| Method & Path | Consumer | Description |
| --- | --- | --- |
| `POST /api/telemetry` | ESP32 | Ingests telemetry packet, updates state/history/cycles/faults, and returns `{"reset": <bool>}` (atomically cleared after delivery) |
| `GET /api/status` | Diagnostics / REST | Returns live `tap-node-01` state, `online` (`last_seen < 5s`), and last `30` `history` samples |
| `POST /api/reset` | Diagnostics / REST | Queues `reset = True` for the next ESP32 telemetry response |
| `GET /api/devices/tap-node-01` | REST | Returns status and `history` payload for `tap-node-01` |
| `POST /api/devices/tap-node-01/reset` | REST | Queues `reset = True` for `tap-node-01` |
| `GET /health` | Healthcheck | Returns `{"status": "ok"}` |
| `GET /api/v1/devices/tap-node-01` | `zen-control-frontend` | Returns `Device` metadata (`state`, `valve_open`, `online`, thresholds) |
| `POST /api/v1/devices/tap-node-01/reset` | `zen-control-frontend` | Queues `RESET_FAULT` command delivered via `/api/telemetry` |
| `GET /api/v1/analytics/tap-node-01/summary` | `zen-control-frontend` | Returns `live_flow_lpm`, `session_volume_l`, `lifetime_dispensed_l`, `estimated_water_saved_l`, and timer limits |
| `GET /api/v1/analytics/tap-node-01/telemetry` | `zen-control-frontend` | Returns up to `60` recent `TelemetryPacket` samples for the live chart |
| `GET /api/v1/analytics/tap-node-01/faults` | `zen-control-frontend` | Returns in-memory `FaultEvent` records |
| `GET /api/v1/analytics/tap-node-01/cycles` | `zen-control-frontend` | Returns in-memory `UsageCycle` records |
| `WS /ws/devices/tap-node-01` | `zen-control-frontend` | Streams `TELEMETRY`, `STATE_CHANGE`, `COMMAND_ACK`, `CONFIG_UPDATED`, and `PING`/`PONG` frames |

### Sample ESP32 Telemetry Exchange (`POST /api/telemetry`)

**Request (`ESP32 → FastAPI`):**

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

**Response (`FastAPI → ESP32`):**

```json
{
  "reset": false
}

```

---

## Repository Structure

```text
evs-project-sem-v/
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

```

```

```
