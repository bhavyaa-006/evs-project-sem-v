# ZEN Control

Real-time monitoring and remote isolation interface for public drinking-water taps. Built with React 18, TypeScript, Vite, Tailwind CSS, Recharts and lucide-react.

## Run locally

```bash
npm install
cp .env.example .env
npm run dev
```

By default the UI connects to the FastAPI service at `http://localhost:8000` and opens `ws://localhost:8000/ws/devices/tap-node-01`. Configure the frontend with:

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:8000` | FastAPI base URL |
| `VITE_WS_URL` | `ws://localhost:8000` | WebSocket base URL |
| `VITE_DEVICE_IDS` | `tap-node-01` | Comma-separated node IDs for the selector |

The browser origin must be allowed by the API's CORS settings. For TLS deployments, use `https://` and `wss://` URLs.

## Expected API contract

The repository currently has no backend source or API schema. The REST adapter uses these conventional routes; update `src/api/client.ts` if the deployed service uses different paths or methods:

| Method | Route | Expected response |
| --- | --- | --- |
| `GET` | `/devices/{device_id}` | Device status and current configuration |
| `GET` | `/devices/{device_id}/telemetry?limit=60` | Array of recent telemetry records |
| `GET` | `/devices/{device_id}/faults?limit=8` | Array of isolation events |
| `GET` | `/devices/{device_id}/cycles?limit=8` | Array of usage cycles |
| `GET` | `/devices/{device_id}/analytics` | Aggregate KPI summary |
| `PATCH` | `/devices/{device_id}/config` | Configuration update; JSON body below |
| `POST` | `/devices/{device_id}/reset` | Remote fault reset |
| `POST` | `/devices/{device_id}/close` | Force-close valve |

Configuration payload:

```json
{
  "fault_limit_sec": 300,
  "min_flow_threshold": 0.1,
  "calibration_factor": 1
}
```

The WebSocket should publish JSON snapshots or telemetry messages for the selected device at `/ws/devices/{device_id}`. Recognized telemetry fields include `timestamp`, `flow_rate_lpm`, `pulse_frequency_hz`, `session_volume_l`, `lifetime_dispensed_l`, `water_saved_l`, `continuous_flow_sec`, `fault_limit_sec`, `valve_state`, `valve_open`, `led_on` and `buzzer_on`. A few common alternate measurement keys (`flow_rate`, `flow_lpm`, `pulse_frequency`, `volume_l`) are normalized by the socket hook. Device states are expected to include `OPEN`, `CLOSED` and `FAULT_LOCKED`.

The dashboard opens the WebSocket first and uses exponential reconnect backoff. While the stream is unavailable it polls device status and telemetry every five seconds. Unsupported REST routes are shown as per-panel errors; the UI does not fill unavailable readings or history with demo data.

## Build and checks

```bash
npm run build
npm test
npm run preview
```
