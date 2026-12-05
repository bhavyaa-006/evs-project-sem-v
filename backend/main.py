from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

DEVICE_ID = "tap-node-01"
ONLINE_TIMEOUT_SEC = 5.0
CALIBRATION_BASE_HZ_PER_LPM = 7.5


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_utc(dt: datetime | None) -> str | None:
    return dt.isoformat().replace("+00:00", "Z") if dt else None


class TelemetryIn(BaseModel):
    device_id: str = DEVICE_ID
    flow_rate_lpm: float = Field(default=0.0, ge=0.0)
    total_liters: float = Field(default=0.0, ge=0.0)
    continuous_seconds: float = Field(default=0.0, ge=0.0)
    valve_open: bool = True
    alarm_active: bool = False
    status: Literal["NORMAL", "WARNING", "LOCKED"] = "NORMAL"


class ConfigUpdate(BaseModel):
    fault_limit_sec: float = Field(gt=0)
    min_flow_threshold: float = Field(ge=0)
    calibration_factor: float = Field(gt=0)


@dataclass
class TapNodeState:
    device_id: str = DEVICE_ID
    location_name: str = "Public Drinking Water Tap - Node 01"
    state: Literal["IDLE", "FLOWING", "FAULT_LOCKED"] = "IDLE"
    esp_status: str = "NORMAL"
    valve_open: bool = True
    alarm_active: bool = False
    flow_rate_lpm: float = 0.0
    total_liters: float = 0.0
    session_litres: float = 0.0
    continuous_seconds: float = 0.0
    fault_limit_sec: float = 10.0
    min_flow_threshold: float = 0.25
    calibration_factor: float = 1.0
    last_seen: datetime | None = None
    pending_reset: bool = False
    reset_origin: str | None = None
    cycle_start_total_liters: float = 0.0
    cycle_started_at: datetime | None = None
    history: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=60))
    faults: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=20))
    cycles: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=20))
    sockets: set[WebSocket] = field(default_factory=set)
    next_fault_id: int = 1
    next_cycle_id: int = 1
    next_command_id: int = 1
    pending_command: dict[str, Any] | None = None
    estimated_water_saved_l: float = 0.0

    def is_online(self) -> bool:
        return self.last_seen is not None and (utc_now() - self.last_seen).total_seconds() < ONLINE_TIMEOUT_SEC

    def to_device_dict(self) -> dict[str, Any]:
        return {
            "device_id": self.device_id,
            "location_name": self.location_name,
            "state": self.state,
            "valve_open": self.valve_open,
            "fault_limit_sec": self.fault_limit_sec,
            "min_flow_threshold": self.min_flow_threshold,
            "calibration_factor": self.calibration_factor,
            "last_seen": iso_utc(self.last_seen),
            "online": self.is_online(),
        }

    def to_status_dict(self) -> dict[str, Any]:
        return {
            **self.to_device_dict(),
            "status": self.esp_status,
            "flow_rate_lpm": self.flow_rate_lpm,
            "total_liters": self.total_liters,
            "session_litres": self.session_litres,
            "continuous_seconds": self.continuous_seconds,
            "alarm_active": self.alarm_active,
            "pending_reset": self.pending_reset,
            "history": list(self.history)[-30:],
        }

    def to_config_dict(self) -> dict[str, Any]:
        return {
            "device_id": self.device_id,
            "fault_limit_sec": self.fault_limit_sec,
            "min_flow_threshold": self.min_flow_threshold,
            "calibration_factor": self.calibration_factor,
        }


store: dict[str, TapNodeState] = {DEVICE_ID: TapNodeState()}


def get_device(device_id: str) -> TapNodeState:
    node = store.get(device_id)
    if node is None:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' was not found.")
    return node


async def broadcast(node: TapNodeState, frame: dict[str, Any]) -> None:
    if not node.sockets:
        return
    dead: list[WebSocket] = []
    for ws in list(node.sockets):
        try:
            await ws.send_json(frame)
        except Exception:
            dead.append(ws)
    for ws in dead:
        node.sockets.discard(ws)


def queue_reset(node: TapNodeState) -> dict[str, Any]:
    now = utc_now()
    node.pending_reset = True
    node.reset_origin = "Dashboard"
    cmd = {
        "command_id": node.next_command_id,
        "device_id": node.device_id,
        "command_type": "RESET_FAULT",
        "status": "QUEUED",
        "created_at": iso_utc(now),
        "acked_at": None,
    }
    node.next_command_id += 1
    node.pending_command = cmd
    return cmd


app = FastAPI(title="Water Tap Leakage Isolation API", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/telemetry")
async def ingest_telemetry(payload: TelemetryIn) -> dict[str, bool]:
    node = store.setdefault(payload.device_id, TapNodeState(device_id=payload.device_id))
    now = utc_now()
    prev_state = node.state
    prev_valve = node.valve_open

    if payload.status == "LOCKED" or not payload.valve_open:
        next_state: Literal["IDLE", "FLOWING", "FAULT_LOCKED"] = "FAULT_LOCKED"
    elif payload.flow_rate_lpm >= node.min_flow_threshold or payload.continuous_seconds > 0:
        next_state = "FLOWING"
    else:
        next_state = "IDLE"

    if prev_state != "FLOWING" and next_state == "FLOWING":
        node.cycle_start_total_liters = payload.total_liters
        node.cycle_started_at = now

    if next_state in ("FLOWING", "FAULT_LOCKED"):
        node.session_litres = max(0.0, payload.total_liters - node.cycle_start_total_liters)
    else:
        node.session_litres = 0.0

    # Record usage cycle completion
    if prev_state == "FLOWING" and next_state != "FLOWING" and node.cycle_started_at is not None:
        cycle_vol = round(max(0.0, payload.total_liters - node.cycle_start_total_liters), 4)
        duration = max(0.0, (now - node.cycle_started_at).total_seconds())
        is_fault = next_state == "FAULT_LOCKED"
        node.cycles.appendleft({
            "id": node.next_cycle_id,
            "device_id": node.device_id,
            "started_at": iso_utc(node.cycle_started_at),
            "ended_at": iso_utc(now),
            "duration_sec": round(duration, 1),
            "volume_l": cycle_vol,
            "flow_rate_lpm": round(payload.flow_rate_lpm or (cycle_vol / (duration / 60.0) if duration > 0 else 0.0), 2),
            "outcome": "Fault cutoff" if is_fault else "Normal use",
            "is_fault": is_fault,
        })
        node.next_cycle_id += 1
        if not is_fault:
            node.cycle_started_at = None

    # Record fault trigger & resolution
    new_fault: dict[str, Any] | None = None
    resolved_fault: dict[str, Any] | None = None
    if prev_state != "FAULT_LOCKED" and next_state == "FAULT_LOCKED":
        saved_l = round(max(0.0, (payload.flow_rate_lpm or node.flow_rate_lpm or node.min_flow_threshold) * 15.0), 2)
        node.estimated_water_saved_l = round(node.estimated_water_saved_l + saved_l, 2)
        new_fault = {
            "id": node.next_fault_id,
            "device_id": node.device_id,
            "triggered_at": iso_utc(now),
            "resolved_at": None,
            "duration_sec": payload.continuous_seconds,
            "water_dispensed_l": round(node.session_litres, 3),
            "water_saved_l": saved_l,
            "resolved_by": None,
        }
        node.next_fault_id += 1
        node.faults.appendleft(new_fault)
    elif prev_state == "FAULT_LOCKED" and next_state != "FAULT_LOCKED":
        if node.faults and node.faults[0]["resolved_at"] is None:
            node.faults[0]["resolved_at"] = iso_utc(now)
            node.faults[0]["resolved_by"] = node.reset_origin or "ESP32"
            resolved_fault = node.faults[0]
        node.reset_origin = None
        node.cycle_started_at = None

    node.state = next_state
    node.esp_status = payload.status
    node.valve_open = payload.valve_open
    node.alarm_active = payload.alarm_active
    node.flow_rate_lpm = payload.flow_rate_lpm
    node.total_liters = payload.total_liters
    node.continuous_seconds = payload.continuous_seconds
    node.last_seen = now

    freq_hz = round(payload.flow_rate_lpm * CALIBRATION_BASE_HZ_PER_LPM * node.calibration_factor, 2)
    packet = {
        "device_id": node.device_id,
        "recorded_at": iso_utc(now),
        "state": node.state,
        "pulses_per_sec": freq_hz,
        "frequency_hz": freq_hz,
        "flow_rate_lpm": round(payload.flow_rate_lpm, 3),
        "session_litres": round(node.session_litres, 3),
        "lifetime_litres": round(payload.total_liters, 3),
        "continuous_flow_sec": payload.continuous_seconds,
        "valve_open": payload.valve_open,
        "fault_limit_sec": node.fault_limit_sec,
        "min_flow_threshold": node.min_flow_threshold,
    }
    node.history.append(packet)

    # Atomically deliver and clear pending reset command
    reset_flag = node.pending_reset
    node.pending_reset = False
    acked_cmd: dict[str, Any] | None = None
    if reset_flag and node.pending_command is not None:
        acked_cmd = {
            "device_id": node.device_id,
            "command_id": node.pending_command["command_id"],
            "command_type": node.pending_command["command_type"],
            "status": "ACKED",
            "acked_at": iso_utc(now),
        }
        node.pending_command = None

    if prev_state != node.state or prev_valve != node.valve_open:
        state_data: dict[str, Any] = {
            "device_id": node.device_id,
            "state": node.state,
            "valve_open": node.valve_open,
        }
        if new_fault or resolved_fault:
            state_data["fault_event"] = new_fault or resolved_fault
        await broadcast(node, {"type": "STATE_CHANGE", "data": state_data})

    if acked_cmd is not None:
        await broadcast(node, {"type": "COMMAND_ACK", "data": acked_cmd})

    await broadcast(node, {"type": "TELEMETRY", "data": packet})
    return {"reset": reset_flag}


# --- Clean Minimal Endpoints ---
@app.get("/api/status")
def get_status() -> dict[str, Any]:
    return get_device(DEVICE_ID).to_status_dict()


@app.get("/api/devices/{device_id}")
def get_device_status(device_id: str) -> dict[str, Any]:
    return get_device(device_id).to_status_dict()


@app.post("/api/reset")
def trigger_reset() -> dict[str, Any]:
    cmd = queue_reset(get_device(DEVICE_ID))
    return {"reset": True, "command": cmd}


@app.post("/api/devices/{device_id}/reset")
def trigger_device_reset(device_id: str) -> dict[str, Any]:
    cmd = queue_reset(get_device(device_id))
    return {"reset": True, "command": cmd}


# --- zen-control-frontend (/api/v1 & WebSocket) Compatibility Routes ---
@app.get("/api/v1/devices")
def v1_list_devices() -> list[dict[str, Any]]:
    return [node.to_device_dict() for node in store.values()]


@app.get("/api/v1/devices/{device_id}")
def v1_get_device(device_id: str) -> dict[str, Any]:
    return get_device(device_id).to_device_dict()


@app.post("/api/v1/devices/{device_id}/reset")
def v1_reset_device(device_id: str) -> dict[str, Any]:
    return queue_reset(get_device(device_id))


@app.post("/api/v1/devices/{device_id}/force-close")
async def v1_force_close_unsupported(device_id: str) -> dict[str, Any]:
    get_device(device_id)
    raise HTTPException(
        status_code=501,
        detail="Remote force-close is disabled; ESP32 enforces automatic 10s failsafe cutoff.",
    )


@app.patch("/api/v1/devices/{device_id}/config")
async def v1_update_config(device_id: str, cfg: ConfigUpdate) -> dict[str, Any]:
    node = get_device(device_id)
    node.fault_limit_sec = cfg.fault_limit_sec
    node.min_flow_threshold = cfg.min_flow_threshold
    node.calibration_factor = cfg.calibration_factor
    data = node.to_config_dict()
    await broadcast(node, {"type": "CONFIG_UPDATED", "data": data})
    return data


@app.get("/api/v1/analytics/{device_id}/summary")
def v1_summary(device_id: str) -> dict[str, Any]:
    node = get_device(device_id)
    has_seen = node.last_seen is not None
    return {
        "device_id": node.device_id,
        "live_flow_lpm": node.flow_rate_lpm if has_seen else None,
        "session_volume_l": node.session_litres if has_seen else None,
        "lifetime_dispensed_l": node.total_liters if has_seen else None,
        "estimated_water_saved_l": node.estimated_water_saved_l,
        "continuous_flow_sec": node.continuous_seconds if has_seen else None,
        "fault_limit_sec": node.fault_limit_sec,
    }


@app.get("/api/v1/analytics/{device_id}/telemetry")
def v1_telemetry(device_id: str, limit: int = Query(default=60, ge=1, le=500)) -> list[dict[str, Any]]:
    node = get_device(device_id)
    return list(node.history)[-limit:]


@app.get("/api/v1/analytics/{device_id}/faults")
def v1_faults(device_id: str) -> list[dict[str, Any]]:
    return list(get_device(device_id).faults)


@app.get("/api/v1/analytics/{device_id}/cycles")
def v1_cycles(device_id: str) -> list[dict[str, Any]]:
    return list(get_device(device_id).cycles)


@app.websocket("/ws/devices/{device_id}")
async def device_ws(websocket: WebSocket, device_id: str) -> None:
    node = store.get(device_id)
    if node is None:
        await websocket.close(code=1008, reason="Unknown device.")
        return

    await websocket.accept()
    node.sockets.add(websocket)
    keepalive_task: asyncio.Task[None] | None = None

    try:
        if node.history:
            await websocket.send_json({"type": "TELEMETRY", "data": node.history[-1]})
        await websocket.send_json({
            "type": "STATE_CHANGE",
            "data": {"device_id": node.device_id, "state": node.state, "valve_open": node.valve_open},
        })
        await websocket.send_json({"type": "CONFIG_UPDATED", "data": node.to_config_dict()})

        async def keepalive() -> None:
            while True:
                await asyncio.sleep(20)
                await websocket.send_json({"type": "PING"})

        keepalive_task = asyncio.create_task(keepalive())
        while True:
            msg = await websocket.receive_json()
            if isinstance(msg, dict) and msg.get("type") == "PING":
                await websocket.send_json({"type": "PONG"})
    except WebSocketDisconnect:
        pass
    finally:
        if keepalive_task:
            keepalive_task.cancel()
        node.sockets.discard(websocket)
