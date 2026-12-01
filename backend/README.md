# Water tap API

FastAPI service and SQLite/SQLAlchemy persistence for the leakage-isolation dashboard.

```bash
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt
cp .env.example .env
.venv/bin/uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

The API starts with `tap-node-01` in the database. A new node's API key is logged once when it is provisioned; keep that startup log private.

## Contract

- REST is versioned below `/api/v1`.
- The device's exact state values are `IDLE`, `FLOWING`, and `FAULT_LOCKED`.
- Telemetry is accepted at `POST /api/v1/devices/{device_id}/telemetry`; ESP32 command polling uses `GET` on that same resource.
- Analytics/history: `/api/v1/analytics/{device_id}/summary`, `/telemetry`, `/faults`, `/cycles`.
- The device WebSocket sends only discriminated `TELEMETRY`, `STATE_CHANGE`, `COMMAND_ACK`, `CONFIG_UPDATED`, `PING`, and `PONG` frames. Connect hydration sends current state/config and the latest telemetry frame when one exists.
- All API timestamps are timezone-aware ISO-8601 UTC strings.

For the complete route definitions and payload models, see `/docs` and `app/schemas.py`.
