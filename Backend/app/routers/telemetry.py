from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth import require_device
from app.config import get_settings
from app.database import get_db
from app.models import Device, FaultEvent, UsageCycle
from app.schemas import (
    CommandAckIn,
    CommandAckOut,
    CommandOut,
    CycleIn,
    CycleOut,
    FaultIn,
    FaultOut,
    HeartbeatIn,
    HeartbeatOut,
    TelemetryIn,
    TelemetryOut,
)
from app.services.device_service import claim_command, now_utc, record_telemetry
from app.services.live_manager import manager

router = APIRouter(prefix="/devices", tags=["device"])
AuthenticatedDevice = Annotated[Device, Depends(require_device)]


@router.post("/telemetry", response_model=TelemetryOut)
async def ingest_telemetry(
    sample: TelemetryIn,
    device: AuthenticatedDevice,
    db: Annotated[Session, Depends(get_db)],
):
    fault, valve_open = record_telemetry(db, device, sample)
    db.commit()
    result = TelemetryOut(
        device_id=device.id,
        state=device.current_state,
        valve_open=valve_open,
        flow_threshold_lpm=device.flow_threshold_lpm,
        fault_limit_sec=device.fault_limit_sec,
        command="VALVE_CLOSE" if not valve_open else None,
        server_time=now_utc(),
    )
    await manager.broadcast({"type": "telemetry", "data": result.model_dump(mode="json")})
    if fault:
        await manager.broadcast({"type": "fault", "data": {"device_id": device.id, "state": fault}})
    return result


@router.post("/heartbeat", response_model=HeartbeatOut)
def heartbeat(
    body: HeartbeatIn,
    device: AuthenticatedDevice,
    db: Annotated[Session, Depends(get_db)],
):
    del body
    device.last_seen_at = now_utc()
    db.commit()
    return HeartbeatOut(device_id=device.id, is_active=True, server_time=device.last_seen_at)


@router.post("/cycles", response_model=CycleOut, status_code=status.HTTP_201_CREATED)
def create_cycle(
    body: CycleIn,
    device: AuthenticatedDevice,
    db: Annotated[Session, Depends(get_db)],
):
    if body.ended_at < body.started_at:
        raise HTTPException(status_code=422, detail="ended_at must be at or after started_at")
    cycle = UsageCycle(
        device_id=device.id,
        started_at=body.started_at,
        ended_at=body.ended_at,
        duration_sec=body.duration_sec,
        volume_l=body.volume_l,
        result="NORMAL_USE",
    )
    db.add(cycle)
    db.commit()
    db.refresh(cycle)
    return cycle


@router.post("/faults", response_model=FaultOut, status_code=status.HTTP_201_CREATED)
async def create_fault(
    body: FaultIn,
    device: AuthenticatedDevice,
    db: Annotated[Session, Depends(get_db)],
):
    if body.continuous_flow_sec < device.fault_limit_sec:
        raise HTTPException(status_code=422, detail="Fault duration has not reached device limit")
    event_time = body.occurred_at or now_utc()
    existing = (
        db.query(FaultEvent)
        .filter(FaultEvent.device_id == device.id, FaultEvent.cleared_at.is_(None))
        .order_by(FaultEvent.occurred_at.desc())
        .first()
    )
    if existing is not None:
        return existing
    settings = get_settings()
    saved = settings.estimated_post_fault_flow_lpm * settings.estimated_unattended_minutes
    fault = FaultEvent(
        device_id=device.id,
        occurred_at=event_time,
        flow_rate_lpm=body.flow_rate_lpm,
        continuous_flow_sec=body.continuous_flow_sec,
        estimated_saved_l=saved,
        details=body.details,
    )
    device.current_state = "FAULT_LOCKED"
    device.valve_open = False
    device.continuous_flow_sec = body.continuous_flow_sec
    db.add(fault)
    db.commit()
    db.refresh(fault)
    await manager.broadcast({"type": "fault", "data": {"device_id": device.id, "id": fault.id}})
    return fault


@router.get("/commands/next", response_model=CommandOut | None)
def next_command(device: AuthenticatedDevice, db: Annotated[Session, Depends(get_db)]):
    command = claim_command(db, device)
    db.commit()
    if command is None:
        return None
    return CommandOut(id=command.id, command=command.command, payload=command.payload)


@router.post("/commands/{command_id}/ack", response_model=CommandAckOut)
def acknowledge_command(
    command_id: str,
    body: CommandAckIn,
    device: AuthenticatedDevice,
    db: Annotated[Session, Depends(get_db)],
):
    from app.models import PendingCommand

    command = db.get(PendingCommand, command_id)
    if command is None or command.device_id != device.id:
        raise HTTPException(status_code=404, detail="Command not found")
    if command.status == "ACKNOWLEDGED":
        return CommandAckOut(id=command.id, status=command.status, acknowledged_at=command.acknowledged_at)
    if command.status != "DELIVERED":
        raise HTTPException(status_code=409, detail="Command has not been delivered")
    command.status = "ACKNOWLEDGED" if body.success else "FAILED"
    command.acknowledged_at = datetime.now(UTC)
    command.result_message = body.message
    if body.success:
        if command.command == "RESET":
            device.current_state = "IDLE"
            device.valve_open = True
            device.flow_rate_lpm = 0
            device.continuous_flow_sec = 0
            fault = (
                db.query(FaultEvent)
                .filter(FaultEvent.device_id == device.id, FaultEvent.cleared_at.is_(None))
                .order_by(FaultEvent.occurred_at.desc())
                .first()
            )
            if fault:
                fault.cleared_at = command.acknowledged_at
        elif command.command == "VALVE_CLOSE":
            device.valve_open = False
            if device.current_state != "FAULT_LOCKED":
                device.current_state = "VALVE_CLOSED"
        elif command.command == "VALVE_OPEN" and device.current_state != "FAULT_LOCKED":
            device.valve_open = True
            device.current_state = "IDLE"
    db.commit()
    return CommandAckOut(id=command.id, status=command.status, acknowledged_at=command.acknowledged_at)
