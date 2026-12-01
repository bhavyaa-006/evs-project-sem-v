# Public Drinking Water Tap Leakage Isolation Backend

FastAPI service and ESP32 Wi-Fi client for the YF-S201 flow sensor, active-low
relay/NC valve, alarm, and physical reset button. The Python service is in
`Backend/app`; the drop-in Arduino integration is in
`Backend/esp32_client/wifi_telemetry_patch.ino`.

## Run locally

```sh
cd Backend
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
# Set ADMIN_TOKEN and BOOTSTRAP_DEVICE_KEY to unique random values.
uvicorn app.main:app --reload
```

By default this uses `sqlite:///./water_tap.db`, suitable for local testing.
Set `DATABASE_URL` to a PostgreSQL SQLAlchemy URL in deployment, for example
`postgresql+psycopg://tap_api:password@db-host:5432/tap_api`. Keep credentials
in the deployment secret manager, not in source control. The API creates missing
tables on startup; use a controlled schema migration process for production
schema changes.

The optional bootstrap variables provision the initial device once. Otherwise
create a device using the admin endpoint. Device IDs are sent in `X-Device-ID`;
the high-entropy device key is sent in `X-Device-Key` and only its SHA-256 hash
is stored. Administrative endpoints require
`Authorization: Bearer <ADMIN_TOKEN>`. Use TLS for all traffic outside an
isolated development network, restrict CORS to known dashboard origins, rotate
keys/tokens, and do not expose the database port.

Interactive API documentation is at `/docs`; liveness/database readiness is at
`/health`.

## API outline

All REST routes below are prefixed with `/api/v1`.

| Route | Authorization | Purpose |
| --- | --- | --- |
| `POST /devices/telemetry` | Device headers | Ingest flow, session duration/volume, and valve state; record state transitions |
| `POST /devices/heartbeat` | Device headers | Update last-seen timestamp |
| `POST /devices/cycles` | Device headers | Optional explicit cycle event ingestion |
| `POST /devices/faults` | Device headers | Optional explicit fault event ingestion |
| `GET /devices/commands/next` | Device headers | Lease the next pending command (or return `null`) |
| `POST /devices/commands/{id}/ack` | Device headers | Acknowledge successful/failed execution |
| `POST /control/devices` | Admin bearer | Provision a device (`id`, `name`, `device_key`; key must be at least 32 characters) |
| `POST /control/devices/{id}/commands/{RESET\|VALVE_OPEN\|VALVE_CLOSE}` | Admin bearer | Queue a remote command; reset/open is applied only after device acknowledgement |
| `PATCH /control/devices/{id}/config` | Admin bearer | Change `flow_threshold_lpm` or `fault_limit_sec` |
| `GET /control/devices` | Admin bearer | List device status/configuration |
| `GET /analytics/summary` | Admin bearer | Dashboard totals and estimated savings |
| `GET /analytics/history?device_id=...&limit=100` | Admin bearer | Telemetry, usage, and fault history |
| `WS /analytics/live` | Admin bearer header | Live telemetry and state-transition events |

Telemetry JSON fields are `flow_rate_lpm`, `continuous_flow_sec`, `valve_open`,
and `session_volume_l`. A flow reading below the configured threshold while
`FLOWING` ends a `NORMAL_USE` cycle. At the configured duration the backend
locks the state as `FAULT_LOCKED` and returns a close instruction; the ESP32
also enforces the threshold locally so loss of Wi-Fi cannot prevent closure.
Fault state remains latched until the physical reset or an acknowledged remote
`RESET`. Commands are leased and may be redelivered if an acknowledgement is
lost; clients should handle command execution idempotently.

The water-saved dashboard value is explicitly an estimate:
`fault_count × ESTIMATED_POST_FAULT_FLOW_LPM × ESTIMATED_UNATTENDED_MINUTES`.
It is a configurable counterfactual, not a sensor measurement.

## ESP32 setup and safety

Install ArduinoJson 7 and use an ESP32 Arduino core with
`HTTPClient`, `WiFiClientSecure`, and `Preferences`. Set Wi-Fi credentials,
the API base URL, device ID/key, and (for HTTPS) the trusted server CA in the
sketch. Use `http://` only on a trusted isolated LAN; the sketch rejects HTTPS
when no root CA is configured and never disables certificate validation.

The provided client uses GPIO 4 pulse interrupts, GPIO 26 active-low relay
(`true` means valve open), GPIO 27 active-low buzzer, GPIO 25 active-low fault
LED, and GPIO 33 active-low reset button with internal pull-up. Fault state is
persisted in ESP32 NVS so reboot cannot automatically clear a lockout. Confirm
the relay contact wiring, valve fail-safe behavior, isolation, and actuator
power separately before connecting pressurized water. Firmware is not a
substitute for independent electrical/flow safety testing.

The client sends telemetry every second and polls the leased command queue
every 1.5 seconds. The backend automatically derives usage cycles/faults from
telemetry; do not also post those same events to the optional explicit event
routes or they will be counted twice. The included `Backend/firmware` tree is
the original project firmware and is not modified by this integration.

## Tests

```sh
cd Backend
python -m pip install -r requirements.txt pytest
PYTHONPATH=. pytest -q
```