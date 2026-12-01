from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Device, DeviceCommand
from ..realtime import hub
from ..schemas import (
    CommandAckData,
    CommandAckRequest,
    CommandRead,
    ConfigUpdatedData,
    DeviceConfigUpdate,
    StateChangeData,
)

router = APIRouter(prefix="/api/v1/devices/{device_id}", tags=["control"])


@router.patch("/config", response_model=ConfigUpdatedData)
async def update_device_config(
    device_id: str,
    payload: DeviceConfigUpdate,
    db: Session = Depends(get_db),
) -> ConfigUpdatedData:
    device = db.get(Device, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' was not found.")
    for field, value in payload.model_dump().items():
        setattr(device, field, value)
    db.commit()
    data = ConfigUpdatedData(device_id=device_id, **payload.model_dump())
    await hub.broadcast(device_id, {"type": "CONFIG_UPDATED", "data": data.model_dump(mode="json")})
    return data


def queue_command(db: Session, device_id: str, command_type: str) -> DeviceCommand:
    if db.get(Device, device_id) is None:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' was not found.")
    command = DeviceCommand(device_id=device_id, command_type=command_type, status="QUEUED")
    db.add(command)
    db.commit()
    db.refresh(command)
    return command


@router.post("/reset", response_model=CommandRead)
def send_remote_reset(device_id: str, db: Session = Depends(get_db)) -> CommandRead:
    command = queue_command(db, device_id, "RESET_FAULT")
    return CommandRead.model_validate(command)


@router.post("/force-close", response_model=CommandRead)
def send_force_close(device_id: str, db: Session = Depends(get_db)) -> CommandRead:
    command = queue_command(db, device_id, "FORCE_CLOSE")
    return CommandRead.model_validate(command)


@router.post("/commands/{command_id}/ack", response_model=CommandAckData)
async def acknowledge_command(
    device_id: str,
    command_id: int,
    payload: CommandAckRequest | None = None,
    db: Session = Depends(get_db),
) -> CommandAckData:
    command = db.get(DeviceCommand, command_id)
    if command is None or command.device_id != device_id:
        raise HTTPException(status_code=404, detail=f"Command '{command_id}' was not found for this device.")
    if payload and payload.command_type and payload.command_type != command.command_type:
        raise HTTPException(status_code=409, detail="Acknowledged command_type does not match the queued command.")
    if command.status != "ACKED":
        command.status = "ACKED"
        command.acked_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(command)
    data = CommandAckData(
        device_id=device_id,
        command_id=command.id,
        command_type=command.command_type,
        status="ACKED",
        acked_at=command.acked_at or datetime.now(timezone.utc),
    )
    await hub.broadcast(device_id, {"type": "COMMAND_ACK", "data": data.model_dump(mode="json")})
    return data
