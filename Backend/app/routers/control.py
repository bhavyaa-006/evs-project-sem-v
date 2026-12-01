from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth import hash_device_key, require_admin
from app.database import get_db
from app.models import Device
from app.schemas import (
    CommandCreated,
    CommandType,
    DeviceConfigUpdate,
    DeviceCreate,
    DeviceOut,
)
from app.services.device_service import queue_command
from app.services.live_manager import manager

router = APIRouter(prefix="/control", tags=["control"], dependencies=[Depends(require_admin)])


@router.post("/devices/{device_id}/commands/{command_type}", response_model=CommandCreated, status_code=202)
async def send_command(
    device_id: str,
    command_type: CommandType,
    db: Annotated[Session, Depends(get_db)],
):
    device = db.get(Device, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail="Device not found")
    if command_type == CommandType.VALVE_OPEN and device.current_state == "FAULT_LOCKED":
        raise HTTPException(status_code=409, detail="Reset the fault before opening the valve")
    command = queue_command(db, device, command_type.value)
    db.commit()
    await manager.broadcast({"type": "command_queued", "data": {"device_id": device_id, "command": command_type}})
    return command


@router.patch("/devices/{device_id}/config", response_model=DeviceOut)
async def update_config(
    device_id: str,
    updates: DeviceConfigUpdate,
    db: Annotated[Session, Depends(get_db)],
):
    device = db.get(Device, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail="Device not found")
    values = updates.model_dump(exclude_unset=True)
    if not values:
        raise HTTPException(status_code=422, detail="At least one setting is required")
    for key, value in values.items():
        setattr(device, key, value)
    db.commit()
    db.refresh(device)
    await manager.broadcast({"type": "device_config", "data": {"device_id": device.id, **values}})
    return device


@router.get("/devices", response_model=list[DeviceOut])
def list_devices(db: Annotated[Session, Depends(get_db)]):
    return db.query(Device).order_by(Device.id).all()


@router.post("/devices", response_model=DeviceOut, status_code=status.HTTP_201_CREATED)
def create_device(
    body: DeviceCreate,
    db: Annotated[Session, Depends(get_db)],
):
    if db.get(Device, body.id):
        raise HTTPException(status_code=409, detail="Device already exists")
    device = Device(id=body.id, name=body.name, api_key_hash=hash_device_key(body.device_key))
    db.add(device)
    db.commit()
    db.refresh(device)
    return device
