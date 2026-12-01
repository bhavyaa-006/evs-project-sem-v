from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Device, DeviceCommand, DeviceState, FaultEvent, TelemetryLog, UsageCycle
from ..realtime import hub
from ..schemas import (
    CommandPollItem,
    CommandPollResponse,
    FaultEventCreate,
    FaultEventRead,
    ResetEventRequest,
    StateChangeData,
    TelemetryPacket,
)

router = APIRouter(prefix="/api/v1/devices/{device_id}", tags=["telemetry"])


def as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def state_frame(device: Device, fault_event: FaultEvent | None = None) -> dict:
    data = StateChangeData(
        device_id=device.device_id,
        state=DeviceState(device.current_state),
        valve_open=device.valve_open,
        fault_event=FaultEventRead.model_validate(fault_event) if fault_event else None,
    )
    return {"type": "STATE_CHANGE", "data": data.model_dump(mode="json", exclude_none=True)}


def telemetry_frame(packet: TelemetryPacket) -> dict:
    return {"type": "TELEMETRY", "data": packet.model_dump(mode="json")}


def close_open_cycle(db: Session, device_id: str, at: datetime, volume_l: float | None, is_fault: bool) -> None:
    cycle = db.scalar(
        select(UsageCycle)
        .where(UsageCycle.device_id == device_id, UsageCycle.ended_at.is_(None))
        .order_by(UsageCycle.started_at.desc())
        .limit(1)
    )
    if cycle is None:
        return
    started = as_utc(cycle.started_at)
    ended = as_utc(at)
    cycle.ended_at = ended
    cycle.duration_sec = max(0.0, (ended - started).total_seconds())
    cycle.volume_l = volume_l
    cycle.outcome = "Fault cutoff" if is_fault else "Normal use"
    cycle.is_fault = is_fault


@router.post("/telemetry", response_model=TelemetryPacket, status_code=201)
async def ingest_telemetry(
    device_id: str,
    packet: TelemetryPacket,
    db: Session = Depends(get_db),
) -> TelemetryPacket:
    if packet.device_id != device_id:
        raise HTTPException(status_code=422, detail="Telemetry device_id must match the URL device_id.")
    device = db.get(Device, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' was not found.")

    previous_state = DeviceState(device.current_state)
    previous_valve = device.valve_open
    recorded_at = as_utc(packet.recorded_at)
    device.current_state = packet.state
    device.valve_open = packet.valve_open
    device.last_seen = recorded_at
    db.add(
        TelemetryLog(
            device_id=device_id,
            recorded_at=recorded_at,
            state=packet.state,
            pulses_per_sec=packet.pulses_per_sec,
            frequency_hz=packet.frequency_hz,
            flow_rate_lpm=packet.flow_rate_lpm,
            session_litres=packet.session_litres,
            lifetime_litres=packet.lifetime_litres,
            continuous_flow_sec=packet.continuous_flow_sec,
            valve_open=packet.valve_open,
            fault_limit_sec=packet.fault_limit_sec,
            min_flow_threshold=packet.min_flow_threshold,
        )
    )
    if previous_state != packet.state and packet.state == DeviceState.FLOWING:
        db.add(
            UsageCycle(
                device_id=device_id,
                started_at=recorded_at,
                volume_l=0,
                flow_rate_lpm=packet.flow_rate_lpm,
                outcome="In progress",
            )
        )
    if previous_state == DeviceState.FLOWING and packet.state != DeviceState.FLOWING:
        close_open_cycle(
            db,
            device_id,
            recorded_at,
            packet.session_litres,
            packet.state == DeviceState.FAULT_LOCKED,
        )
    db.commit()
    if previous_state != packet.state or previous_valve != packet.valve_open:
        await hub.broadcast(device_id, state_frame(device))
    await hub.broadcast(device_id, telemetry_frame(packet))
    return packet


@router.get("/telemetry", response_model=CommandPollResponse)
def poll_device_commands(device_id: str, db: Session = Depends(get_db)) -> CommandPollResponse:
    if db.get(Device, device_id) is None:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' was not found.")
    commands = db.scalars(
        select(DeviceCommand)
        .where(DeviceCommand.device_id == device_id, DeviceCommand.status.in_(("QUEUED", "DELIVERED")))
        .order_by(DeviceCommand.id)
    ).all()
    now = datetime.now(timezone.utc)
    for command in commands:
        if command.delivered_at is None:
            command.delivered_at = now
            command.status = "DELIVERED"
    db.commit()
    return CommandPollResponse(
        device_id=device_id,
        commands=[CommandPollItem(command_id=command.id, command_type=command.command_type) for command in commands],
    )


@router.post("/events/fault", response_model=FaultEventRead, status_code=201)
async def record_fault(
    device_id: str,
    payload: FaultEventCreate,
    db: Session = Depends(get_db),
) -> FaultEventRead:
    device = db.get(Device, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' was not found.")
    event = FaultEvent(device_id=device_id, **payload.model_dump())
    db.add(event)
    device.current_state = DeviceState.FAULT_LOCKED
    device.valve_open = False
    device.last_seen = datetime.now(timezone.utc)
    close_open_cycle(db, device_id, payload.triggered_at, payload.water_dispensed_l, True)
    db.commit()
    db.refresh(event)
    await hub.broadcast(device_id, state_frame(device, event))
    return FaultEventRead.model_validate(event)


@router.post("/events/reset", response_model=dict[str, str])
async def record_reset(
    device_id: str,
    payload: ResetEventRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    device = db.get(Device, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' was not found.")
    resolved_by = payload.resolved_by if payload else "ESP32"
    event = db.scalar(
        select(FaultEvent)
        .where(FaultEvent.device_id == device_id, FaultEvent.resolved_at.is_(None))
        .order_by(FaultEvent.triggered_at.desc())
        .limit(1)
    )
    now = as_utc(payload.recorded_at) if payload else datetime.now(timezone.utc)
    if event:
        event.resolved_at = now
        event.resolved_by = resolved_by
    device.current_state = DeviceState.IDLE
    device.valve_open = True
    device.last_seen = now
    db.commit()
    await hub.broadcast(device_id, state_frame(device, event))
    return {"device_id": device_id, "state": DeviceState.IDLE.value, "resolved_by": resolved_by}
